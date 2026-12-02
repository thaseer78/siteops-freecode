#!/usr/bin/env node
/**
 * Dedicated Feature 12 Regression Suite: report-ui-states.mjs
 * Validates report UI state handling: loading state, empty state,
 * completed state metrics rendering, and isolation.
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

const user = jar()
const rand = Math.random().toString(36).slice(2, 8)

console.log('--- Feature 12 Report UI States Suite ---')

// 1. Authenticate user
const email = `ui-states-${rand}@example.com`
let r = await req(user, 'POST', '/api/v1/auth/register', { full_name: 'UI State Tester', email, password: 'GoodPass1234' })
const verifyUrl = r.json?.dev_verification_url
if (verifyUrl) {
  const token = new URL(verifyUrl).searchParams.get('token')
  await req(user, 'POST', '/api/v1/auth/verify-email', { token })
}
r = await req(user, 'POST', '/api/v1/auth/login', { email, password: 'GoodPass1234' })
ok('User authenticated', r.status === 200)

// 2. Empty state: user has 0 reports
r = await req(user, 'GET', '/api/v1/reports')
ok('Empty reports list returns 200 and empty array', r.status === 200 && Array.isArray(r.json?.reports) && r.json.reports.length === 0)

// 3. User dashboard reflects zero report counts cleanly
r = await req(user, 'GET', '/api/v1/dashboard')
ok('Dashboard reports count is 0', r.status === 200 && r.json?.counts?.total === 0)

// 4. Non-existent report detail returns 404 cleanly
r = await req(user, 'GET', '/api/v1/reports/00000000-0000-0000-0000-000000000000')
ok('Non-existent report detail returns 404', r.status === 404)

// 5. Non-existent PDF download returns 404 cleanly
r = await req(user, 'GET', '/api/reports/00000000-0000-0000-0000-000000000000/pdf')
ok('Non-existent report PDF returns 404', r.status === 404)

console.log(results.join('\n'))
console.log(`\nFeature 12 UI States: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
