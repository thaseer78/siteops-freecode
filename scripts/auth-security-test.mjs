#!/usr/bin/env node
/**
 * Targeted security & concurrency tests for server/auth.mjs:
 * - Cookie and Bearer-token logout session invalidation
 * - Database-backed atomic rate limiting (limits, expiry cleanup, concurrency)
 * - Concurrent bootstrapAdmin() safety and existing-account preservation
 * - Atomic consumeToken(), password_hash omission, unknown kind rejection, revokeAllSessions()
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-auth-test-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATA_DIR = tmpDir
process.env.ADMIN_EMAIL = 'bootstrap-test@siteops.in'
process.env.ADMIN_PASSWORD = 'InitialAdminPassword123!'

const { initDb, closeDb, one, all, run, id } = await import('../server/db.mjs')
const {
  COOKIE,
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  revokeAllSessions,
  userFromRequest,
  issueToken,
  consumeToken,
  rateLimit,
  bootstrapAdmin,
} = await import('../server/auth.mjs')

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

function mockRes() {
  const cookies = {}
  const cleared = []
  return {
    cookies,
    cleared,
    cookie(name, val) { cookies[name] = val },
    clearCookie(name, opts) { cleared.push({ name, opts }) },
  }
}

function mockReq({ cookieToken, bearer, ip = '127.0.0.1', ua = 'auth-test' } = {}) {
  return {
    ip,
    cookies: cookieToken ? { [COOKIE]: cookieToken } : {},
    get(header) {
      const h = header.toLowerCase()
      if (h === 'authorization') return bearer ? `Bearer ${bearer}` : ''
      if (h === 'user-agent') return ua
      return ''
    },
  }
}

try {
  await initDb()

  // 1. Concurrent admin bootstrap & preservation
  await test('bootstrapAdmin handles concurrent startup without error and creates 1 super_admin', async () => {
    await Promise.all([bootstrapAdmin(), bootstrapAdmin(), bootstrapAdmin(), bootstrapAdmin()])
    const rows = await all('SELECT * FROM users WHERE email = ?', 'bootstrap-test@siteops.in')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].role, 'super_admin')
    assert.equal(verifyPassword('InitialAdminPassword123!', rows[0].password_hash), true)
  })

  await test('bootstrapAdmin preserves existing admin password and role on re-run', async () => {
    await run('UPDATE users SET role = ? WHERE email = ?', 'admin', 'bootstrap-test@siteops.in')
    process.env.ADMIN_PASSWORD = 'AttemptedOverwritePassword999!'
    await Promise.all([bootstrapAdmin(), bootstrapAdmin()])
    const row = await one('SELECT * FROM users WHERE email = ?', 'bootstrap-test@siteops.in')
    assert.equal(row.role, 'admin')
    assert.equal(verifyPassword('InitialAdminPassword123!', row.password_hash), true)
    assert.equal(verifyPassword('AttemptedOverwritePassword999!', row.password_hash), false)
  })

  // Create a verified active customer for session & token tests
  const userId = id()
  await run(
    `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
     VALUES (?, ?, ?, ?, 'customer', 'active', CURRENT_TIMESTAMP)`,
    userId, 'session-tester@example.com', hashPassword('CustomerPass123!'), 'Session Tester',
  )
  const user = await one('SELECT * FROM users WHERE id = ?', userId)

  // 2. Cookie & Bearer logout
  await test('destroySession invalidates cookie session and clears cookie', async () => {
    const res1 = mockRes()
    const token1 = await createSession(res1, user, mockReq())
    assert.equal(res1.cookies[COOKIE], token1)
    assert.ok(await userFromRequest(mockReq({ cookieToken: token1 })))

    const logoutRes = mockRes()
    await destroySession(mockReq({ cookieToken: token1 }), logoutRes)
    assert.equal(logoutRes.cleared.length, 1)
    assert.equal(logoutRes.cleared[0].name, COOKIE)
    assert.equal(await userFromRequest(mockReq({ cookieToken: token1 })), null)
  })

  await test('destroySession invalidates Authorization Bearer session', async () => {
    const res1 = mockRes()
    const bearerTok = await createSession(res1, user, mockReq())
    assert.ok(await userFromRequest(mockReq({ bearer: bearerTok })))

    const logoutRes = mockRes()
    await destroySession(mockReq({ bearer: bearerTok }), logoutRes)
    assert.equal(await userFromRequest(mockReq({ bearer: bearerTok })), null)
  })

  await test('revokeAllSessions removes all sessions for a user', async () => {
    const t1 = await createSession(mockRes(), user, mockReq())
    const t2 = await createSession(mockRes(), user, mockReq())
    assert.ok(await userFromRequest(mockReq({ cookieToken: t1 })))
    assert.ok(await userFromRequest(mockReq({ bearer: t2 })))

    await revokeAllSessions(userId)
    assert.equal(await userFromRequest(mockReq({ cookieToken: t1 })), null)
    assert.equal(await userFromRequest(mockReq({ bearer: t2 })), null)
  })

  // 3. Database-backed rate limiter: limits, concurrency, expiry & cleanup
  await test('rateLimit enforces limit and handles concurrent requests atomically', async () => {
    const key = `concurrent-test-${Date.now()}`
    const results = await Promise.all(
      Array.from({ length: 20 }, () => rateLimit(key, 5, 60_000)),
    )
    const allowed = results.filter((r) => r.ok).length
    const blocked = results.filter((r) => !r.ok).length
    assert.equal(allowed, 5)
    assert.equal(blocked, 15)
  })

  await test('rateLimit resets after window expiry and cleans up expired buckets', async () => {
    const key = `expiry-test-${Date.now()}`
    const r1 = await rateLimit(key, 2, 120)
    const r2 = await rateLimit(key, 2, 120)
    const r3 = await rateLimit(key, 2, 120)
    assert.equal(r1.ok, true)
    assert.equal(r2.ok, true)
    assert.equal(r3.ok, false)

    await new Promise((resolve) => setTimeout(resolve, 180))
    const r4 = await rateLimit(key, 2, 120)
    assert.equal(r4.ok, true)
    assert.equal(r4.remaining, 1)

    const buckets = await all(`SELECT id FROM audit_rate_limits WHERE identifier = ?`, key)
    assert.equal(buckets.length, 1)
  })

  // 4. Token issuance & consumption hardening
  await test('consumeToken rejects unknown kinds, omits password_hash, and is single-use', async () => {
    assert.equal(await consumeToken('some-token', 'unknown_kind'), null)
    const tok = await issueToken(userId, 'verify', 1)
    const [c1, c2] = await Promise.all([consumeToken(tok, 'verify'), consumeToken(tok, 'verify')])
    const succeeded = [c1, c2].filter(Boolean)
    assert.equal(succeeded.length, 1)
    assert.equal(succeeded[0].id, userId)
    assert.equal('password_hash' in succeeded[0], false)
  })
} finally {
  await closeDb()
  fs.rmSync(tmpDir, { recursive: true, force: true })
}

console.log(`\nAuth security tests: ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
