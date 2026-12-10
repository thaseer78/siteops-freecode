#!/usr/bin/env node
/**
 * PostgreSQL integration tests for the two-stage audit approval workflow.
 *
 * The configured URL is used only to create/drop a fresh test database.
 * Schema and workflow assertions run only in that disposable database.
 * All outbound fetches and DNS lookups are mocked; PDFKit remains real.
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mockAuditTargetHttp } from './helpers/mock-audit-target-http.mjs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

process.loadEnvFile = undefined

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const runId = crypto.randomBytes(6).toString('hex')
const dbName = `inspectra_audit_approval_${process.pid}_${runId}`
const localUrl = new URL(
  process.env.LOCAL_SUPABASE_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:55432/postgres',
)

if (!['postgres:', 'postgresql:'].includes(localUrl.protocol)
  || localUrl.hostname !== '127.0.0.1'
  || localUrl.port !== '55432'
  || localUrl.search
  || localUrl.hash
  || !localUrl.pathname.slice(1)) {
  throw new Error('LOCAL_SUPABASE_DATABASE_URL must point directly to 127.0.0.1:55432 without query parameters.')
}

const sourceDatabase = decodeURIComponent(localUrl.pathname.slice(1))
const testUrl = new URL(localUrl)
testUrl.pathname = `/${dbName}`
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-pg-audit-approval-'))

process.env.DB_DRIVER = 'postgres'
process.env.DATABASE_URL = testUrl.toString()
process.env.PGSSLMODE = 'disable'
process.env.PG_CONNECT_TIMEOUT_MS = '3000'
process.env.DATA_DIR = tmpDir
process.env.NODE_ENV = 'production'
process.env.PORT = '0'
process.env.API_PORT = '0'
process.env.ADMIN_EMAIL = `pg-audit-admin-${runId}@example.com`
process.env.ADMIN_PASSWORD = `PgAuditAdmin!${runId}`
process.env.RESEND_API_KEY = 're_test_local_mock_only'
process.env.RESEND_FROM_EMAIL = 'Inspectra Tests <reports@example.com>'
delete process.env.GOOGLE_PAGESPEED_API_KEY
delete process.env.PAGESPEED_API_KEY
delete process.env.EXPO_ACCESS_TOKEN

const localPool = new pg.Pool({
  connectionString: localUrl.toString(),
  ssl: false,
  max: 1,
  connectionTimeoutMillis: 3000,
})

let appPool
let db
let server
let closeDb
let hashPassword
let testDatabaseCreated = false
let pass = 0
let fail = 0

async function check(name, fn) {
  try {
    const result = await fn()
    pass++
    console.log(`  ✓ ${name}`)
    return result
  } catch (error) {
    fail++
    console.error(`  ✗ ${name}: ${error.stack || error.message}`)
    return undefined
  }
}

function assertAuditSchema(pool, label) {
  return check(`${label}: audit schema, defaults, constraints, indexes, and RLS policies`, async () => {
    const columns = await pool.query(`
      SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_requests'
    `)
    const columnMap = new Map(columns.rows.map((row) => [row.column_name, row]))
    for (const column of [
      'id', 'website_id', 'user_id', 'customer_id', 'status', 'requested_at', 'execution_claim_id',
    ]) {
      assert.ok(columnMap.has(column), `audit_requests.${column} exists`)
    }
    assert.equal(columnMap.get('status').is_nullable, 'NO')
    assert.match(columnMap.get('status').column_default, /'pending'/)
    assert.equal(columnMap.get('execution_claim_id').data_type, 'uuid')
    assert.equal(columnMap.get('execution_claim_id').is_nullable, 'YES')
    assert.match(columnMap.get('audit_scope').column_default, /full_site_health/)
    assert.match(columnMap.get('priority').column_default, /normal/)
    assert.match(columnMap.get('strategy').column_default, /both/)
    assert.match(columnMap.get('requested_at').column_default, /now\(\)/)

    const constraints = await pool.query(`
      SELECT conname, contype, pg_get_constraintdef(oid) AS definition
        FROM pg_constraint
       WHERE conrelid = 'public.audit_requests'::regclass
    `)
    const statusConstraint = constraints.rows.find((row) => row.conname === 'audit_requests_status_check')
    assert.ok(statusConstraint, 'status check constraint exists')
    const statuses = [...statusConstraint.definition.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort()
    assert.deepEqual(statuses, [
      'audit_failed', 'audit_in_progress', 'cancelled', 'completed', 'failed',
      'in_progress', 'pending', 'pending_admin_approval', 'rejected', 'running',
    ])
    assert.ok(constraints.rows.some((row) => row.contype === 'f' && row.definition.includes('website_id')))
    assert.ok(constraints.rows.some((row) => row.contype === 'f' && row.definition.includes('user_id')))

    const reportApproval = await pool.query(`
      SELECT column_default, is_nullable
        FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'audit_reports'
         AND column_name = 'approval_status'
    `)
    assert.equal(reportApproval.rows.length, 1)
    assert.equal(reportApproval.rows[0].is_nullable, 'NO')
    assert.match(reportApproval.rows[0].column_default, /'pending'/)
    const reportConstraints = await pool.query(`
      SELECT contype, pg_get_constraintdef(oid) AS definition
        FROM pg_constraint
       WHERE conrelid = 'public.audit_reports'::regclass
    `)
    const approvalConstraint = reportConstraints.rows.find(
      (row) => row.contype === 'c' && row.definition.includes('approval_status'),
    )
    assert.ok(approvalConstraint, 'report approval status check constraint exists')
    assert.deepEqual(
      [...approvalConstraint.definition.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort(),
      ['approved', 'pending', 'rejected'],
    )
    assert.ok(
      reportConstraints.rows.some((row) => row.contype === 'u' && row.definition.includes('(audit_request_id)')),
      'each audit request can have only one report',
    )

    const indexes = await pool.query(`
      SELECT indexname, indexdef FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename IN ('audit_requests', 'audit_reports')
    `)
    const indexMap = new Map(indexes.rows.map((row) => [row.indexname, row.indexdef]))
    for (const index of [
      'idx_audit_requests_status', 'idx_audit_requests_user',
      'idx_audit_requests_customer', 'idx_audit_requests_website',
      'idx_audit_requests_pending_admin_approval', 'idx_audit_requests_one_active_per_website',
      'idx_audit_reports_approval_status',
    ]) assert.ok(indexMap.has(index), `${index} exists`)
    assert.match(indexMap.get('idx_audit_requests_pending_admin_approval'), /WHERE \(status = 'pending_admin_approval'::text\)/i)
    assert.match(indexMap.get('idx_audit_requests_one_active_per_website'), /^CREATE UNIQUE INDEX/i)

    const rls = await pool.query(`
      SELECT relname, relrowsecurity FROM pg_class
       WHERE oid IN ('public.audit_requests'::regclass, 'public.audit_reports'::regclass)
    `)
    assert.equal(rls.rows.length, 2)
    assert.ok(rls.rows.every((row) => row.relrowsecurity), 'RLS is enabled on both audit tables')

    const policies = await pool.query(`
      SELECT tablename, policyname, cmd, qual, with_check
        FROM pg_policies
       WHERE schemaname = 'public' AND tablename IN ('audit_requests', 'audit_reports')
    `)
    const policyMap = new Map(policies.rows.map((row) => [`${row.tablename}.${row.policyname}`, row]))
    const requestSelect = policyMap.get('audit_requests.audit_requests_select')
    assert.ok(requestSelect?.qual?.includes('auth.uid()'))
    assert.ok(requestSelect.qual.includes('is_staff'))
    const requestInsert = policyMap.get('audit_requests.audit_requests_insert')
    assert.ok(requestInsert?.with_check?.includes('websites'), 'request inserts check website ownership')
    assert.ok(requestInsert.with_check.includes('is_staff'))
    const requestUpdate = policyMap.get('audit_requests.audit_requests_update')
    assert.ok(requestUpdate?.qual?.includes('is_admin'))
    assert.ok(requestUpdate?.with_check?.includes('is_admin'))
    assert.equal(`${requestUpdate.qual} ${requestUpdate.with_check}`.includes('is_staff'), false)
    const reportSelect = policyMap.get('audit_reports.audit_reports_select')
    assert.ok(reportSelect?.qual?.includes("approval_status = 'approved'"))
    assert.ok(reportSelect.qual.includes('auth.uid()'))
  })
}

async function applyMigrations() {
  const migrationFiles = fs.readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  assert.ok(migrationFiles.includes('20261206000001_report_approval_workflow.sql'))
  assert.ok(migrationFiles.includes('20261208000001_audit_request_approval_workflow.sql'))
  assert.ok(migrationFiles.includes('20261209000001_audit_requests_update_admin_only.sql'))
  assert.ok(migrationFiles.includes('20261209000002_unique_active_audit_request_per_website.sql'))

  await localPool.query(`CREATE DATABASE "${dbName}" TEMPLATE template0`)
  testDatabaseCreated = true
  appPool = new pg.Pool({
    connectionString: testUrl.toString(),
    ssl: false,
    max: 10,
    connectionTimeoutMillis: 3000,
  })
  await appPool.query(`
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
      email text,
      email_confirmed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE FUNCTION auth.uid() RETURNS uuid
      LANGUAGE sql STABLE
      AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
  `)

  const roles = await appPool.query(
    `SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role')`,
  )
  assert.deepEqual(roles.rows.map((row) => row.rolname).sort(), ['anon', 'authenticated', 'service_role'])

  for (const migration of migrationFiles) {
    await appPool.query(fs.readFileSync(path.join(MIGRATIONS, migration), 'utf8'))
  }
  await appPool.end()
  appPool = null
}

const dns = (await import('node:dns/promises')).default
const originalLookup = dns.lookup
const realFetch = globalThis.fetch
const pageSpeedCalls = []
const websiteRequests = []
const dnsLookups = []
const resendCalls = []
let pageSpeedMode = new Map()
let resendMode = 'failure'

dns.lookup = async (hostname, options) => {
  dnsLookups.push(hostname)
  if (hostname === 'dns-failure.example.com') throw new Error('mock DNS failure')
  const address = ['private-audit.example.com', 'private-redirect.example.com'].includes(hostname)
    ? '10.20.30.40'
    : '93.184.216.34'
  if (options?.all) return [{ address, family: 4 }]
  return { address, family: 4 }
}

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input))
  if (url.hostname === 'www.googleapis.com') {
    const strategy = url.searchParams.get('strategy')
    const auditUrl = url.searchParams.get('url')
    pageSpeedCalls.push({ strategy, auditUrl })
    if (pageSpeedMode.get(new URL(auditUrl).hostname) === 'failure') {
      return new Response(JSON.stringify({ error: { message: 'Mock PageSpeed failure' } }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({
      id: auditUrl,
      lighthouseResult: {
        finalUrl: auditUrl,
        lighthouseVersion: 'test',
        fetchTime: new Date().toISOString(),
        categories: {
          performance: { score: 0.8, auditRefs: [] },
          accessibility: { score: 0.9, auditRefs: [] },
          'best-practices': { score: 0.9, auditRefs: [] },
          seo: { score: 1, auditRefs: [] },
        },
        audits: {},
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  if (url.hostname === 'api.resend.com') {
    const payload = JSON.parse(init.body)
    resendCalls.push(payload)
    if (resendMode === 'failure') {
      return new Response(JSON.stringify({ message: 'Mock Resend failure' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ id: `re_local_mock_${resendCalls.length}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }

  throw new Error(`Blocked unexpected outbound request to ${url.origin}`)
}
const restoreAuditTargetHttp = mockAuditTargetHttp((url, method) => {
  websiteRequests.push({ hostname: url.hostname, method })
  if (url.hostname === 'unsafe-redirect.example.com') {
    return { status: 302, headers: { location: 'http://127.0.0.1/private' } }
  }
  if (url.hostname === 'redirect-dns.example.com') {
    return { status: 302, headers: { location: 'https://private-redirect.example.com' } }
  }
  if (url.hostname === 'audit-network-failure.example.com') {
    throw new Error('Mock target website network failure')
  }
  if (!url.hostname.endsWith('.example.com')) {
    throw new Error(`Blocked unexpected target request to ${url.origin}`)
  }
  return {
    status: 200,
    headers: {
      'strict-transport-security': 'max-age=31536000',
      'content-security-policy': "default-src 'self'",
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'strict-origin-when-cross-origin',
    },
  }
}, ({ target, addresses }) => {
  const expected = target.hostname === 'private-audit.example.com' ? '10.20.30.40' : '93.184.216.34'
  assert.ok(addresses.every((entry) => entry.address === expected))
})

function client(base) {
  let cookie = ''
  return {
    async req(method, route, body) {
      const response = await realFetch(`${base}${route}`, {
        method,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      for (const header of response.headers.getSetCookie?.() || []) {
        const pair = header.split(';')[0]
        if (pair.startsWith('siteops_session=')) cookie = pair
      }
      const contentType = response.headers.get('content-type') || ''
      return {
        status: response.status,
        contentType,
        disposition: response.headers.get('content-disposition'),
        json: contentType.includes('application/json') ? await response.json() : null,
        buffer: contentType.includes('application/json') ? null : Buffer.from(await response.arrayBuffer()),
      }
    },
  }
}

async function waitForStatus(requestId, status) {
  for (let i = 0; i < 240; i++) {
    const request = await db.one('SELECT status FROM audit_requests WHERE id = ?', requestId)
    if (request?.status === status) return request
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for request to reach ${status}`)
}

async function waitForEmailLog(userId, status) {
  for (let i = 0; i < 120; i++) {
    const result = await db.one(
      `SELECT id FROM email_logs WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 1`,
      userId, status,
    )
    if (result) return result
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for a ${status} email log`)
}

async function addUser(email, name, role) {
  const userId = db.id()
  await db.run(
    `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
     VALUES (?,?,?,?,?,'active',CURRENT_TIMESTAMP)`,
    userId, email, hashPassword('PgApprovalPass123!'), name, role,
  )
  const session = client(base)
  const login = await session.req(
    role === 'admin' || role === 'super_admin' ? 'POST' : 'POST',
    role === 'admin' || role === 'super_admin' ? '/api/auth/admin/login' : '/api/auth/login',
    { email, password: role === 'admin' || role === 'super_admin' ? process.env.ADMIN_PASSWORD : 'PgApprovalPass123!' },
  )
  assert.equal(login.status, 200)
  return { id: userId, client: session }
}

let base

async function main() {
  const source = await localPool.query(`
    SELECT current_database() AS database, inet_server_addr()::text AS address,
           current_setting('server_version_num') AS version
  `)
  assert.equal(source.rows[0].database, sourceDatabase)

  await applyMigrations()

  db = await import('../server/db.mjs')
  ;({ hashPassword } = await import('../server/auth.mjs'))
  closeDb = db.closeDb
  const initialized = await db.initDb()
  assert.ok(initialized)

  appPool = await appPoolForCheck()
  await assertAuditSchema(appPool, 'Disposable PostgreSQL test database')
  await check('authenticated table grants remain revoked outside the RLS test setup', async () => {
    const privileges = await appPool.query(`
      SELECT has_table_privilege('authenticated', 'public.audit_requests', 'SELECT') AS request_select,
             has_table_privilege('authenticated', 'public.audit_reports', 'SELECT') AS report_select
    `)
    assert.deepEqual(privileges.rows[0], { request_select: false, report_select: false })
  })
  await appPool.query(`
    GRANT SELECT, UPDATE ON public.audit_requests TO authenticated;
    GRANT SELECT ON public.audit_reports TO authenticated;
  `)
  await check('audit request and report defaults and invalid status constraint work in PostgreSQL', async () => {
    const userId = db.id()
    const websiteId = db.id()
    const requestId = db.id()
    const reportId = db.id()
    await appPool.query('BEGIN')
    try {
      await appPool.query(
        `INSERT INTO users (id, email, full_name) VALUES ($1, $2, 'Schema Probe')`,
        [userId, `${runId}-schema@example.com`],
      )
      await appPool.query(
        `INSERT INTO websites (id, user_id, customer_id, name, url)
         VALUES ($1, $2, $2, 'Schema Probe', 'https://schema.example.com')`,
        [websiteId, userId],
      )
      await appPool.query(
        `INSERT INTO audit_requests (id, website_id, user_id, customer_id)
         VALUES ($1, $2, $3, $3)`,
        [requestId, websiteId, userId],
      )
      const request = await appPool.query(
        `SELECT status, audit_scope, priority, strategy, enquiry_status FROM audit_requests WHERE id = $1`,
        [requestId],
      )
      assert.deepEqual(request.rows[0], {
        status: 'pending', audit_scope: 'full_site_health', priority: 'normal',
        strategy: 'both', enquiry_status: 'new',
      })
      await appPool.query(
        `INSERT INTO audit_reports (id, audit_request_id, website_id, user_id, customer_id, url)
         VALUES ($1, $2, $3, $4, $4, 'https://schema.example.com')`,
        [reportId, requestId, websiteId, userId],
      )
      const report = await appPool.query(
        `SELECT approval_status FROM audit_reports WHERE id = $1`, [reportId],
      )
      assert.equal(report.rows[0].approval_status, 'pending')
      await assert.rejects(
        appPool.query(`UPDATE audit_requests SET status = 'not-a-state' WHERE id = $1`, [requestId]),
        /audit_requests_status_check/,
      )
    } finally {
      await appPool.query('ROLLBACK')
    }
  })
  const { app: serverApp } = await import('../server/index.mjs')
  const { recoverStaleAuditRequests, reserveApprovedAudit } = await import('../server/routes/customer.mjs')
  const { restoreUndispatchedAuditAttempt } = await import('../server/routes/admin.mjs')
  server = serverApp.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`

  const admin = client(base)
  const login = await admin.req('POST', '/api/auth/admin/login', {
    email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD,
  })
  assert.equal(login.status, 200)
  const adminUser = await db.one('SELECT id, email, role FROM users WHERE email = ?', process.env.ADMIN_EMAIL)
  const customer = await addUser(`pg-audit-customer-${runId}@example.com`, 'Audit Customer', 'customer')
  const otherCustomer = await addUser(`pg-audit-other-${runId}@example.com`, 'Other Customer', 'customer')
  const duplicateCustomer = await addUser(`pg-audit-duplicate-${runId}@example.com`, 'Duplicate Customer', 'customer')
  const support = await addUser(`pg-audit-support-${runId}@example.com`, 'Audit Support', 'support')

  async function requestAudit(user, hostname, name) {
    const response = await user.client.req('POST', '/api/audit-requests', {
      url: `https://${hostname}`,
      display_name: name,
    })
    return response
  }

  const pendingRequestId = await check('customer request remains pending; no audit or PDF runs before admin approval', async () => {
    const beforeCalls = pageSpeedCalls.length
    const beforeWebsiteRequests = websiteRequests.length
    const response = await requestAudit(customer, 'audit-approval.example.com', 'Audit Approval')
    assert.equal(response.status, 202)
    const requestId = response.json.audit_request_id
    assert.equal(response.json.status, 'pending_admin_approval')
    assert.equal((await db.one('SELECT status FROM audit_requests WHERE id = ?', requestId)).status, 'pending_admin_approval')
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 0)
    assert.equal(pageSpeedCalls.length, beforeCalls)
    assert.equal(websiteRequests.length, beforeWebsiteRequests)
    assert.equal(fs.existsSync(path.join(tmpDir, 'reports')), false)
    const site = await db.one('SELECT website_id FROM audit_requests WHERE id = ?', requestId)
    const duplicate = await customer.client.req('POST', '/api/audit-requests', {
      website_id: site.website_id,
    })
    assert.equal(duplicate.status, 409)
    assert.ok((await customer.client.req('GET', '/api/audit-requests')).json.requests.some((row) => row.id === requestId))
    assert.equal((await otherCustomer.client.req('GET', '/api/audit-requests')).json.requests.length, 0)
    return requestId
  })

  assert.ok(pendingRequestId, 'initial pending request was created')

  await check('concurrent customer submissions create only one active request per website', async () => {
    const websiteId = db.id()
    await db.run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
       VALUES (?,?,?,?,?,?,?, 'active')`,
      websiteId, duplicateCustomer.id, duplicateCustomer.id, 'Concurrent Site', 'Concurrent Site',
      'https://concurrent.example.com', 'concurrent.example.com',
    )
    const submissions = await Promise.all([
      duplicateCustomer.client.req('POST', '/api/audit-requests', { website_id: websiteId }),
      duplicateCustomer.client.req('POST', '/api/audit-requests', { website_id: websiteId }),
    ])
    assert.deepEqual(submissions.map((response) => response.status).sort(), [202, 409])
    const active = await db.all(
      `SELECT id FROM audit_requests
        WHERE website_id = ? AND status IN ('pending','pending_admin_approval','in_progress','audit_in_progress','running')`,
      websiteId,
    )
    assert.equal(active.length, 1)
  })

  await check('authenticated RLS isolates request rows and denies support updates', async () => {
    const ownerRows = await withAuthenticatedClaims(customer.id, (connection) =>
      connection.query('SELECT id FROM public.audit_requests WHERE id = $1', [pendingRequestId]))
    const otherRows = await withAuthenticatedClaims(otherCustomer.id, (connection) =>
      connection.query('SELECT id FROM public.audit_requests WHERE id = $1', [pendingRequestId]))
    const supportRows = await withAuthenticatedClaims(support.id, (connection) =>
      connection.query('SELECT id FROM public.audit_requests WHERE id = $1', [pendingRequestId]))
    const supportUpdate = await withAuthenticatedClaims(support.id, (connection) =>
      connection.query(
        `UPDATE public.audit_requests SET priority = priority WHERE id = $1 RETURNING id`,
        [pendingRequestId],
      ))
    const adminUpdate = await withAuthenticatedClaims((await db.one(
      'SELECT id FROM users WHERE email = ?', process.env.ADMIN_EMAIL,
    )).id, (connection) =>
      connection.query(
        `UPDATE public.audit_requests SET priority = priority WHERE id = $1 RETURNING id`,
        [pendingRequestId],
      ))
    assert.equal(ownerRows.rowCount, 1)
    assert.equal(otherRows.rowCount, 0)
    assert.equal(supportRows.rowCount, 1)
    assert.equal(supportUpdate.rowCount, 0)
    assert.equal(adminUpdate.rowCount, 1)
  })

  await check('customer and support cannot approve; direct customer execution is unavailable', async () => {
    assert.equal((await customer.client.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`)).status, 403)
    assert.equal((await support.client.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`)).status, 403)
    assert.equal((await customer.client.req('POST', `/api/audit-requests/${pendingRequestId}/run`)).status, 404)
    assert.equal(pageSpeedCalls.length, 0)
  })

  await check('rejected request cannot execute or be retried', async () => {
    const request = await requestAudit(customer, 'rejected-audit.example.com', 'Rejected Audit')
    assert.equal(request.status, 202)
    const requestId = request.json.audit_request_id
    const rejected = await admin.req('POST', `/api/admin/audit-requests/${requestId}/reject`, { reason: 'Outside requested scope' })
    assert.equal(rejected.status, 200)
    assert.equal(rejected.json.status, 'rejected')
    assert.equal((await db.one('SELECT error FROM audit_requests WHERE id = ?', requestId)).error, 'Outside requested scope')
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/approve`)).status, 409)
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 409)
    assert.equal(pageSpeedCalls.length, 0)
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 0)
  })

  let approvedReportId
  await check('concurrent admin approval executes once and report remains customer-hidden pending second approval', async () => {
    resendMode = 'failure'
    const beforeCalls = pageSpeedCalls.length
    const approvals = await Promise.all([
      admin.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`),
      admin.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`),
    ])
    assert.deepEqual(approvals.map((response) => response.status).sort(), [202, 409])
    await waitForStatus(pendingRequestId, 'completed')
    assert.equal(pageSpeedCalls.length - beforeCalls, 2)
    assert.deepEqual(pageSpeedCalls.slice(-2).map((call) => call.strategy).sort(), ['desktop', 'mobile'])
    assert.equal(websiteRequests.length, 1)
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', pendingRequestId)).n), 1)

    const report = await db.one('SELECT id, approval_status, pdf_file_path FROM audit_reports WHERE audit_request_id = ?', pendingRequestId)
    approvedReportId = report.id
    assert.equal(report.approval_status, 'pending')
    const ownerPendingRows = await withAuthenticatedClaims(customer.id, (connection) =>
      connection.query('SELECT id FROM public.audit_reports WHERE id = $1', [approvedReportId]))
    const otherPendingRows = await withAuthenticatedClaims(otherCustomer.id, (connection) =>
      connection.query('SELECT id FROM public.audit_reports WHERE id = $1', [approvedReportId]))
    assert.equal(ownerPendingRows.rowCount, 0)
    assert.equal(otherPendingRows.rowCount, 0)
    assert.ok(report.pdf_file_path, 'real PDF renderer persisted a report file')
    assert.equal(fs.readdirSync(path.join(tmpDir, 'reports')).filter((file) => file.endsWith('.pdf')).length, 1)

    assert.equal((await customer.client.req('GET', '/api/reports')).json.reports.length, 0)
    assert.equal((await customer.client.req('GET', `/api/reports/${approvedReportId}`)).status, 404)
    assert.equal((await customer.client.req('GET', `/api/reports/${approvedReportId}/pdf`)).status, 404)
    assert.equal((await otherCustomer.client.req('GET', `/api/reports/${approvedReportId}`)).status, 404)
    assert.equal((await otherCustomer.client.req('GET', `/api/reports/${approvedReportId}/pdf`)).status, 404)

    const adminPdf = await admin.req('GET', `/api/admin/reports/${approvedReportId}/pdf`)
    assert.equal(adminPdf.status, 200)
    assert.equal(adminPdf.contentType, 'application/pdf')
    assert.equal(adminPdf.buffer.subarray(0, 5).toString(), '%PDF-')
    await waitForEmailLog(customer.id, 'failed')
    assert.ok(resendCalls.length > 0, 'request email was sent only to mocked Resend')
  })

  await check('non-admin users cannot approve reports; customer isolation survives report approval', async () => {
    assert.equal((await customer.client.req('POST', `/api/admin/reports/${approvedReportId}/approve`)).status, 403)
    assert.equal((await support.client.req('POST', `/api/admin/reports/${approvedReportId}/approve`)).status, 403)
    resendMode = 'success'
    const approval = await admin.req('POST', `/api/admin/reports/${approvedReportId}/approve`)
    assert.equal(approval.status, 200)
    assert.equal(approval.json.report.approval_status, 'approved')
    assert.equal(approval.json.notified, true)
    assert.equal((await customer.client.req('GET', `/api/reports/${approvedReportId}`)).status, 200)
    const ownerApprovedRows = await withAuthenticatedClaims(customer.id, (connection) =>
      connection.query('SELECT id FROM public.audit_reports WHERE id = $1', [approvedReportId]))
    const otherApprovedRows = await withAuthenticatedClaims(otherCustomer.id, (connection) =>
      connection.query('SELECT id FROM public.audit_reports WHERE id = $1', [approvedReportId]))
    assert.equal(ownerApprovedRows.rowCount, 1)
    assert.equal(otherApprovedRows.rowCount, 0)
    const customerPdf = await customer.client.req('GET', `/api/reports/${approvedReportId}/pdf`)
    assert.equal(customerPdf.status, 200)
    assert.equal(customerPdf.contentType, 'application/pdf')
    assert.equal(customerPdf.buffer.subarray(0, 5).toString(), '%PDF-')
    assert.equal((await otherCustomer.client.req('GET', '/api/reports')).json.reports.length, 0)
    assert.equal((await otherCustomer.client.req('GET', `/api/reports/${approvedReportId}`)).status, 404)
    assert.equal((await otherCustomer.client.req('GET', `/api/reports/${approvedReportId}/pdf`)).status, 404)
    assert.ok(resendCalls.length >= 2, 'report approval email was sent only to mocked Resend')
    assert.ok((await db.one(
      `SELECT id FROM notifications WHERE user_id = ? AND type = 'report'`,
      customer.id,
    )))
    assert.ok((await db.one(
      `SELECT id FROM email_logs WHERE user_id = ? AND status = 'sent' ORDER BY created_at DESC LIMIT 1`,
      customer.id,
    )))
  })

  await check('concurrent report approval and rejection allow only one transition and notify only on approval', async () => {
    const raceRequestId = db.id()
    const raceReportId = db.id()
    await db.run(
      `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status)
       VALUES (?, ?, ?, ?, 'completed')`,
      raceRequestId, (await db.one('SELECT id FROM websites WHERE customer_id = ? LIMIT 1', customer.id)).id,
      customer.id, customer.id,
    )
    const website = await db.one('SELECT id FROM websites WHERE customer_id = ? LIMIT 1', customer.id)
    await db.run(
      `INSERT INTO audit_reports (id, audit_request_id, website_id, user_id, customer_id, url)
       VALUES (?, ?, ?, ?, ?, 'https://race.example.com')`,
      raceReportId, raceRequestId, website.id, customer.id, customer.id,
    )
    const emailsBefore = resendCalls.length
    const outcomes = await Promise.all([
      admin.req('POST', `/api/admin/reports/${raceReportId}/approve`, { expected_status: 'pending' }),
      admin.req('POST', `/api/admin/reports/${raceReportId}/reject`, {
        reason: 'Concurrent review decision',
        expected_status: 'pending',
      }),
    ])
    assert.deepEqual(outcomes.map((response) => response.status).sort(), [200, 409])

    const report = await db.one('SELECT approval_status, approval_notified_at FROM audit_reports WHERE id = ?', raceReportId)
    const winner = outcomes.find((response) => response.status === 200)
    if (winner.json.report.approval_status === 'approved') {
      assert.equal(report.approval_status, 'approved')
      assert.ok(report.approval_notified_at)
      assert.equal(resendCalls.length, emailsBefore + 1)
    } else {
      assert.equal(report.approval_status, 'rejected')
      assert.equal(report.approval_notified_at, null)
      assert.equal(resendCalls.length, emailsBefore)
      assert.equal(
        Number((await db.one(
          `SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'report' AND link = ?`,
          customer.id, `/dashboard/reports/${raceReportId}`,
        )).n),
        0,
      )
    }
  })

  await check('audit_failed retries concurrently only once and completes without duplicate reports', async () => {
    const request = await requestAudit(customer, 'audit-retry.example.com', 'Retry Audit')
    assert.equal(request.status, 202)
    const requestId = request.json.audit_request_id
    pageSpeedMode.set('audit-retry.example.com', 'failure')
    const beforeFailure = pageSpeedCalls.length
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/approve`)).status, 202)
    await waitForStatus(requestId, 'audit_failed')
    assert.equal(pageSpeedCalls.length - beforeFailure, 2)
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 0)
    assert.equal(fs.readdirSync(path.join(tmpDir, 'reports')).filter((file) => file.endsWith('.pdf')).length, 1)

    pageSpeedMode.delete('audit-retry.example.com')
    const beforeRetry = pageSpeedCalls.length
    const queuedReservation = reserveApprovedAudit(requestId, db.id())
    assert.ok(queuedReservation, 'test reserves the request ID in the in-memory queue')
    try {
      assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 409)
      assert.equal((await db.one('SELECT status FROM audit_requests WHERE id = ?', requestId)).status, 'audit_failed')
      assert.equal(pageSpeedCalls.length, beforeRetry)
    } finally {
      queuedReservation.release()
    }

    assert.equal((await customer.client.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 403)
    assert.equal((await support.client.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 403)
    assert.equal((await customer.client.req('POST', `/api/audit-requests/${requestId}/run`)).status, 404)
    assert.equal(pageSpeedCalls.length, beforeRetry)
    const retries = await Promise.all([
      admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`),
      admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`),
    ])
    assert.deepEqual(retries.map((response) => response.status).sort(), [202, 409])
    await waitForStatus(requestId, 'completed')
    assert.equal(pageSpeedCalls.length - beforeRetry, 2)
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 1)
    assert.equal(fs.readdirSync(path.join(tmpDir, 'reports')).filter((file) => file.endsWith('.pdf')).length, 2)
    const retryEvent = await db.one(
      `SELECT meta FROM activity_logs WHERE entity_id = ? AND action = 'AUDIT_RETRY_STARTED'`,
      requestId,
    )
    assert.deepEqual(retryEvent.meta, {
      previous_status: 'audit_failed',
      status: 'audit_in_progress',
    })
  })

  await check('dispatch exceptions restore both retryable statuses and permit later retries', async () => {
    for (const previousStatus of ['failed', 'audit_failed']) {
      const created = await requestAudit(customer, 'audit-retry.example.com', `Dispatch ${previousStatus}`)
      assert.equal(created.status, 202)
      const requestId = created.json.audit_request_id
      await db.run(
        `UPDATE audit_requests SET status = ?, error = 'Earlier failure' WHERE id = ?`,
        previousStatus, requestId,
      )
      const originalSetImmediate = globalThis.setImmediate
      globalThis.setImmediate = (callback, ...args) => {
        if (String(callback).includes('executeApprovedAudit')) throw new Error('forced dispatch failure')
        return originalSetImmediate(callback, ...args)
      }
      let response
      try {
        response = await admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`)
      } finally {
        globalThis.setImmediate = originalSetImmediate
      }

      assert.equal(response.status, 503)
      let request = await db.one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
      assert.equal(request.status, previousStatus)
      assert.equal(request.execution_claim_id, null)
      const dispatchFailure = await db.one(
        `SELECT meta FROM activity_logs WHERE entity_id = ? AND action = 'AUDIT_RETRY_DISPATCH_FAILED'`,
        requestId,
      )
      assert.deepEqual(dispatchFailure.meta, {
        previous_status: 'audit_in_progress',
        status: previousStatus,
      })

      assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 202)
      await waitForStatus(requestId, 'completed')
      request = await db.one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
      assert.equal(request.status, 'completed')
      assert.equal(request.execution_claim_id, null)
    }
  })

  await check('a delayed stale-attempt rollback cannot replace a newer retry claim', async () => {
    const websiteId = db.id()
    const requestId = db.id()
    const attemptA = db.id()
    await db.run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
       VALUES (?,?,?,'Claim race site','Claim race site','https://audit-retry.example.com','audit-retry.example.com','active')`,
      websiteId, customer.id, customer.id,
    )
    await db.run(
      `INSERT INTO audit_requests
         (id, website_id, user_id, customer_id, status, started_at, execution_claim_id, error)
       VALUES (?,?,?,?,'audit_in_progress','2000-01-01 00:00:00',?,'Earlier failure')`,
      requestId, websiteId, customer.id, customer.id, attemptA,
    )
    const attemptAReservation = reserveApprovedAudit(requestId, attemptA)
    assert.ok(attemptAReservation)
    await recoverStaleAuditRequests()
    let request = await db.one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
    assert.equal(request.status, 'audit_failed')
    assert.equal(request.execution_claim_id, null)

    const originalSetImmediate = globalThis.setImmediate
    let queuedWorker
    globalThis.setImmediate = (callback, ...args) => {
      if (String(callback).includes('executeApprovedAudit')) {
        queuedWorker = () => callback(...args)
        return undefined
      }
      return originalSetImmediate(callback, ...args)
    }
    let response
    try {
      response = await admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`)
    } finally {
      globalThis.setImmediate = originalSetImmediate
    }
    assert.equal(response.status, 202)
    request = await db.one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
    assert.equal(request.status, 'audit_in_progress')
    assert.ok(request.execution_claim_id)
    assert.notEqual(request.execution_claim_id, attemptA)

    attemptAReservation.release()
    const restored = await restoreUndispatchedAuditAttempt(
      requestId,
      attemptA,
      {
        status: 'failed',
        started_at: '2000-01-01 00:00:00',
        execution_claim_id: null,
        completed_at: null,
        error: 'Earlier failure',
        assigned_admin_id: null,
      },
      adminUser,
      'AUDIT_RETRY_DISPATCH_FAILED',
    )
    assert.equal(restored, false)
    request = await db.one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
    assert.equal(request.status, 'audit_in_progress')
    assert.notEqual(request.execution_claim_id, attemptA)
    await queuedWorker()
    await waitForStatus(requestId, 'completed')
    request = await db.one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
    assert.equal(request.status, 'completed')
    assert.equal(request.execution_claim_id, null)
  })

  await check('legacy failed requests can be retried concurrently only once by an administrator', async () => {
    const websiteId = db.id()
    const requestId = db.id()
    await db.run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
       VALUES (?,?,?,'Legacy retry site','Legacy retry site','https://audit-retry.example.com','audit-retry.example.com','active')`,
      websiteId, customer.id, customer.id,
    )
    await db.run(
      `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status, error)
       VALUES (?,?,?,?,'failed','Legacy provider failure')`,
      requestId, websiteId, customer.id, customer.id,
    )

    const beforeRetry = pageSpeedCalls.length
    assert.equal((await customer.client.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 403)
    assert.equal((await support.client.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 403)
    assert.equal((await customer.client.req('POST', `/api/audit-requests/${requestId}/run`)).status, 404)
    assert.equal(pageSpeedCalls.length, beforeRetry)
    const retries = await Promise.all([
      admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`),
      admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`),
    ])
    assert.deepEqual(retries.map((response) => response.status).sort(), [202, 409])
    await waitForStatus(requestId, 'completed')
    assert.equal(pageSpeedCalls.length - beforeRetry, 2)
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 1)
    const retryEvent = await db.one(
      `SELECT meta FROM activity_logs WHERE entity_id = ? AND action = 'AUDIT_RETRY_STARTED'`,
      requestId,
    )
    assert.deepEqual(retryEvent.meta, {
      previous_status: 'failed',
      status: 'audit_in_progress',
    })
  })

  await check('private DNS, DNS failures, and redirects to private targets are blocked', async () => {
    const privateRequest = await requestAudit(otherCustomer, 'private-audit.example.com', 'Private')
    assert.equal(privateRequest.status, 400)
    assert.match(privateRequest.json.error, /private network address/i)
    const dnsFailure = await requestAudit(otherCustomer, 'dns-failure.example.com', 'DNS Failure')
    assert.equal(dnsFailure.status, 400)
    assert.match(dnsFailure.json.error, /could not resolve/i)

    const redirectRequest = await requestAudit(otherCustomer, 'unsafe-redirect.example.com', 'Unsafe Redirect')
    assert.equal(redirectRequest.status, 202)
    const requestId = redirectRequest.json.audit_request_id
    const before = pageSpeedCalls.length
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/approve`)).status, 202)
    await waitForStatus(requestId, 'audit_failed')
    assert.equal(pageSpeedCalls.length, before)
    assert.match((await db.one('SELECT error FROM audit_requests WHERE id = ?', requestId)).error, /private and local network/i)
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 0)
  })

  await check('redirect hostnames are resolved and validated before the redirected connection', async () => {
    const request = await requestAudit(otherCustomer, 'redirect-dns.example.com', 'Private DNS Redirect')
    assert.equal(request.status, 202)
    const requestId = request.json.audit_request_id
    const before = pageSpeedCalls.length
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/approve`)).status, 202)
    await waitForStatus(requestId, 'audit_failed')
    assert.ok(dnsLookups.includes('private-redirect.example.com'))
    assert.equal(websiteRequests.filter((entry) =>
      entry.hostname === 'private-redirect.example.com').length, 0)
    assert.equal(pageSpeedCalls.length, before)
    assert.match(
      (await db.one('SELECT error FROM audit_requests WHERE id = ?', requestId)).error,
      /private network address/i,
    )
  })

  await check('target website network failures stay mocked and do not bypass audit behavior', async () => {
    const request = await requestAudit(otherCustomer, 'audit-network-failure.example.com', 'Network Failure')
    assert.equal(request.status, 202)
    const requestId = request.json.audit_request_id
    const before = pageSpeedCalls.length
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/approve`)).status, 202)
    await waitForStatus(requestId, 'completed')
    assert.equal(pageSpeedCalls.length - before, 2)
    assert.ok(websiteRequests.some((entry) => entry.hostname === 'audit-network-failure.example.com'))
    assert.equal(Number((await db.one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 1)
  })
}

async function appPoolForCheck() {
  return new pg.Pool({
    connectionString: testUrl.toString(),
    ssl: false,
    max: 1,
    connectionTimeoutMillis: 3000,
  })
}

async function withAuthenticatedClaims(userId, action) {
  const connection = await appPool.connect()
  try {
    await connection.query('BEGIN')
    await connection.query('SET LOCAL ROLE authenticated')
    await connection.query(
      `SELECT set_config('request.jwt.claim.sub', $1, true),
              set_config('request.jwt.claim.role', 'authenticated', true),
              set_config('request.jwt.claims', $2, true)`,
      [userId, JSON.stringify({ sub: userId, role: 'authenticated', aud: 'authenticated' })],
    )
    return await action(connection)
  } finally {
    try { await connection.query('ROLLBACK') } finally { connection.release() }
  }
}

let cleanupError
try {
  await main()
} catch (error) {
  fail++
  console.error(`  ✗ PostgreSQL integration setup: ${error.stack || error.message}`)
} finally {
  globalThis.fetch = realFetch
  restoreAuditTargetHttp()
  dns.lookup = originalLookup
  if (server) {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
  if (db && closeDb) {
    try { await closeDb() } catch (error) { cleanupError = error }
  }
  if (appPool) {
    try { await appPool.end() } catch (error) { cleanupError ||= error }
  }
  try {
    if (testDatabaseCreated) {
      await localPool.query(`DROP DATABASE "${dbName}" WITH (FORCE)`)
      testDatabaseCreated = false
    }
  } catch (error) {
    cleanupError ||= error
  }
  try {
    await localPool.end()
  } catch (error) {
    cleanupError ||= error
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  } catch (error) {
    cleanupError ||= error
  }
}

if (cleanupError) {
  fail++
  console.error(`  ✗ PostgreSQL integration cleanup: ${cleanupError.message}`)
}
console.log(`\nPostgreSQL audit approval tests: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
