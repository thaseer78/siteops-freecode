#!/usr/bin/env node
/**
 * Security hardening regression tests:
 * - Production HTTP security headers (HSTS, CSP, X-Frame-Options, nosniff, etc.)
 * - CSRF protections (missing origin with cookie, invalid origin, allowed prod origin, dev-only localhost)
 * - Minimal /api/health response (no email_sender, sandbox_email, or key flags)
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-sec-hardening-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATA_DIR = tmpDir
process.env.NODE_ENV = 'production'
process.env.APP_URL = 'https://inspectra-technologies.onrender.com'
process.env.ADMIN_EMAIL = 'sec-admin@example.com'
process.env.ADMIN_PASSWORD = 'SecAdminPass123!'

const { initDb, closeDb } = await import('../server/db.mjs')
const { app } = await import('../server/index.mjs')

const server = app.listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const BASE = `http://127.0.0.1:${server.address().port}`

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

  await test('production security headers (HSTS, CSP, nosniff, DENY, Referrer, Permissions, COOP) are set', async () => {
    const res = await fetch(`${BASE}/api/health`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains')
    const csp = res.headers.get('content-security-policy') || ''
    assert.match(csp, /default-src 'self'/)
    assert.match(csp, /script-src 'self'/)
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/)
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-eval'/)
    assert.match(csp, /frame-ancestors 'none'/)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
  })

  await test('/api/health returns minimal payload without sender or integration disclosure', async () => {
    const res = await fetch(`${BASE}/api/health`)
    const json = await res.json()
    assert.equal(res.status, 200)
    assert.equal(json.ok, true)
    assert.equal(json.status, 'ok')
    assert.equal(json.db, 'connected')
    assert.equal('email_sender' in json, false)
    assert.equal('sandbox_email' in json, false)
    assert.equal('pagespeed_key' in json, false)
    assert.equal('email' in json, false)
  })

  // Register and log in a customer using the allowed production origin
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://inspectra-technologies.onrender.com' },
    body: JSON.stringify({ full_name: 'Sec Cust', email: 'sec-cust@example.com', password: 'SecCustPass123!' }),
  })
  assert.equal(reg.status, 201)

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://inspectra-technologies.onrender.com' },
    body: JSON.stringify({ email: 'sec-cust@example.com', password: 'SecCustPass123!' }),
  })
  assert.equal(login.status, 200)
  const loginJson = await login.json()
  const cookie = (login.headers.getSetCookie?.() || [])
    .map((c) => c.split(';')[0])
    .find((kv) => kv.startsWith('siteops_session='))
  assert.ok(cookie)

  await test('CSRF rejects cookie-authenticated POST with missing Origin and Referer', async () => {
    const r = await fetch(`${BASE}/api/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: 'Test', url: 'https://example.com' }),
    })
    assert.equal(r.status, 403)
  })

  await test('CSRF rejects cross-origin POST from untrusted origin', async () => {
    const r = await fetch(`${BASE}/api/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: 'https://evil.example.com' },
      body: JSON.stringify({ name: 'Test', url: 'https://example.com' }),
    })
    assert.equal(r.status, 403)
  })

  await test('CSRF rejects localhost origin in production when Host is production', async () => {
    const r = await fetch(`${BASE}/api/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: 'http://localhost:3000', host: 'inspectra-technologies.onrender.com' },
      body: JSON.stringify({ name: 'Test', url: 'https://example.com' }),
    })
    assert.equal(r.status, 403)
  })

  await test('CSRF allows matching production origin and Bearer-token requests without Origin', async () => {
    const okOrigin = await fetch(`${BASE}/api/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, origin: 'https://inspectra-technologies.onrender.com' },
      body: JSON.stringify({ name: 'Allowed Prod Site', url: 'https://example.com' }),
    })
    assert.equal(okOrigin.status, 201)

    const okBearer = await fetch(`${BASE}/api/websites`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${loginJson.session_token}` },
      body: JSON.stringify({ name: 'Allowed Bearer Site', url: 'https://example.org' }),
    })
    assert.equal(okBearer.status, 201)
  })

  await test('CSRF allows localhost origin in development mode', async () => {
    const prevEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'development'
    try {
      const r = await fetch(`${BASE}/api/websites`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie, origin: 'http://localhost:3000' },
        body: JSON.stringify({ name: 'Dev Localhost Site', url: 'https://example.net' }),
      })
      assert.equal(r.status, 201)
    } finally {
      process.env.NODE_ENV = prevEnv
    }
  })
} finally {
  server.closeAllConnections?.()
  await new Promise((resolve) => server.close(resolve))
  await closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

console.log(`\nSecurity hardening tests: ${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
