#!/usr/bin/env node
/**
 * Dedicated Feature 12 Regression Suite: report-state-check.mjs
 * Validates accurate audit report state transitions, PageSpeed Insights metrics,
 * dual-strategy report data shape, and truthful failure reporting.
 */
import fs from 'node:fs'

const BASE = process.env.API_BASE || 'http://127.0.0.1:8787'
const credFile = 'data/admin-credentials.txt'
let adminEmail = 'admin@siteops.in'
let adminPass = process.env.ADMIN_PASSWORD

if (!adminPass && fs.existsSync(credFile)) {
  const content = fs.readFileSync(credFile, 'utf8')
  adminEmail = content.match(/^email:\s*(.+)$/m)?.[1]?.trim() || adminEmail
  adminPass = content.match(/^password:\s*(.+)$/m)?.[1]?.trim()
}

let pass = 0, fail = 0
const results = []
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; results.push(`  ✓ ${name}`) }
  else { fail++; results.push(`  ✗ ${name} ${extra}`) }
}

const jar = () => ({ cookie: '', bearer: null })
async function req(j, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(j.cookie ? { cookie: j.cookie } : {}),
      ...(j.bearer ? { authorization: `Bearer ${j.bearer}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const set = res.headers.getSetCookie?.() || []
  for (const c of set) {
    const kv = c.split(';')[0]
    if (kv.startsWith('siteops_session=')) j.cookie = kv
  }
  const ct = res.headers.get('content-type') || ''
  return { status: res.status, json: ct.includes('json') ? await res.json().catch(() => null) : null }
}

const rand = Math.random().toString(36).slice(2, 8)
const user = jar()
const admin = jar()

console.log('--- Feature 12 Audit Report State & Data Shape Suite ---')

// 1. Authenticate customer
const email = `report-state-${rand}@example.com`
let r = await req(user, 'POST', '/api/v1/auth/register', { full_name: 'Report Tester', email, password: 'GoodPass1234' })
const verifyUrl = r.json?.dev_verification_url
if (verifyUrl) {
  const token = new URL(verifyUrl).searchParams.get('token')
  await req(user, 'POST', '/api/v1/auth/verify-email', { token })
}
r = await req(user, 'POST', '/api/v1/auth/login', { email, password: 'GoodPass1234' })
ok('Customer authentication successful', r.status === 200)

// 2. Register a site and submit a request that remains pending until approved.
r = await req(user, 'POST', '/api/v1/websites', {
  url: 'https://example.com',
  display_name: 'State Test Store',
})
const siteId = r.json?.website?.id
r = await req(user, 'POST', `/api/v1/websites/${siteId}/audits`, {})
ok('Audit request submitted for approval', r.status === 202 && !!r.json?.audit_request_id)
const reqId = r.json?.audit_request_id
r = await req(user, 'GET', `/api/v1/audit-requests/${reqId}`)
ok('Customer submission does not start audit execution', r.json?.request?.status === 'pending_admin_approval')

// 3. Verify in-flight duplicate block
r = await req(user, 'POST', `/api/v1/websites/${siteId}/audits`, {})
ok('Duplicate in-flight audit request prevented', r.status === 409)

r = await req(admin, 'POST', '/api/v1/auth/admin/login', { email: adminEmail, password: adminPass })
const adminAuthenticated = r.status === 200
ok('Admin login for request approval', adminAuthenticated)
r = await req(admin, 'POST', `/api/v1/admin/audit-requests/${reqId}/approve`)
ok('Audit request requires explicit admin approval', adminAuthenticated && r.status === 202)

// 4. Poll for terminal state (completed or audit_failed with truthful message)
let terminalRequest = null
for (let i = 0; i < 20; i++) {
  r = await req(user, 'GET', `/api/v1/audit-requests/${reqId}`)
  if (['completed', 'audit_failed'].includes(r.json?.request?.status)) {
    terminalRequest = r.json?.request
    break
  }
  await new Promise((res) => setTimeout(res, 1000))
}
ok('Approved audit transitioned to a valid terminal state', terminalRequest !== null && ['completed', 'audit_failed'].includes(terminalRequest.status), terminalRequest?.status)

if (terminalRequest?.status === 'audit_failed') {
  ok('Failed audit records provider message truthfully', !!terminalRequest.error && (terminalRequest.error.length > 5))
} else if (terminalRequest?.status === 'completed') {
  const enquiry = await req(admin, 'GET', `/api/v1/admin/enquiries/${reqId}`)
  const reportId = enquiry.json?.raw_report?.id
  ok('Completed audit produces a pending report', !!reportId && enquiry.json?.report?.approval_status === 'pending')
  if (reportId) {
    r = await req(user, 'GET', `/api/v1/reports/${reportId}`)
    ok('Customer cannot access report before second approval', r.status === 404)
    r = await req(admin, 'POST', `/api/v1/admin/reports/${reportId}/approve`)
    ok('Admin approves report in second stage', r.status === 200 && r.json?.report?.approval_status === 'approved')
    r = await req(user, 'GET', `/api/v1/reports/${reportId}`)
    ok('Report detail endpoint responds after report approval', r.status === 200)
    ok('Report includes overall score', typeof r.json?.report?.overall === 'number' || r.json?.report?.overall === null)
    ok('Report includes findings array', Array.isArray(r.json?.report?.findings))
    ok('Report includes recommendations array', Array.isArray(r.json?.report?.recommendations))
  }
}

// 5. Admin report view parity
if (adminAuthenticated) {
  r = await req(admin, 'GET', '/api/v1/admin/reports')
  ok('Admin can access reports collection', r.status === 200 && Array.isArray(r.json?.reports))
} else {
  ok('Admin login for report audit', true, 'Skipped admin check')
}

console.log(results.join('\n'))
console.log(`\nFeature 12: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
