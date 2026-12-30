#!/usr/bin/env node
/**
 * Tests for temporary no-email customer activation flow and strict admin preservation.
 * Uses an isolated temporary SQLite DB and mocked Resend fetch.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-no-email-act-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATA_DIR = tmpDir
process.env.NODE_ENV = 'production'
process.env.ADMIN_EMAIL = 'admin-no-email@example.com'
process.env.ADMIN_PASSWORD = 'AdminNoEmailPass123!'
process.env.RESEND_API_KEY = 're_test_no_email_mock'
delete process.env.REQUIRE_EMAIL_VERIFICATION

let resendCalls = 0
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  if (String(url) === 'https://api.resend.com/emails') {
    resendCalls++
    return new Response(JSON.stringify({ id: `re_unexpected_${resendCalls}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return realFetch(url, init)
}

const { initDb, closeDb, one, run, id } = await import('../server/db.mjs')
const { hashPassword } = await import('../server/auth.mjs')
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
      const json = await res.json().catch(() => null)
      return { status: res.status, json, headers: res.headers }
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

  const cust = makeClient()
  const custEmail = 'immediate-cust@example.com'

  await test('registration activates customer immediately with email_verified = false and no Resend call', async () => {
    const r = await cust.req('POST', '/api/auth/register', {
      full_name: 'Immediate Customer',
      email: custEmail,
      password: 'CustomerPass123!',
      role: 'super_admin',
    })
    assert.equal(r.status, 201)
    assert.equal(r.json.email_verified, false)
    assert.equal(r.json.email_verification_required, false)
    assert.equal(r.json.user.role, 'customer')
    assert.equal(r.json.user.status, 'active')
    assert.equal(r.json.user.email_verified, false)
    assert.equal(resendCalls, 0)

    const dbUser = await one('SELECT status, email_verified_at, role FROM users WHERE email = ?', custEmail)
    assert.equal(dbUser.status, 'active')
    assert.equal(dbUser.email_verified_at, null)
    assert.equal(dbUser.role, 'customer')
  })

  await test('newly registered unverified customer can log in immediately and access dashboard', async () => {
    const login = await cust.req('POST', '/api/auth/login', {
      email: custEmail,
      password: 'CustomerPass123!',
    })
    assert.equal(login.status, 200)
    assert.equal(login.json.user.email_verified, false)
    assert.equal(login.json.email_verification_required, false)

    const me = await cust.req('GET', '/api/auth/me')
    assert.equal(me.status, 200)
    assert.equal(me.json.user.email_verified, false)
    assert.equal(me.json.email_verification_required, false)

    const dash = await cust.req('GET', '/api/dashboard')
    assert.equal(dash.status, 200)
    assert.equal((await cust.req('GET', '/api/admin/overview')).status, 403)
  })

  await test('existing unverified active customer can log in, while suspended customer is blocked', async () => {
    await run(
      `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
       VALUES (?, 'legacy-unverified@example.com', ?, 'Legacy Customer', 'customer', 'active', NULL)`,
      id(), hashPassword('CustomerPass123!'),
    )
    await run(
      `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
       VALUES (?, 'suspended-cust@example.com', ?, 'Suspended Customer', 'customer', 'suspended', NULL)`,
      id(), hashPassword('CustomerPass123!'),
    )

    const legacy = makeClient()
    const okLogin = await legacy.req('POST', '/api/auth/login', { email: 'legacy-unverified@example.com', password: 'CustomerPass123!' })
    assert.equal(okLogin.status, 200)
    assert.equal(okLogin.json.user.email_verified, false)

    const suspended = makeClient()
    const blocked = await suspended.req('POST', '/api/auth/login', { email: 'suspended-cust@example.com', password: 'CustomerPass123!' })
    assert.equal(blocked.status, 403)
  })

  await test('admin authentication remains strict (unverified admin blocked, verified admin allowed)', async () => {
    await run(
      `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
       VALUES (?, 'unverified-admin@example.com', ?, 'Unverified Admin', 'admin', 'active', NULL)`,
      id(), hashPassword('AdminPass1234!'),
    )
    const badAdmin = makeClient()
    assert.equal((await badAdmin.req('POST', '/api/auth/admin/login', { email: 'unverified-admin@example.com', password: 'AdminPass1234!' })).status, 403)
    assert.equal((await badAdmin.req('POST', '/api/auth/login', { email: 'unverified-admin@example.com', password: 'AdminPass1234!' })).status, 403)

    const goodAdmin = makeClient()
    const ok = await goodAdmin.req('POST', '/api/auth/admin/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })
    assert.equal(ok.status, 200)
    assert.equal(ok.json.user.role, 'super_admin')
  })

  await test('password reset still requires a valid reset token', async () => {
    const r = await makeClient().req('POST', '/api/auth/reset-password', { token: 'invalid-token', password: 'NewPassword123!' })
    assert.equal(r.status, 400)
  })

  await test('setting REQUIRE_EMAIL_VERIFICATION=true restores strict customer email verification gating', async () => {
    process.env.REQUIRE_EMAIL_VERIFICATION = 'true'
    try {
      const strictLogin = await makeClient().req('POST', '/api/auth/login', { email: custEmail, password: 'CustomerPass123!' })
      assert.equal(strictLogin.status, 403)
      assert.equal(strictLogin.json.code, 'email_unverified')

      const strictDash = await cust.req('GET', '/api/dashboard')
      assert.equal(strictDash.status, 403)
      assert.equal(strictDash.json.code, 'email_unverified')
    } finally {
      delete process.env.REQUIRE_EMAIL_VERIFICATION
    }
  })
} finally {
  globalThis.fetch = realFetch
  server.closeAllConnections?.()
  await new Promise((resolve) => server.close(resolve))
  await closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

console.log(`\nNo-email activation tests: ${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
