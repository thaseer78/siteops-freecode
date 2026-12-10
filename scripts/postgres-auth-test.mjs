#!/usr/bin/env node
/**
 * Safe live PostgreSQL integration tests for server/auth.mjs.
 *
 * Uses isolated per-run identifiers and temporary @example.com test users.
 * Cleans up ONLY records created by this run in a finally block.
 * Never prints DATABASE_URL, passwords, tokens, API keys, or session secrets.
 *
 * Usage:
 *   node scripts/postgres-auth-test.mjs
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

process.loadEnvFile = undefined
process.env.DB_DRIVER = 'postgres'

if (process.env.DATABASE_URL) {
  let url
  try { url = new URL(process.env.DATABASE_URL) } catch {
    throw new Error('PostgreSQL auth tests require DATABASE_URL to be a direct local Supabase URL.')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '55432'
    || url.search
    || url.hash) {
    throw new Error('Live PostgreSQL auth tests are restricted to 127.0.0.1:55432.')
  }
}

const db = await import('../server/db.mjs')

if (!process.env.DATABASE_URL) {
  console.log('Skipping live PostgreSQL auth checks (DATABASE_URL is not set).')
  process.exit(0)
}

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

const runId = crypto.randomBytes(6).toString('hex')
const testAdminEmail = `pg-auth-admin-${runId}@example.com`
const testUserEmail = `pg-auth-user-${runId}@example.com`
const rlPrefix = `pg-auth-rl-${runId}-`
const createdUserIds = []

let pass = 0
let fail = 0
async function test(name, fn) {
  try {
    await fn()
    pass++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    fail++
    console.error(`  ✗ ${name}: ${err.message}`)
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

function mockReq({ cookieToken, bearer, ip = '127.0.0.1', ua = 'pg-auth-test' } = {}) {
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
  console.log('Live PostgreSQL auth integration checks:')
  await db.initDb()

  // 1. Concurrent bootstrapAdmin & preservation of existing admin
  await test('bootstrapAdmin handles concurrent startup and creates 1 isolated super_admin', async () => {
    process.env.ADMIN_EMAIL = testAdminEmail
    process.env.ADMIN_PASSWORD = `PgBootstrap!${runId}1`
    await Promise.all([bootstrapAdmin(), bootstrapAdmin(), bootstrapAdmin(), bootstrapAdmin()])

    const rows = await db.all('SELECT id, role, password_hash FROM users WHERE email = ?', testAdminEmail)
    assert.equal(rows.length, 1)
    createdUserIds.push(rows[0].id)
    assert.equal(rows[0].role, 'super_admin')
    assert.equal(verifyPassword(process.env.ADMIN_PASSWORD, rows[0].password_hash), true)
  })

  await test('bootstrapAdmin preserves existing admin password and role on re-run', async () => {
    const originalPw = process.env.ADMIN_PASSWORD
    await db.run('UPDATE users SET role = ? WHERE email = ?', 'admin', testAdminEmail)
    process.env.ADMIN_PASSWORD = `PgAttemptOverwrite!${runId}2`

    await Promise.all([bootstrapAdmin(), bootstrapAdmin()])
    const row = await db.one('SELECT role, password_hash FROM users WHERE email = ?', testAdminEmail)
    assert.equal(row.role, 'admin')
    assert.equal(verifyPassword(originalPw, row.password_hash), true)
    assert.equal(verifyPassword(process.env.ADMIN_PASSWORD, row.password_hash), false)
  })

  // Create isolated verified customer for session, rate-limit, and token tests
  const userId = db.id()
  createdUserIds.push(userId)
  await db.run(
    `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
     VALUES (?, ?, ?, ?, 'customer', 'active', CURRENT_TIMESTAMP)`,
    userId, testUserEmail, hashPassword(`PgCustomer!${runId}`), 'PG Auth Tester',
  )
  const user = await db.one('SELECT * FROM users WHERE id = ?', userId)

  // 2. Cookie & Bearer session destruction
  await test('destroySession invalidates cookie session and clears cookie in PostgreSQL', async () => {
    const res1 = mockRes()
    const cookieTok = await createSession(res1, user, mockReq())
    assert.equal(res1.cookies[COOKIE], cookieTok)
    assert.ok(await userFromRequest(mockReq({ cookieToken: cookieTok })))

    const logoutRes = mockRes()
    await destroySession(mockReq({ cookieToken: cookieTok }), logoutRes)
    assert.equal(logoutRes.cleared.length, 1)
    assert.equal(logoutRes.cleared[0].name, COOKIE)
    assert.equal(await userFromRequest(mockReq({ cookieToken: cookieTok })), null)
  })

  await test('destroySession invalidates Authorization Bearer session in PostgreSQL', async () => {
    const bearerTok = await createSession(mockRes(), user, mockReq())
    assert.ok(await userFromRequest(mockReq({ bearer: bearerTok })))

    await destroySession(mockReq({ bearer: bearerTok }), mockRes())
    assert.equal(await userFromRequest(mockReq({ bearer: bearerTok })), null)
  })

  // 3. revokeAllSessions
  await test('revokeAllSessions removes all active sessions for a user in PostgreSQL', async () => {
    const t1 = await createSession(mockRes(), user, mockReq())
    const t2 = await createSession(mockRes(), user, mockReq())
    assert.ok(await userFromRequest(mockReq({ cookieToken: t1 })))
    assert.ok(await userFromRequest(mockReq({ bearer: t2 })))

    await revokeAllSessions(userId)
    assert.equal(await userFromRequest(mockReq({ cookieToken: t1 })), null)
    assert.equal(await userFromRequest(mockReq({ bearer: t2 })), null)
  })

  // 4. Atomic concurrent rateLimit upserts
  await test('rateLimit enforces limit atomically under concurrent PostgreSQL requests', async () => {
    const key = `${rlPrefix}concurrent`
    const results = await Promise.all(
      Array.from({ length: 20 }, () => rateLimit(key, 5, 60_000)),
    )
    const allowed = results.filter((r) => r.ok).length
    const blocked = results.filter((r) => !r.ok).length
    assert.equal(allowed, 5)
    assert.equal(blocked, 15)
  })

  // 5. Rate-limit expiry and cleanup
  await test('rateLimit resets after window expiry and cleans up expired buckets in PostgreSQL', async () => {
    const key = `${rlPrefix}expiry`
    const windowMs = 2000
    // Align near the start of a 2s bucket so all 3 remote round-trips land in the same window.
    const offset = Date.now() % windowMs
    if (offset > 700) {
      await new Promise((resolve) => setTimeout(resolve, windowMs - offset + 50))
    }

    const r1 = await rateLimit(key, 2, windowMs)
    const r2 = await rateLimit(key, 2, windowMs)
    const r3 = await rateLimit(key, 2, windowMs)
    assert.equal(r1.ok, true)
    assert.equal(r2.ok, true)
    assert.equal(r3.ok, false)

    await new Promise((resolve) => setTimeout(resolve, windowMs + 150))
    const r4 = await rateLimit(key, 2, windowMs)
    assert.equal(r4.ok, true)
    assert.equal(r4.remaining, 1)

    const buckets = await db.all(
      `SELECT id FROM audit_rate_limits WHERE category = 'global' AND identifier = ?`,
      key,
    )
    assert.equal(buckets.length, 1)
  })

  // 6. consumeToken atomicity, expiry, password_hash omission, and invalid kinds
  await test('consumeToken enforces single-use atomicity, rejects unknown kinds, and omits password_hash', async () => {
    assert.equal(await consumeToken('invalid-token-value', 'unknown_kind'), null)
    const tok = await issueToken(userId, 'verify', 1)
    const [c1, c2] = await Promise.all([consumeToken(tok, 'verify'), consumeToken(tok, 'verify')])
    const succeeded = [c1, c2].filter(Boolean)
    assert.equal(succeeded.length, 1)
    assert.equal(succeeded[0].id, userId)
    assert.equal('password_hash' in succeeded[0], false)
  })

  await test('consumeToken rejects expired tokens atomically without marking used_at', async () => {
    const tok = await issueToken(userId, 'reset', 1)
    const tokenHash = crypto.createHash('sha256').update(tok).digest('hex')
    await db.run(
      `UPDATE auth_tokens SET expires_at = CURRENT_TIMESTAMP - INTERVAL '5 minutes' WHERE token_hash = ?`,
      tokenHash,
    )
    assert.equal(await consumeToken(tok, 'reset'), null)
    const row = await db.one('SELECT used_at FROM auth_tokens WHERE token_hash = ?', tokenHash)
    assert.equal(row.used_at, null)
  })
} finally {
  // Clean up ONLY records created by this test run
  try {
    await db.run(`DELETE FROM audit_rate_limits WHERE identifier LIKE ?`, `${rlPrefix}%`)
  } catch { /* ignore cleanup error if connection never opened */ }
  try {
    await db.run(`DELETE FROM activity_logs WHERE actor_email = ?`, testAdminEmail)
  } catch { /* ignore cleanup error */ }
  try {
    for (const uid of createdUserIds) {
      await db.run('DELETE FROM users WHERE id = ?', uid)
    }
  } catch { /* ignore cleanup error */ }
  await db.closeDb()
}

console.log(`\nLive PostgreSQL auth checks: ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
