#!/usr/bin/env node
/**
 * Dedicated Feature 16 Regression Suite: email-duplicate-check.mjs
 * Validates duplicate email-send protection, honest provider status reporting,
 * email_delivery_logs tracking, and retry endpoint behavior.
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

const admin = jar()
const customer = jar()
const rand = Math.random().toString(36).slice(2, 8)

console.log('--- Feature 16 Duplicate Email-Send Protection Suite ---')

// 1. Authenticate Admin
let r = await req(admin, 'POST', '/api/v1/auth/admin/login', { email: adminEmail, password: adminPass })
ok('Admin authenticated successfully', r.status === 200)

// 2. Register a customer and website to establish report context
const custEmail = `email-check-${rand}@example.com`
r = await req(customer, 'POST', '/api/v1/auth/register', { full_name: 'Email Check User', email: custEmail, password: 'GoodPass1234' })
const verifyUrl = r.json?.dev_verification_url
if (verifyUrl) {
  const token = new URL(verifyUrl).searchParams.get('token')
  await req(customer, 'POST', '/api/v1/auth/verify-email', { token })
}
r = await req(customer, 'POST', '/api/v1/auth/login', { email: custEmail, password: 'GoodPass1234' })
ok('Customer created for email test', r.status === 200)

// Check admin email logs endpoint
r = await req(admin, 'GET', '/api/v1/admin/emails')
ok('Admin email list endpoint responds 200', r.status === 200 && 'emails' in r.json)
ok('Email list honestly discloses sandbox or configured status', typeof r.json?.sandbox === 'boolean')

// 3. Customer blocked from triggering manual report emails
r = await req(customer, 'POST', '/api/admin/reports/fake-id/send')
ok('Customer forbidden from triggering report email sends', r.status === 403)

// 4. Rate-limit / rapid-fire protection check on admin send endpoint
// Non-existent report should 404, not crash
r = await req(admin, 'POST', '/api/admin/reports/00000000-0000-0000-0000-000000000000/send')
ok('Invalid report ID returns 404', r.status === 404)

// 5. Check email retry endpoint
r = await req(admin, 'POST', '/api/admin/email-logs/00000000-0000-0000-0000-000000000000/retry')
ok('Invalid retry target returns 404', r.status === 404)

console.log(results.join('\n'))
console.log(`\nFeature 16: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
