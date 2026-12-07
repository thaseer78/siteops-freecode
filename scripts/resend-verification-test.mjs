#!/usr/bin/env node
/**
 * Automated mocked-Resend tests for verification email & resend-verification flow.
 * Never sends real emails or exposes real credentials.
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-resend-test-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATA_DIR = tmpDir
process.env.NODE_ENV = 'production'
process.env.REQUIRE_EMAIL_VERIFICATION = 'true'
process.env.ADMIN_EMAIL = 'admin-resend-test@example.com'
process.env.ADMIN_PASSWORD = 'AdminResendTest123!'
process.env.RESEND_API_KEY = 're_test_mock_key_never_logged'
process.env.RESEND_FROM_EMAIL = 'Inspectra Technologies <onboarding@resend.dev>'

let mockResendImpl = async () => new Response(JSON.stringify({ id: 're_mock_default' }), {
  status: 200,
  headers: { 'content-type': 'application/json' },
})

const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  if (String(url) === 'https://api.resend.com/emails') {
    return mockResendImpl(url, init)
  }
  return realFetch(url, init)
}

const { initDb, closeDb, one, all, run } = await import('../server/db.mjs')
const { app } = await import('../server/index.mjs')

const server = app.listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const port = server.address().port
const BASE = `http://127.0.0.1:${port}`

async function post(route, body, ip = '10.0.0.1') {
  const res = await realFetch(`${BASE}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  return { status: res.status, json }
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

  await test('rejects invalid or missing email on resend-verification', async () => {
    const r1 = await post('/api/auth/resend-verification', {}, '10.0.0.10')
    assert.equal(r1.status, 400)
    const r2 = await post('/api/auth/resend-verification', { email: 'not-an-email' }, '10.0.0.10')
    assert.equal(r2.status, 400)
  })

  const userEmail = 'resend-user@example.com'
  let capturedHtml = ''

  await test('register + valid resend returns accepted only when Resend returns 200 and invalidates old token', async () => {
    mockResendImpl = async (_url, init) => {
      const payload = JSON.parse(init.body)
      capturedHtml = payload.html
      return new Response(JSON.stringify({ id: 're_mock_msg_1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    const reg = await post('/api/auth/register', {
      full_name: 'Resend Tester',
      email: userEmail,
      password: 'GoodPassword123!',
    }, '10.0.0.11')
    assert.equal(reg.status, 201)
    assert.equal(reg.json.email_delivery, 'accepted')
    const firstMatch = capturedHtml.match(/token=([A-Za-z0-9_-]+)/)
    assert.ok(firstMatch)
    const firstToken = firstMatch[1]

    mockResendImpl = async (_url, init) => {
      const payload = JSON.parse(init.body)
      capturedHtml = payload.html
      return new Response(JSON.stringify({ id: 're_mock_msg_2' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }

    const resend = await post('/api/auth/resend-verification', { email: userEmail }, '10.0.0.12')
    assert.equal(resend.status, 200)
    assert.equal(resend.json.email_delivery, 'accepted')
    assert.match(resend.json.message, /Verification email sent/i)
    assert.doesNotMatch(resend.json.message, /delivered to your inbox/i)

    const secondMatch = capturedHtml.match(/token=([A-Za-z0-9_-]+)/)
    assert.ok(secondMatch)
    const secondToken = secondMatch[1]
    assert.notEqual(firstToken, secondToken)

    const logRow = await one(
      `SELECT status, provider_message_id FROM email_delivery_logs WHERE provider_message_id = 're_mock_msg_2'`,
    )
    assert.equal(logRow.status, 'sent')

    // Old token must be invalidated; new token must work once
    const oldUse = await post('/api/auth/verify-email', { token: firstToken }, '10.0.0.12')
    assert.equal(oldUse.status, 400)

    // Test expired token rejection before verifying with valid token
    const secondHash = crypto.createHash('sha256').update(secondToken).digest('hex')
    await run(`UPDATE auth_tokens SET expires_at = datetime('now', '-1 hour') WHERE token_hash = ?`, secondHash)
    const expiredUse = await post('/api/auth/verify-email', { token: secondToken }, '10.0.0.12')
    assert.equal(expiredUse.status, 400)

    // Restore expiry and verify cleanly
    await run(`UPDATE auth_tokens SET expires_at = datetime('now', '+24 hours') WHERE token_hash = ?`, secondHash)
    const goodUse = await post('/api/auth/verify-email', { token: secondToken }, '10.0.0.12')
    assert.equal(goodUse.status, 200)
  })

  // Create a second unverified user for error-handling & rate-limit tests
  const errEmail = 'resend-errors@example.com'
  await post('/api/auth/register', {
    full_name: 'Error Tester',
    email: errEmail,
    password: 'GoodPassword123!',
  }, '10.0.0.20')

  await test('Resend 401 auth failure returns 502 without leaking API key', async () => {
    mockResendImpl = async () => new Response(JSON.stringify({ message: 'API key is invalid' }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })
    const r = await post('/api/auth/resend-verification', { email: errEmail }, '10.0.0.21')
    assert.equal(r.status, 502)
    assert.equal(r.json.code, 'email_send_failed')
    assert.doesNotMatch(JSON.stringify(r.json), /re_test_mock_key/)
  })

  await test('Resend 403 sandbox/domain restriction returns 502 with actionable sandbox message', async () => {
    mockResendImpl = async () => new Response(JSON.stringify({ message: 'You can only send testing emails to your own email address' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    })
    const r = await post('/api/auth/resend-verification', { email: errEmail }, '10.0.0.22')
    assert.equal(r.status, 502)
    assert.equal(r.json.sandbox, true)
    assert.match(r.json.error, /sandbox mode|custom domain/i)
  })

  await test('Resend network failure returns 503 and logs failed delivery', async () => {
    mockResendImpl = async () => { throw new TypeError('fetch failed: ECONNREFUSED') }
    const r = await post('/api/auth/resend-verification', { email: errEmail }, '10.0.0.23')
    assert.equal(r.status, 503)
    assert.equal(r.json.code, 'email_send_failed')
    const failedLogs = await all(`SELECT status, error_message FROM email_delivery_logs WHERE recipient_email = ? AND status = 'failed'`, errEmail)
    assert.ok(failedLogs.length >= 3)
  })

  await test('rate-limit enforces per-email cooldown on repeated resend requests', async () => {
    // errEmail already received 3 resend requests above; 4th within 60s must be 429
    const r = await post('/api/auth/resend-verification', { email: errEmail }, '10.0.0.24')
    assert.equal(r.status, 429)
  })
} finally {
  globalThis.fetch = realFetch
  server.closeAllConnections?.()
  await new Promise((resolve) => server.close(resolve))
  await closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

console.log(`\nResend verification tests: ${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
