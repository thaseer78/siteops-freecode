#!/usr/bin/env node
/**
 * PostgreSQL compatibility & integration tests for Inspectra Technologies.
 *
 * Always runs unit checks (toPgSql, isUuid, driver validation).
 * When DATABASE_URL is provided, also runs live PostgreSQL pool, transaction,
 * rollback, conflict, boolean, JSONB, and PDF generation checks.
 *
 * Usage:
 *   node scripts/postgres-test.mjs
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55432/postgres node scripts/postgres-test.mjs
 * Live checks are restricted to the local Supabase endpoint.
 */
import assert from 'node:assert/strict'

process.loadEnvFile = undefined

if (process.env.DATABASE_URL) {
  let url
  try { url = new URL(process.env.DATABASE_URL) } catch {
    throw new Error('PostgreSQL tests require DATABASE_URL to be a direct local Supabase URL.')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '55432'
    || url.search
    || url.hash) {
    throw new Error('Live PostgreSQL tests are restricted to 127.0.0.1:55432.')
  }
}

const { toPgSql, isUuid } = await import('../server/db.mjs')
const { buildReportPdf } = await import('../server/pdf.mjs')
const { sendMail } = await import('../server/mail.mjs')
const { sendPush } = await import('../server/audit.mjs')

let pass = 0
let fail = 0
function ok(name, fn) {
  try {
    fn()
    pass++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    fail++
    console.error(`  ✗ ${name}: ${err.message}`)
  }
}

async function okAsync(name, fn) {
  try {
    await fn()
    pass++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    fail++
    console.error(`  ✗ ${name}: ${err.message}`)
  }
}

console.log('PostgreSQL compatibility unit checks:')
ok('toPgSql converts positional placeholders', () => {
  assert.equal(
    toPgSql('SELECT * FROM users WHERE email = ? AND status = ?'),
    'SELECT * FROM users WHERE email = $1 AND status = $2',
  )
})

ok('toPgSql ignores ? inside single-quoted literals and escaped quotes', () => {
  assert.equal(
    toPgSql("SELECT '?' AS q, 'it''s ?' AS q2 FROM users WHERE id = ?"),
    "SELECT '?' AS q, 'it''s ?' AS q2 FROM users WHERE id = $1",
  )
})

ok('toPgSql ignores ? inside line comments, block comments, and double-quoted identifiers', () => {
  const sql = `
    SELECT "col?" FROM users -- ignore ? in line comment
    /* ignore ? in block comment */
    WHERE email = ? AND status = ?
  `
  assert.equal(
    toPgSql(sql),
    `
    SELECT "col?" FROM users -- ignore ? in line comment
    /* ignore ? in block comment */
    WHERE email = $1 AND status = $2
  `,
  )
})

ok('isUuid validates UUIDv4 and rejects invalid identifiers', () => {
  assert.equal(isUuid('550e8400-e29b-41d4-a716-446655440000'), true)
  assert.equal(isUuid('none'), false)
  assert.equal(isUuid('12345'), false)
  assert.equal(isUuid(''), false)
  assert.equal(isUuid(null), false)
})

await okAsync('buildReportPdf handles PostgreSQL Date objects and SQLite string timestamps', async () => {
  const baseReport = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    url: 'https://example.com',
    mobile_scores: { performance: 90, accessibility: 95, best_practices: 92, seo: 100 },
    desktop_scores: { performance: 96, accessibility: 95, best_practices: 96, seo: 100 },
    findings: [],
    recommendations: [],
    lighthouse_version: '12.0.0',
  }
  const reqObj = { id: '550e8400-e29b-41d4-a716-446655440001' }
  const siteObj = { name: 'Example', display_name: 'Example', url: 'https://example.com' }
  const userObj = { id: '550e8400-e29b-41d4-a716-446655440002', email: 'a@example.com', full_name: 'Asha' }

  const pgBuf = await buildReportPdf(
    { ...baseReport, audited_at: new Date('2026-12-04T06:30:00Z'), fetched_at: new Date('2026-12-04T06:30:00Z') },
    reqObj, siteObj, userObj,
  )
  assert.ok(Buffer.isBuffer(pgBuf) && pgBuf.subarray(0, 5).toString() === '%PDF-')

  const sqliteBuf = await buildReportPdf(
    { ...baseReport, audited_at: '2026-12-04 06:30:00', fetched_at: '2026-12-04 06:30:00' },
    reqObj, siteObj, userObj,
  )
  assert.ok(Buffer.isBuffer(sqliteBuf) && sqliteBuf.subarray(0, 5).toString() === '%PDF-')
})

