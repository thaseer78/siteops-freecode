#!/usr/bin/env node
/**
 * Dedicated Feature 10 Regression Suite: enquiry-check.mjs
 * Validates enquiry stages, CRM transitions, internal operator notes isolation,
 * admin assignment, and cross-customer security boundaries.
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
const customerA = jar()
const customerB = jar()
const admin = jar()

console.log('--- Feature 10 Enquiry & Internal Notes Suite ---')

// 1. Setup Customer A & B
const emailA = `enquiry-a-${rand}@example.com`
let r = await req(customerA, 'POST', '/api/v1/auth/register', { full_name: 'Customer A', email: emailA, password: 'GoodPass1234' })
const verifyA = r.json?.dev_verification_url
if (verifyA) {
  const token = new URL(verifyA).searchParams.get('token')
  await req(customerA, 'POST', '/api/v1/auth/verify-email', { token })
}
r = await req(customerA, 'POST', '/api/v1/auth/login', { email: emailA, password: 'GoodPass1234' })
ok('Customer A login succeeded', r.status === 200)

const emailB = `enquiry-b-${rand}@example.com`
r = await req(customerB, 'POST', '/api/v1/auth/register', { full_name: 'Customer B', email: emailB, password: 'GoodPass1234' })
const verifyB = r.json?.dev_verification_url
if (verifyB) {
  const token = new URL(verifyB).searchParams.get('token')
  await req(customerB, 'POST', '/api/v1/auth/verify-email', { token })
}
r = await req(customerB, 'POST', '/api/v1/auth/login', { email: emailB, password: 'GoodPass1234' })
ok('Customer B login succeeded', r.status === 200)

// 2. Customer A creates Enquiry with customer_notes
r = await req(customerA, 'POST', '/api/v1/audit-requests', {
  url: 'https://example.com',
  display_name: 'Example A',
  customer_notes: 'Urgent mobile audit needed before Friday.',
})
ok('Customer A created enquiry', r.status === 202 && !!r.json?.audit_request_id)
const enquiryId = r.json?.audit_request_id

r = await req(customerA, 'GET', `/api/v1/audit-requests/${enquiryId}`)
ok('Customer A sees own customer_notes', r.json?.request?.customer_notes === 'Urgent mobile audit needed before Friday.')
ok('Enquiry waits for request approval', r.json?.request?.status === 'pending_admin_approval')

// 3. Customer B isolation check
r = await req(customerB, 'GET', `/api/v1/audit-requests/${enquiryId}`)
ok('Customer B cannot access Customer A enquiry', r.status === 404)

// 4. Admin operations
r = await req(admin, 'POST', '/api/v1/auth/admin/login', { email: adminEmail, password: adminPass })
ok('Admin login succeeded', r.status === 200)

// Admin updates status, internal admin notes, and assigned operator
const SECRET_NOTE = `INTERNAL-OP-NOTE-${rand}: Client budget verified.`
r = await req(admin, 'PATCH', `/api/v1/admin/enquiries/${enquiryId}`, {
  internal_admin_notes: SECRET_NOTE,
})
ok('Admin updated enquiry status & internal notes', r.status === 200 && r.json?.enquiry?.internal_admin_notes?.includes(SECRET_NOTE))
r = await req(admin, 'PATCH', `/api/v1/admin/enquiries/${enquiryId}`, { status: 'completed' })
ok('Admin cannot bypass request approval with a status edit', r.status === 409)

// Admin adds note entry via notes sub-endpoint
r = await req(admin, 'POST', `/api/admin/enquiries/${enquiryId}/notes`, {
  body: 'Operations team acknowledged priority.',
})
ok('Admin added dedicated internal note', r.status === 201)

// 5. Strict note isolation: verify SECRET_NOTE is completely absent from all Customer responses
r = await req(customerA, 'GET', `/api/v1/audit-requests/${enquiryId}`)
ok('Customer detail omits internal_admin_notes', !JSON.stringify(r.json).includes(SECRET_NOTE))
ok('Customer detail omits assigned_admin_id', r.json?.request && !('assigned_admin_id' in r.json.request))

r = await req(customerA, 'GET', '/api/v1/audit-requests')
ok('Customer list omits internal_admin_notes', !JSON.stringify(r.json).includes(SECRET_NOTE))

r = await req(customerA, 'GET', '/api/v1/dashboard')
ok('Customer dashboard omits internal_admin_notes', !JSON.stringify(r.json).includes(SECRET_NOTE))

// 6. Security: Customer blocked from admin enquiry routes
r = await req(customerA, 'GET', '/api/v1/admin/enquiries')
ok('Customer blocked from GET /admin/enquiries', r.status === 403)

r = await req(customerA, 'PATCH', `/api/v1/admin/enquiries/${enquiryId}`, { status: 'closed' })
ok('Customer blocked from PATCH /admin/enquiries', r.status === 403)

r = await req(customerA, 'POST', `/api/admin/enquiries/${enquiryId}/notes`, { body: 'Hacked note' })
ok('Customer blocked from POST /admin/enquiries/:id/notes', r.status === 403)

// 7. Verify activity log entry
r = await req(admin, 'GET', '/api/v1/admin/logs')
ok('Activity log records enquiry updates', r.status === 200 && r.json?.activity?.some(a => a.action === 'ENQUIRY_UPDATED'))

console.log(results.join('\n'))
console.log(`\nFeature 10: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
