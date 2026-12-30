#!/usr/bin/env node
/**
 * Isolated end-to-end tests for the Admin Report Approval Workflow.
 * Uses a temporary SQLite database and mocked Resend responses.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-approval-test-'))
process.loadEnvFile = undefined
process.env.DB_DRIVER = 'sqlite'
process.env.DATA_DIR = tmpDir
process.env.NODE_ENV = 'production'
process.env.PORT = '0'
process.env.API_PORT = '0'
process.env.ADMIN_EMAIL = 'admin-approval@example.com'
process.env.ADMIN_PASSWORD = 'AdminApprovalPass123!'
process.env.RESEND_API_KEY = 're_test_approval_mock_key'
process.env.RESEND_FROM_EMAIL = 'Inspectra Technologies <reports@example.com>'

let sentEmails = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  if (String(url) === 'https://api.resend.com/emails') {
    const payload = JSON.parse(init.body)
    sentEmails.push(payload)
    return new Response(JSON.stringify({ id: `re_approval_${sentEmails.length}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  throw new Error(`Blocked unexpected outbound request to ${new URL(String(url)).origin}`)
}

const { initDb, closeDb, one, all, run, id } = await import('../server/db.mjs')
const { hashPassword } = await import('../server/auth.mjs')
const { persistReport } = await import('../server/audit.mjs')
const { app } = await import('../server/index.mjs')

const server = app.listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const BASE = `http://127.0.0.1:${server.address().port}`

function makeClient() {
  let cookie = ''
  return {
    async req(method, route, body) {
      const res = await realFetch(`${BASE}${route}`, {
        method,
        headers: {
          origin: BASE,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
      const set = res.headers.getSetCookie?.() || []
      for (const c of set) {
        const kv = c.split(';')[0]
        if (kv.startsWith('siteops_session=')) cookie = kv
      }
      const ct = res.headers.get('content-type') || ''
      if (ct.includes('application/json')) return { status: res.status, ct, json: await res.json() }
      return {
        status: res.status,
        ct,
        disposition: res.headers.get('content-disposition'),
        buf: Buffer.from(await res.arrayBuffer()),
      }
    },
  }
}

let pass = 0
let fail = 0
async function test(name, fn) {
  try {
    await fn()
    pass++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    fail++
    console.error(`  ✗ ${name}: ${err.stack || err.message}`)
  }
}

try {
  await initDb()

  // Seed Customer A, Customer B, Support, and Admin
  const custAId = id()
  const custBId = id()
  const supportId = id()
  for (const [uid, email, name, role] of [
    [custAId, 'cust-a@example.com', 'Customer A', 'customer'],
    [custBId, 'cust-b@example.com', 'Customer B', 'customer'],
    [supportId, 'support@example.com', 'Support Staff', 'support'],
  ]) {
    await run(
      `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
       VALUES (?, ?, ?, ?, ?, 'active', CURRENT_TIMESTAMP)`,
      uid, email, hashPassword('UserPass1234!'), name, role,
    )
  }

  const siteAId = id()
  const reqAId = id()
  await run(
    `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
     VALUES (?, ?, ?, 'Site A', 'Site A', 'https://site-a.example.com', 'site-a.example.com', 'active')`,
    siteAId, custAId, custAId,
  )
  await run(
    `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status)
     VALUES (?, ?, ?, ?, 'in_progress')`,
    reqAId, siteAId, custAId, custAId,
  )

  const custA = makeClient()
  const custB = makeClient()
  const support = makeClient()
  const admin = makeClient()

  assert.equal((await custA.req('POST', '/api/auth/login', { email: 'cust-a@example.com', password: 'UserPass1234!' })).status, 200)
  assert.equal((await custB.req('POST', '/api/auth/login', { email: 'cust-b@example.com', password: 'UserPass1234!' })).status, 200)
  assert.equal((await support.req('POST', '/api/auth/login', { email: 'support@example.com', password: 'UserPass1234!' })).status, 200)
  assert.equal((await admin.req('POST', '/api/auth/admin/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })).status, 200)

  let reportId = ''

  await test('newly generated report defaults to pending and does not notify customer', async () => {
    const report = await persistReport(
      { id: reqAId, website_id: siteAId, user_id: custAId, customer_id: custAId, url: 'https://site-a.example.com' },
      { id: custAId, email: 'cust-a@example.com', role: 'customer' },
      {
        mobile: { scores: { performance: 84, accessibility: 92, best_practices: 90, seo: 95 }, overall: 90, metrics: {}, findings: [], lighthouseVersion: '12.0.0' },
        desktop: { scores: { performance: 95, accessibility: 94, best_practices: 96, seo: 98 }, overall: 96, metrics: {}, findings: [], lighthouseVersion: '12.0.0' },
        findings: [],
        core_metrics: {},
        recommendations: [],
        finalUrl: 'https://site-a.example.com',
      },
    )
    reportId = report.id
    assert.equal(report.approval_status, 'pending')
    assert.equal(sentEmails.length, 0)
    const custNotifs = await all('SELECT * FROM notifications WHERE user_id = ? AND type = ?', custAId, 'report')
    assert.equal(custNotifs.length, 0)
  })

  await test('pending report appears in admin dashboard and admin can preview details and PDF', async () => {
    const ov = await admin.req('GET', '/api/admin/overview')
    assert.equal(ov.status, 200)
    assert.ok(ov.json.pendingReports >= 1)

    const list = await admin.req('GET', '/api/admin/reports?approval_status=pending')
    assert.equal(list.status, 200)
    assert.ok(list.json.reports.some((r) => r.id === reportId && r.approval_status === 'pending'))

    const detail = await admin.req('GET', `/api/admin/reports/${reportId}`)
    assert.equal(detail.status, 200)
    assert.equal(detail.json.report.approval_status, 'pending')

    const pdf = await admin.req('GET', `/api/admin/reports/${reportId}/pdf`)
    assert.equal(pdf.status, 200)
    assert.equal(pdf.ct, 'application/pdf')
    assert.match(pdf.disposition, /^attachment; filename="Inspectra-Site-A-.*\.pdf"$/)
    assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-')
    assert.equal((await realFetch(`${BASE}/api/admin/reports/${reportId}/pdf`)).status, 401)
  })

  await test('customer cannot see or download pending report via any route or guessed ID', async () => {
    const list = await custA.req('GET', '/api/reports')
    assert.equal(list.status, 200)
    assert.equal(list.json.reports.length, 0)

    const dash = await custA.req('GET', '/api/dashboard')
    assert.equal(dash.status, 200)
    assert.equal(dash.json.recentReports.length, 0)
    assert.equal(dash.json.counts.reports, 0)

    const reqDetail = await custA.req('GET', `/api/audits/${reqAId}`)
    assert.equal(reqDetail.status, 200)
    assert.equal(reqDetail.json.report, null)

    assert.equal((await custA.req('GET', `/api/reports/${reportId}`)).status, 404)
    assert.equal((await custA.req('GET', `/api/reports/${reportId}/pdf`)).status, 404)
    assert.equal((await custA.req('GET', `/api/v1/reports/${reportId}/pdf`)).status, 404)
    assert.equal((await custA.req('GET', `/api/reports/${id()}`)).status, 404)
  })

  await test('non-admin users cannot approve or reject reports', async () => {
    assert.equal((await custA.req('POST', `/api/admin/reports/${reportId}/approve`)).status, 403)
    assert.equal((await custA.req('POST', `/api/admin/reports/${reportId}/reject`, { reason: 'hack' })).status, 403)
    assert.equal((await support.req('POST', `/api/admin/reports/${reportId}/approve`)).status, 403)
    assert.equal((await support.req('POST', `/api/admin/reports/${reportId}/reject`, { reason: 'nope' })).status, 403)
  })

  await test('admin can reject report with reason and customer remains blocked', async () => {
    const missingReason = await admin.req('POST', `/api/admin/reports/${reportId}/reject`, { reason: '   ' })
    assert.equal(missingReason.status, 400)
    const rej = await admin.req('POST', `/api/admin/reports/${reportId}/reject`, { reason: 'Incomplete mobile trace' })
    assert.equal(rej.status, 200)
    assert.equal(rej.json.report.approval_status, 'rejected')
    assert.equal(rej.json.report.rejection_reason, 'Incomplete mobile trace')
    assert.ok(rej.json.report.rejected_at)

    assert.equal((await custA.req('GET', `/api/reports/${reportId}`)).status, 404)
    assert.equal((await custA.req('GET', `/api/reports/${reportId}/pdf`)).status, 404)
    assert.equal((await admin.req('POST', `/api/admin/reports/${reportId}/send`)).status, 409)

    const log = await one(`SELECT action FROM activity_logs WHERE entity_id = ? AND action = 'REPORT_REJECTED'`, reportId)
    assert.equal(log.action, 'REPORT_REJECTED')
  })

  await test('admin can approve report, records activity, and sends notification once without duplicates', async () => {
    const app1 = await admin.req('POST', `/api/admin/reports/${reportId}/approve`, { expected_status: 'rejected' })
    assert.equal(app1.status, 200)
    assert.equal(app1.json.notified, true)
    assert.equal(app1.json.report.approval_status, 'approved')
    assert.ok(app1.json.report.approved_at)
    assert.equal(sentEmails.length, 1)
    assert.match(sentEmails[0].html, new RegExp(`/dashboard/reports/${reportId}`))

    // Second approve call must not duplicate notification or email
    const app2 = await admin.req('POST', `/api/admin/reports/${reportId}/approve`)
    assert.equal(app2.status, 200)
    assert.equal(app2.json.notified, false)
    assert.equal(sentEmails.length, 1)

    const custNotifs = await all('SELECT * FROM notifications WHERE user_id = ? AND type = ?', custAId, 'report')
    assert.equal(custNotifs.length, 1)

    const log = await one(`SELECT action FROM activity_logs WHERE entity_id = ? AND action = 'REPORT_APPROVED'`, reportId)
    assert.equal(log.action, 'REPORT_APPROVED')
  })

  await test('customer A can access approved report and PDF, while customer B is blocked', async () => {
    const list = await custA.req('GET', '/api/reports')
    assert.equal(list.status, 200)
    assert.equal(list.json.reports.length, 1)
    assert.equal(list.json.reports[0].id, reportId)

    const detail = await custA.req('GET', `/api/reports/${reportId}`)
    assert.equal(detail.status, 200)
    assert.equal(detail.json.report.id, reportId)

    const pdf = await custA.req('GET', `/api/reports/${reportId}/pdf`)
    assert.equal(pdf.status, 200)
    assert.equal(pdf.ct, 'application/pdf')
    assert.match(pdf.disposition, /^attachment; filename="Inspectra-Site-A-.*\.pdf"$/)
    assert.equal(pdf.buf.subarray(0, 5).toString(), '%PDF-')

    // Cross-customer isolation
    assert.equal((await custB.req('GET', '/api/reports')).json.reports.length, 0)
    assert.equal((await custB.req('GET', `/api/reports/${reportId}`)).status, 404)
    assert.equal((await custB.req('GET', `/api/reports/${reportId}/pdf`)).status, 404)
  })

  await test('existing reports inserted without explicit approval default to pending', async () => {
    const legacyReqId = id()
    const legacyId = id()
    await run(
      `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status)
       VALUES (?, ?, ?, ?, 'completed')`,
      legacyReqId, siteAId, custAId, custAId,
    )
    await run(
      `INSERT INTO audit_reports (id, audit_request_id, website_id, user_id, customer_id, status, url)
       VALUES (?, ?, ?, ?, ?, 'completed', 'https://legacy.example.com')`,
      legacyId, legacyReqId, siteAId, custAId, custAId,
    )
    const row = await one('SELECT approval_status FROM audit_reports WHERE id = ?', legacyId)
    assert.equal(row.approval_status, 'pending')
    assert.equal((await custA.req('GET', `/api/reports/${legacyId}`)).status, 404)
  })

  await test('concurrent report approval and rejection allow only one transition and notify only on approval', async () => {
    const raceRequestId = id()
    const raceReportId = id()
    await run(
      `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status)
       VALUES (?, ?, ?, ?, 'completed')`,
      raceRequestId, siteAId, custAId, custAId,
    )
    await run(
      `INSERT INTO audit_reports (id, audit_request_id, website_id, user_id, customer_id, url)
       VALUES (?, ?, ?, ?, ?, 'https://site-a.example.com')`,
      raceReportId, raceRequestId, siteAId, custAId, custAId,
    )
    const emailsBefore = sentEmails.length
    const outcomes = await Promise.all([
      admin.req('POST', `/api/admin/reports/${raceReportId}/approve`, { expected_status: 'pending' }),
      admin.req('POST', `/api/admin/reports/${raceReportId}/reject`, {
        reason: 'Concurrent review decision',
        expected_status: 'pending',
      }),
    ])
    assert.deepEqual(outcomes.map((response) => response.status).sort(), [200, 409])

    const report = await one('SELECT approval_status, approval_notified_at FROM audit_reports WHERE id = ?', raceReportId)
    const winner = outcomes.find((response) => response.status === 200)
    if (winner.json.report.approval_status === 'approved') {
      assert.equal(report.approval_status, 'approved')
      assert.ok(report.approval_notified_at)
      assert.equal(sentEmails.length, emailsBefore + 1)
    } else {
      assert.equal(report.approval_status, 'rejected')
      assert.equal(report.approval_notified_at, null)
      assert.equal(sentEmails.length, emailsBefore)
      assert.equal(
        Number((await one(
          `SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'report' AND link = ?`,
          custAId, `/dashboard/reports/${raceReportId}`,
        )).n),
        0,
      )
    }
  })
} finally {
  globalThis.fetch = realFetch
  server.closeAllConnections?.()
  await new Promise((resolve) => server.close(resolve))
  await closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

console.log(`\nReport approval tests: ${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