if (!process.env.DATABASE_URL) {
  await okAsync('sendMail and sendPush return controlled failure when DB is uninitialized', async () => {
    const mailRes = await sendMail({
      to: 'test@example.com',
      subject: 'Test',
      html: '<p>Hi</p>',
      kind: 'report',
      reportId: '550e8400-e29b-41d4-a716-446655440000',
    })
    assert.equal(mailRes.ok, false)
    assert.equal(mailRes.status, 'failed')

    const pushRes = await sendPush('550e8400-e29b-41d4-a716-446655440002', 'Title', 'Body')
    assert.equal(pushRes.ok, false)
    assert.ok(typeof pushRes.error === 'string' && pushRes.error.length > 0)
  })
}

if (process.env.DATABASE_URL) {
  console.log('\nLive PostgreSQL integration checks:')
  process.env.DB_DRIVER = 'postgres'
  const db = await import('../server/db.mjs')
  const { hashPassword, verifyPassword } = await import('../server/auth.mjs')
  const { buildReportPdf } = await import('../server/pdf.mjs')

  await okAsync('initDb and healthCheckDb connect to PostgreSQL', async () => {
    await db.initDb()
    const h = await db.healthCheckDb()
    assert.equal(h.ok, true)
    assert.equal(h.driver, 'postgres')
  })

  await okAsync('all 17 expected public tables exist in PostgreSQL', async () => {
    const expected = [
      'users', 'sessions', 'auth_tokens', 'email_tokens', 'websites',
      'audit_requests', 'audit_reports', 'report_history', 'notifications',
      'email_delivery_logs', 'email_logs', 'activity_logs', 'admin_notes',
      'push_tokens', 'settings', 'email_send_claims', 'audit_rate_limits',
    ]
    const rows = await db.all(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    )
    const present = new Set(rows.map((r) => r.table_name))
    const missing = expected.filter((t) => !present.has(t))
    assert.deepEqual(missing, [])
  })

  const uid = db.id()
  const wid = db.id()
  const aid = db.id()
  const rid = db.id()
  const email = `pg-test-${uid.slice(0, 8)}@example.com`

  await okAsync('user insert, password hash, and JSONB preferences round-trip', async () => {
    await db.run(
      `INSERT INTO users (id, email, password_hash, full_name, role, email_verified_at)
       VALUES (?,?,?,?, 'customer', CURRENT_TIMESTAMP)`,
      uid, email, hashPassword('StrongPass123'), 'PG Test User',
    )
    const user = await db.one('SELECT * FROM users WHERE id = ?', uid)
    assert.equal(user.email, email)
    assert.equal(verifyPassword('StrongPass123', user.password_hash), true)
    assert.equal(typeof user.notification_prefs, 'object')
  })

  await okAsync('boolean columns (archived, is_read) and COUNT(*) numeric parsing', async () => {
    await db.run(
      `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, status)
       VALUES (?,?,?,?,?,?, 'active')`,
      wid, uid, uid, 'PG Site', 'PG Site', 'https://example.com',
    )
    await db.run(`UPDATE websites SET archived = TRUE, status = 'archived' WHERE id = ?`, wid)
    const site = await db.one('SELECT archived FROM websites WHERE id = ?', wid)
    assert.equal(site.archived, true)

    await db.run(
      `INSERT INTO notifications (id, user_id, type, title, body, message, is_read)
       VALUES (?,?,?,?,?,?, FALSE)`,
      db.id(), uid, 'audit', 'Test', 'Body', 'Body',
    )
    const countRow = await db.one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = FALSE', uid)
    assert.equal(typeof countRow.n, 'number')
    assert.equal(countRow.n, 1)
  })

  await okAsync('tx() commits atomically and rolls back on error', async () => {
    await db.tx(async () => {
      await db.run(
        `INSERT INTO audit_requests (id, website_id, user_id, customer_id, status)
         VALUES (?,?,?,?, 'completed')`,
        aid, wid, uid, uid,
      )
      await db.run(
        `INSERT INTO audit_reports (id, audit_request_id, website_id, user_id, customer_id, url, overall)
         VALUES (?,?,?,?,?,?,?)`,
        rid, aid, wid, uid, uid, 'https://example.com', 91,
      )
    })
    const report = await db.one('SELECT * FROM audit_reports WHERE id = ?', rid)
    assert.equal(report.overall, 91)

    const rollbackId = db.id()
    await assert.rejects(async () => {
      await db.tx(async () => {
        await db.run(
          `INSERT INTO notifications (id, user_id, type, title, is_read) VALUES (?,?,?,?, FALSE)`,
          rollbackId, uid, 'audit', 'Should rollback',
        )
        throw new Error('intentional rollback')
      })
    })
    const rolledBack = await db.one('SELECT id FROM notifications WHERE id = ?', rollbackId)
    assert.equal(rolledBack, undefined)
  })

  await okAsync('ON CONFLICT DO NOTHING works for email_send_claims', async () => {
    const first = await db.run(
      `INSERT INTO email_send_claims (id, report_id, kind, recipient_email, status)
       VALUES (?,?,?,?, 'claimed') ON CONFLICT (report_id, kind) DO NOTHING`,
      db.id(), rid, 'report', email,
    )
    const second = await db.run(
      `INSERT INTO email_send_claims (id, report_id, kind, recipient_email, status)
       VALUES (?,?,?,?, 'claimed') ON CONFLICT (report_id, kind) DO NOTHING`,
      db.id(), rid, 'report', email,
    )
    assert.equal(first.changes, 1)
    assert.equal(second.changes, 0)
  })

  await okAsync('PDF generation works from PostgreSQL report row', async () => {
    const reqRow = await db.one('SELECT * FROM audit_requests WHERE id = ?', aid)
    const siteRow = await db.one('SELECT * FROM websites WHERE id = ?', wid)
    const userRow = await db.one('SELECT id, email, full_name FROM users WHERE id = ?', uid)
    const reportRow = await db.one('SELECT * FROM audit_reports WHERE id = ?', rid)
    const pdfBuf = await buildReportPdf(reportRow, reqRow, siteRow, userRow)
    assert.ok(Buffer.isBuffer(pdfBuf) && pdfBuf.length > 500)
  })

  await okAsync('check_and_consume_audit_rate_limit RPC executes and cleans up', async () => {
    const row = await db.one(
      `SELECT * FROM public.check_and_consume_audit_rate_limit(?::uuid, 5, 1000, 1)`,
      uid,
    )
    assert.equal(row.allowed, true)
    assert.equal(row.admin_count, 1)
    await db.run(`DELETE FROM public.audit_rate_limits WHERE identifier = ?`, uid)
  })

  // Cleanup test rows and close pool
  try {
    await db.run('DELETE FROM users WHERE id = ?', uid)
  } catch { /* ignore cleanup error if connection failed */ }
  await db.closeDb()
} else {
  console.log('\nSkipping live PostgreSQL integration checks (DATABASE_URL is not set).')
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
