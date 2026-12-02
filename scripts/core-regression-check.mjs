#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import cookieParser from 'cookie-parser'

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'siteops-core-check-'))
const savedEnv = {
  DATA_DIR: process.env.DATA_DIR,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
}
const originalFetch = globalThis.fetch
process.env.DATA_DIR = tempDir
process.env.RESEND_API_KEY = 'test-key'
process.env.RESEND_FROM_EMAIL = 'SiteOps <reports@example.com>'

let providerCalls = 0
let failNextProviderCall = false
globalThis.fetch = async (url, options) => {
  if (String(url) !== 'https://api.resend.com/emails') return originalFetch(url, options)
  providerCalls++
  await new Promise((resolve) => setTimeout(resolve, 40))
  if (failNextProviderCall) {
    failNextProviderCall = false
    return new Response(JSON.stringify({ message: 'Provider unavailable for this test.' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    })
  }
  return new Response(JSON.stringify({ id: `test-message-${providerCalls}` }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

let server
let db
let pass = 0
const check = (name, condition, detail = '') => {
  assert.ok(condition, detail ? `${name}: ${detail}` : name)
  pass++
}

try {
  const [{ db: database, id, run, one }, { createSession }, { router: adminRouter }, { router: customerRouter }, { persistReport }] =
    await Promise.all([
      import('../server/db.mjs'),
      import('../server/auth.mjs'),
      import('../server/routes/admin.mjs'),
      import('../server/routes/customer.mjs'),
      import('../server/audit.mjs'),
    ])
  db = database

  const customerId = id()
  const supportId = id()
  const adminId = id()
  for (const [userId, role] of [[customerId, 'customer'], [supportId, 'support'], [adminId, 'admin']]) {
    run(
      `INSERT INTO users (id, email, password_hash, full_name, role, email_verified_at)
       VALUES (?, ?, 'test-hash', ?, ?, datetime('now'))`,
      userId, `${role}-${userId}@example.com`, `${role} user`, role,
    )
  }

  const cookieFor = (userId) => {
    const token = createSession(
      { cookie() {} },
      { id: userId },
      { ip: '127.0.0.1', get: () => 'core-regression-check' },
    )
    return `siteops_session=${token}`
  }
  const customerCookie = cookieFor(customerId)
  const supportCookie = cookieFor(supportId)
  const adminCookie = cookieFor(adminId)

  const websiteId = id()
  run(
    `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain)
     VALUES (?,?,?,?,?,?,?)`,
    websiteId, customerId, customerId, 'Regression site', 'Regression site', 'https://example.com', 'example.com',
  )

  const makeReport = (label) => {
    const requestId = id()
    run(
      `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status, strategy)
       VALUES (?,?,?,?,'in_progress','both')`,
      requestId, websiteId, customerId, customerId,
    )
    const report = persistReport(
      { id: requestId, website_id: websiteId, user_id: customerId, customer_id: customerId, url: 'https://example.com' },
      { id: adminId, role: 'admin' },
      {
        mobile: {
          overall: 80, scores: { performance: 80, accessibility: 80, best_practices: 80, seo: 80 },
          metrics: {}, findings: [], lighthouseVersion: 'test-mobile',
        },
        desktop: {
          overall: 60, scores: { performance: 60, accessibility: 60, best_practices: 60, seo: 60 },
          metrics: {}, findings: [], lighthouseVersion: 'test-desktop',
        },
        core_metrics: {}, findings: [], recommendations: [], finalUrl: 'https://example.com',
        partial_error: null,
      },
    )
    check(`${label}: combined overall is the device average`, report.overall === 70)
    check(`${label}: mobile and desktop scores remain separate`,
      JSON.parse(report.mobile_scores).performance === 80 && JSON.parse(report.desktop_scores).performance === 60)
    return { requestId, reportId: report.id }
  }

  const first = makeReport('measurement report')
  const retryReport = makeReport('retry report')

  const app = express()
  app.use(express.json())
  app.use(cookieParser())
  app.use('/api/v1/admin', adminRouter)
  app.use('/api/v1', customerRouter)
  server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const base = `http://127.0.0.1:${server.address().port}`

  const request = async (cookie, method, endpoint, body) => {
    const response = await fetch(`${base}${endpoint}`, {
      method,
      headers: {
        cookie,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const type = response.headers.get('content-type') || ''
    return {
      response,
      body: type.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer()),
    }
  }

  for (const endpoint of ['/enquiries', '/customers', '/reports', '/emails', '/logs']) {
    const { response } = await request(supportCookie, 'GET', `/api/v1/admin${endpoint}`)
    check(`support can read ${endpoint}`, response.status === 200, `HTTP ${response.status}`)
  }
  let result = await request(supportCookie, 'GET', '/api/v1/admin/staff')
  check('support cannot access staff accounts', result.response.status === 403)
  result = await request(supportCookie, 'POST', `/api/v1/admin/enquiries/${first.requestId}/notes`, { body: 'Support review note.' })
  check('support can add internal notes', result.response.status === 201)
  result = await request(supportCookie, 'PATCH', `/api/v1/admin/enquiries/${first.requestId}`, { enquiry_status: 'qualified' })
  check('support cannot change enquiry management fields', result.response.status === 403)
  result = await request(supportCookie, 'POST', `/api/v1/admin/reports/${first.reportId}/send`)
  check('support cannot send report emails', result.response.status === 403)

  result = await request(adminCookie, 'GET', '/api/v1/admin/staff')
  check('administrators can read staff for assignments', result.response.status === 200)
  result = await request(adminCookie, 'PATCH', `/api/v1/admin/enquiries/${first.requestId}`, { enquiry_status: 'qualified' })
  check('administrator can move an enquiry to a CRM stage', result.response.status === 200 && result.body.enquiry.enquiry_status === 'qualified')
  result = await request(adminCookie, 'PATCH', `/api/v1/admin/enquiries/${first.requestId}`, { enquiry_status: 'not-a-stage' })
  check('invalid CRM stages are rejected', result.response.status === 400)
  result = await request(adminCookie, 'GET', '/api/v1/admin/enquiries?enquiry_status=qualified')
  check('CRM stage filter returns the matching enquiry', result.body.enquiries.some((row) => row.id === first.requestId))
  result = await request(customerCookie, 'GET', `/api/v1/audit-requests/${first.requestId}`)
  check('customer responses do not expose internal CRM stages or notes',
    result.response.status === 200 && !('enquiry_status' in result.body.request) && !JSON.stringify(result.body).includes('Support review note.'))
  result = await request(customerCookie, 'GET', '/api/v1/admin/enquiries')
  check('customer role remains blocked from staff APIs', result.response.status === 403)

  const concurrent = await Promise.all([
    request(adminCookie, 'POST', `/api/v1/admin/reports/${first.reportId}/send`),
    request(adminCookie, 'POST', `/api/v1/admin/reports/${first.reportId}/send`),
  ])
  check('concurrent report-email requests yield one success and one conflict',
    concurrent.map((r) => r.response.status).sort().join(',') === '200,409')
  check('only one provider send occurs for the same report', providerCalls === 1)
  check('completed send claim prevents later duplicate delivery',
    one('SELECT status FROM email_send_claims WHERE report_id = ? AND kind = ?', first.reportId, 'report')?.status === 'completed')
  check('a completed report has only one sent delivery row',
    one(`SELECT COUNT(*) AS n FROM email_delivery_logs WHERE report_id = ? AND status = 'sent'`, first.reportId).n === 1)

  failNextProviderCall = true
  result = await request(adminCookie, 'POST', `/api/v1/admin/reports/${retryReport.reportId}/send`)
  check('provider failure remains an honest failed result', result.response.status === 502 && result.body.status === 'failed')
  const failedLog = one(`SELECT id FROM email_delivery_logs WHERE report_id = ? AND status = 'failed'`, retryReport.reportId)
  result = await request(adminCookie, 'POST', `/api/v1/admin/email-logs/${failedLog.id}/retry`)
  check('failed report sends can be retried successfully', result.response.status === 200 && result.body.ok === true)
  check('retry completes the same idempotency claim',
    one('SELECT status FROM email_send_claims WHERE report_id = ? AND kind = ?', retryReport.reportId, 'report')?.status === 'completed')

  result = await request(customerCookie, 'GET', `/api/v1/reports/${first.reportId}/pdf`)
  check('customer can download the accurate PDF report',
    result.response.status === 200 && result.body.subarray(0, 5).toString() === '%PDF-' && result.body.length > 2000,
    `HTTP ${result.response.status}, ${result.body.length} bytes`)

  console.log(`Core regression checks: ${pass} passed, 0 failed`)
} finally {
  if (server) await new Promise((resolve) => server.close(resolve))
  db?.close()
  globalThis.fetch = originalFetch
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  fs.rmSync(tempDir, { recursive: true, force: true })
}
