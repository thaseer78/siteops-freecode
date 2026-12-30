#!/usr/bin/env node
/**
 * Isolated two-stage audit approval tests with a temporary SQLite database.
 * PageSpeed and the submitted public sites are mocked; PDFs use the real renderer.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mockAuditTargetHttp } from './helpers/mock-audit-target-http.mjs'

process.loadEnvFile = undefined
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-audit-approval-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATA_DIR = tmpDir
process.env.NODE_ENV = 'production'
process.env.PORT = '0'
process.env.API_PORT = '0'
process.env.ADMIN_EMAIL = 'admin-audit-approval@example.com'
process.env.ADMIN_PASSWORD = 'AdminAuditApprovalPass123!'
process.env.RESEND_API_KEY = 're_test_local_mock_only'
process.env.RESEND_FROM_EMAIL = 'Inspectra Tests <reports@example.com>'
delete process.env.EXPO_ACCESS_TOKEN

const dns = (await import('node:dns/promises')).default
const originalLookup = dns.lookup
const dnsLookups = []
dns.lookup = async (hostname, options) => {
  dnsLookups.push(hostname)
  const address = hostname === 'redirect-audit.example.com' ? '93.184.216.35' : '93.184.216.34'
  if (options?.all) return [{ address, family: 4 }]
  return { address, family: 4 }
}

let pageSpeedCalls = 0
let pageSpeedMode = 'success'
let resendCalls = 0
const realFetch = globalThis.fetch
const websiteRequests = []
const restoreAuditTargetHttp = mockAuditTargetHttp((target) => {
  websiteRequests.push(target.hostname)
  if (target.hostname === 'redirect-audit.example.com') {
    return { status: 302, headers: { location: 'http://127.0.0.1/private' } }
  }
  if (target.hostname === 'audit-one.example.com' || target.hostname === 'audit-retry.example.com') {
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
  }
  throw new Error(`Blocked unexpected target request to ${target.origin}`)
}, ({ target, addresses, servername }) => {
  assert.ok(addresses.every((entry) => entry.address === '93.184.216.34' || entry.address === '93.184.216.35'))
  if (target.protocol === 'https:') assert.equal(servername, target.hostname)
})
globalThis.fetch = async (input, init) => {
  const target = new URL(String(input))
  if (target.hostname === 'api.resend.com' && target.pathname === '/emails') {
    resendCalls++
    return new Response(JSON.stringify({ id: `re_local_mock_${resendCalls}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  if (target.hostname === 'www.googleapis.com') {
    pageSpeedCalls++
    if (pageSpeedMode === 'failure') {
      return new Response(JSON.stringify({ error: { message: 'Mock PageSpeed failure' } }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({
      id: target.searchParams.get('url'),
      lighthouseResult: {
        finalUrl: target.searchParams.get('url'),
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
    throw new Error(`Blocked unexpected outbound request to ${target.origin}`)
}

const { app } = await import('../server/index.mjs')
const { all, closeDb, id, one, run } = await import('../server/db.mjs')
const { hashPassword } = await import('../server/auth.mjs')
const { recoverStaleAuditRequests, reserveApprovedAudit } = await import('../server/routes/customer.mjs')
const { restoreUndispatchedAuditAttempt } = await import('../server/routes/admin.mjs')
const { isPrivateAddress } = await import('../server/audit.mjs')

const server = app.listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const base = `http://127.0.0.1:${server.address().port}`

function client() {
  let cookie = ''
  return {
    async req(method, route, body) {
      const response = await realFetch(`${base}${route}`, {
        method,
        headers: {
          origin: base,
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

const checks = []
async function check(name, fn) {
  try {
    await fn()
    checks.push({ name, ok: true })
  } catch (error) {
    checks.push({ name, ok: false, error })
  }
}

async function addUser(email, name, role) {
  const userId = id()
  await run(
    `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
     VALUES (?,?,?,?,?,'active',CURRENT_TIMESTAMP)`,
    userId, email, hashPassword('TestPassword123!'), name, role,
  )
  const session = client()
  const login = await session.req('POST', '/api/auth/login', { email, password: 'TestPassword123!' })
  assert.equal(login.status, 200)
  return { id: userId, client: session }
}

async function requestAudit(customer, host, name) {
  const response = await customer.req('POST', '/api/audit-requests', {
    url: `https://${host}`,
    display_name: name,
  })
  assert.equal(response.status, 202)
  return response.json.audit_request_id
}

async function waitForStatus(requestId, status) {
  for (let i = 0; i < 200; i++) {
    const request = await one('SELECT status FROM audit_requests WHERE id = ?', requestId)
    if (request?.status === status) return request
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for request ${requestId} to reach ${status}`)
}

let pass = 0
let fail = 0
try {
  const admin = client()
  const adminLogin = await admin.req('POST', '/api/auth/admin/login', {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  })
  assert.equal(adminLogin.status, 200)
  const adminUser = await one('SELECT id, email, role FROM users WHERE email = ?', process.env.ADMIN_EMAIL)
  const customer = await addUser('customer-audit@example.com', 'Audit Customer', 'customer')
  const duplicateCustomer = await addUser('duplicate-audit@example.com', 'Duplicate Customer', 'customer')
  const support = await addUser('support-audit@example.com', 'Audit Support', 'support')

  await check('SQLite audit requests persist nullable execution claim identifiers', async () => {
    const columns = await all('PRAGMA table_info(audit_requests)')
    const claimColumn = columns.find((column) => column.name === 'execution_claim_id')
    assert.ok(claimColumn)
    assert.equal(claimColumn.type.toUpperCase(), 'TEXT')
    assert.equal(claimColumn.notnull, 0)
  })

  await check('reserved IPv4 and IPv6 destinations are rejected', async () => {
    for (const address of [
      '0.1.2.3', '100.64.0.1', '192.0.2.1', '192.31.196.1', '198.51.100.1',
      '203.0.113.1', '224.0.0.1', '240.0.0.1', '::', '::1',
      '::ffff:127.0.0.1', '64:ff9b::a00:1', '100::1', '2001:db8::1',
      '2002::1', '3fff::1', 'fc00::1', 'fe80::1', 'ff02::1',
    ]) assert.equal(isPrivateAddress(address), true, `${address} is blocked`)
    assert.equal(isPrivateAddress('93.184.216.34'), false)
    assert.equal(isPrivateAddress('2001:4860:4860::8888'), false)
  })

  await check('interrupted approved requests become retryable failures', async () => {
    const websiteId = id()
    const requestId = id()
    await run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
       VALUES (?,?,?,'Interrupted site','Interrupted site','https://interrupted.example.com','interrupted.example.com','active')`,
      websiteId, customer.id, customer.id,
    )
    await run(
      `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status, started_at)
       VALUES (?,?,?,?,'audit_in_progress','2000-01-01 00:00:00')`,
      requestId, websiteId, customer.id, customer.id,
    )
    const before = pageSpeedCalls
    await recoverStaleAuditRequests()
    const failedRequest = await one('SELECT status, error FROM audit_requests WHERE id = ?', requestId)
    assert.equal(failedRequest.status, 'audit_failed')
    assert.match(failedRequest.error, /administrator can retry/)
    assert.equal(pageSpeedCalls, before)
    assert.ok(await one(
      `SELECT id FROM activity_logs WHERE entity_id = ? AND action = 'AUDIT_WORKER_INTERRUPTED'`,
      requestId,
    ))
  })

  await check('customer request creates no audit or PDF before approval', async () => {
    const requestId = await requestAudit(customer.client, 'audit-one.example.com', 'Audit One')
    assert.equal(pageSpeedCalls, 0)
    assert.equal(Number((await one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 0)
    assert.equal(fs.existsSync(path.join(tmpDir, 'reports')), false)
    assert.equal((await one('SELECT status FROM audit_requests WHERE id = ?', requestId)).status, 'pending_admin_approval')
  })

  await check('concurrent customer submissions create only one active request per website', async () => {
    const websiteId = id()
    await run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
       VALUES (?,?,?,'Concurrent site','Concurrent site','https://concurrent.example.com','concurrent.example.com','active')`,
      websiteId, duplicateCustomer.id, duplicateCustomer.id,
    )
    const submissions = await Promise.all([
      duplicateCustomer.client.req('POST', '/api/audit-requests', { website_id: websiteId }),
      duplicateCustomer.client.req('POST', '/api/audit-requests', { website_id: websiteId }),
    ])
    assert.deepEqual(submissions.map((response) => response.status).sort(), [202, 409])
    const active = await all(
      `SELECT id FROM audit_requests
        WHERE website_id = ? AND status IN ('pending','pending_admin_approval','in_progress','audit_in_progress','running')`,
      websiteId,
    )
    assert.equal(active.length, 1)
    await run(`UPDATE audit_requests SET status = 'completed' WHERE website_id = ?`, websiteId)
  })

  const pendingRequestId = (await all(
    `SELECT id FROM audit_requests WHERE status = 'pending_admin_approval' LIMIT 1`,
  ))[0].id
  await check('pending requests appear in the admin dashboard', async () => {
    const overview = await admin.req('GET', '/api/admin/overview')
    assert.equal(overview.status, 200)
    assert.equal(overview.json.pendingAuditApprovals, 1)
    assert.ok(overview.json.pendingAuditRequests.some((request) => request.id === pendingRequestId))
  })

  await check('customer and non-admin cannot approve or directly execute requests', async () => {
    assert.equal((await customer.client.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`)).status, 403)
    assert.equal((await support.client.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`)).status, 403)
    assert.equal((await customer.client.req('POST', `/api/audit-requests/${pendingRequestId}/run`)).status, 404)
    assert.equal(pageSpeedCalls, 0)
  })

  await check('rejected request never executes', async () => {
    const rejectedId = await requestAudit(customer.client, 'redirect-audit.example.com', 'Rejected site')
    const rejected = await admin.req('POST', `/api/admin/audit-requests/${rejectedId}/reject`, { reason: 'Outside requested scope' })
    assert.equal(rejected.status, 200)
    assert.equal(rejected.json.status, 'rejected')
    assert.equal((await one('SELECT error FROM audit_requests WHERE id = ?', rejectedId)).error, 'Outside requested scope')
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${rejectedId}/approve`)).status, 409)
    assert.equal(pageSpeedCalls, 0)
    assert.equal(Number((await one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', rejectedId)).n), 0)
  })

  let reportId
  await check('concurrent approvals execute once and customer access waits for report approval', async () => {
    const before = pageSpeedCalls
    const beforeWebRequests = websiteRequests.length
    const approvals = await Promise.all([
      admin.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`),
      admin.req('POST', `/api/admin/audit-requests/${pendingRequestId}/approve`),
    ])
    assert.deepEqual(approvals.map((response) => response.status).sort(), [202, 409])
    await waitForStatus(pendingRequestId, 'completed')
    assert.equal(pageSpeedCalls - before, 2)
    assert.equal(websiteRequests.length - beforeWebRequests, 1)
    assert.equal(websiteRequests.at(-1), 'audit-one.example.com')
    assert.ok(dnsLookups.includes('audit-one.example.com'))

    const report = await one('SELECT id, approval_status FROM audit_reports WHERE audit_request_id = ?', pendingRequestId)
    reportId = report.id
    assert.equal(report.approval_status, 'pending')
    assert.equal(Number((await one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', pendingRequestId)).n), 1)
    assert.equal((await customer.client.req('GET', '/api/reports')).json.reports.length, 0)
    assert.equal((await customer.client.req('GET', `/api/reports/${reportId}`)).status, 404)
    assert.equal((await customer.client.req('GET', `/api/reports/${reportId}/pdf`)).status, 404)

    const adminPdf = await admin.req('GET', `/api/admin/reports/${reportId}/pdf`)
    assert.equal(adminPdf.status, 200)
    assert.equal(adminPdf.contentType, 'application/pdf')
    assert.match(adminPdf.disposition, /^attachment; filename="Inspectra-Audit-One-.*\.pdf"$/)
    assert.equal(adminPdf.buffer.subarray(0, 5).toString(), '%PDF-')
    assert.equal(fs.readdirSync(path.join(tmpDir, 'reports')).filter((file) => file.endsWith('.pdf')).length, 1)

    assert.equal((await admin.req('POST', `/api/admin/reports/${reportId}/approve`)).status, 200)
    assert.equal((await customer.client.req('GET', `/api/reports/${reportId}`)).status, 200)
    assert.equal((await customer.client.req('GET', `/api/reports/${reportId}/pdf`)).status, 200)
  })

  await check('audit_failed retries concurrently only once and completes without duplicate reports', async () => {
    const retryId = await requestAudit(customer.client, 'audit-retry.example.com', 'Retry site')
    pageSpeedMode = 'failure'
    const beforeFailure = pageSpeedCalls
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${retryId}/approve`)).status, 202)
    await waitForStatus(retryId, 'audit_failed')
    assert.equal(pageSpeedCalls - beforeFailure, 2)
    assert.equal(Number((await one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', retryId)).n), 0)

    pageSpeedMode = 'success'
    const beforeRetry = pageSpeedCalls
    const queuedReservation = reserveApprovedAudit(retryId, id())
    assert.ok(queuedReservation, 'test reserves the request ID in the in-memory queue')
    try {
      assert.equal((await admin.req('POST', `/api/admin/audit-requests/${retryId}/retry`)).status, 409)
      assert.equal((await one('SELECT status FROM audit_requests WHERE id = ?', retryId)).status, 'audit_failed')
      assert.equal(pageSpeedCalls, beforeRetry)
    } finally {
      queuedReservation.release()
    }

    assert.equal((await customer.client.req('POST', `/api/admin/audit-requests/${retryId}/retry`)).status, 403)
    assert.equal((await support.client.req('POST', `/api/admin/audit-requests/${retryId}/retry`)).status, 403)
    assert.equal((await customer.client.req('POST', `/api/audit-requests/${retryId}/run`)).status, 404)
    assert.equal(pageSpeedCalls, beforeRetry)
    const retries = await Promise.all([
      admin.req('POST', `/api/admin/audit-requests/${retryId}/retry`),
      admin.req('POST', `/api/admin/audit-requests/${retryId}/retry`),
    ])
    assert.deepEqual(retries.map((response) => response.status).sort(), [202, 409])
    await waitForStatus(retryId, 'completed')
    assert.equal(pageSpeedCalls - beforeRetry, 2)
    assert.equal(Number((await one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', retryId)).n), 1)
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${retryId}/retry`)).status, 409)
    const event = await one(
      `SELECT COUNT(*) AS n FROM activity_logs WHERE entity_id = ? AND action IN ('AUDIT_REQUEST_APPROVED','AUDIT_RETRY_STARTED','AUDIT_EXECUTED')`,
      retryId,
    )
    assert.equal(Number(event.n), 3)
    const retryEvent = await one(
      `SELECT meta FROM activity_logs WHERE entity_id = ? AND action = 'AUDIT_RETRY_STARTED'`,
      retryId,
    )
    assert.deepEqual(JSON.parse(retryEvent.meta), {
      previous_status: 'audit_failed',
      status: 'audit_in_progress',
    })
  })

  await check('dispatch exceptions restore both retryable statuses and permit later retries', async () => {
    for (const previousStatus of ['failed', 'audit_failed']) {
      const requestId = await requestAudit(customer.client, 'audit-retry.example.com', `Dispatch ${previousStatus}`)
      await run(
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
      let request = await one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
      assert.equal(request.status, previousStatus)
      assert.equal(request.execution_claim_id, null)
      const dispatchFailure = await one(
        `SELECT meta FROM activity_logs WHERE entity_id = ? AND action = 'AUDIT_RETRY_DISPATCH_FAILED'`,
        requestId,
      )
      assert.deepEqual(JSON.parse(dispatchFailure.meta), {
        previous_status: 'audit_in_progress',
        status: previousStatus,
      })

      assert.equal((await admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 202)
      await waitForStatus(requestId, 'completed')
      request = await one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
      assert.equal(request.status, 'completed')
      assert.equal(request.execution_claim_id, null)
    }
  })

  await check('a delayed stale-attempt rollback cannot replace a newer retry claim', async () => {
    const websiteId = id()
    const requestId = id()
    const attemptA = id()
    await run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
       VALUES (?,?,?,'Claim race site','Claim race site','https://audit-retry.example.com','audit-retry.example.com','active')`,
      websiteId, customer.id, customer.id,
    )
    await run(
      `INSERT INTO audit_requests
         (id, website_id, user_id, customer_id, status, started_at, execution_claim_id, error)
       VALUES (?,?,?,?,'audit_in_progress','2000-01-01 00:00:00',?,'Earlier failure')`,
      requestId, websiteId, customer.id, customer.id, attemptA,
    )
    const attemptAReservation = reserveApprovedAudit(requestId, attemptA)
    assert.ok(attemptAReservation)
    let request = await one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
    assert.equal(request.status, 'audit_in_progress')
    assert.equal(request.execution_claim_id, attemptA)

    await recoverStaleAuditRequests()
    request = await one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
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
    request = await one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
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
    request = await one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
    assert.equal(request.status, 'audit_in_progress')
    assert.notEqual(request.execution_claim_id, attemptA)
    await queuedWorker()
    await waitForStatus(requestId, 'completed')
    request = await one('SELECT status, execution_claim_id FROM audit_requests WHERE id = ?', requestId)
    assert.equal(request.status, 'completed')
    assert.equal(request.execution_claim_id, null)
  })

  await check('legacy failed requests can be retried concurrently only once by an administrator', async () => {
    const websiteId = id()
    const requestId = id()
    await run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
       VALUES (?,?,?,'Legacy retry site','Legacy retry site','https://audit-retry.example.com','audit-retry.example.com','active')`,
      websiteId, customer.id, customer.id,
    )
    await run(
      `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status, error)
       VALUES (?,?,?,?,'failed','Legacy provider failure')`,
      requestId, websiteId, customer.id, customer.id,
    )

    const beforeRetry = pageSpeedCalls
    assert.equal((await customer.client.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 403)
    assert.equal((await support.client.req('POST', `/api/admin/audit-requests/${requestId}/retry`)).status, 403)
    assert.equal((await customer.client.req('POST', `/api/audit-requests/${requestId}/run`)).status, 404)
    assert.equal(pageSpeedCalls, beforeRetry)

    const retries = await Promise.all([
      admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`),
      admin.req('POST', `/api/admin/audit-requests/${requestId}/retry`),
    ])
    assert.deepEqual(retries.map((response) => response.status).sort(), [202, 409])
    await waitForStatus(requestId, 'completed')
    assert.equal(pageSpeedCalls - beforeRetry, 2)
    assert.equal(Number((await one('SELECT COUNT(*) AS n FROM audit_reports WHERE audit_request_id = ?', requestId)).n), 1)
    const retryEvents = await one(
      `SELECT meta FROM activity_logs WHERE entity_id = ? AND action = 'AUDIT_RETRY_STARTED'`,
      requestId,
    )
    assert.deepEqual(JSON.parse(retryEvents.meta), {
      previous_status: 'failed',
      status: 'audit_in_progress',
    })
  })

  await check('unsafe redirect target fails before PageSpeed execution', async () => {
    const redirectId = await requestAudit(customer.client, 'redirect-audit.example.com', 'Redirect site')
    const before = pageSpeedCalls
    assert.equal((await admin.req('POST', `/api/admin/audit-requests/${redirectId}/approve`)).status, 202)
    await waitForStatus(redirectId, 'audit_failed')
    assert.equal(pageSpeedCalls, before)
    assert.match((await one('SELECT error FROM audit_requests WHERE id = ?', redirectId)).error, /Private and local network/)
  })
} finally {
  for (const checkResult of checks) {
    if (checkResult.ok) {
      pass++
      console.log(`  ✓ ${checkResult.name}`)
    } else {
      fail++
      console.error(`  ✗ ${checkResult.name}: ${checkResult.error.stack || checkResult.error.message}`)
    }
  }
  globalThis.fetch = realFetch
  restoreAuditTargetHttp()
  dns.lookup = originalLookup
  server.closeAllConnections?.()
  await new Promise((resolve) => server.close(resolve))
  await closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

console.log(`\nAudit approval tests: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
