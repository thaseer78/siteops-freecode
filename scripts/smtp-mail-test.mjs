#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-smtp-test-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATABASE_URL = ''
process.env.DATA_DIR = tmpDir
process.env.SESSION_SECRET = 'smtp-test-secret'
process.env.ADMIN_EMAIL = 'admin-smtp@example.com'
process.env.ADMIN_PASSWORD = 'AdminSmtpPass123!'
process.env.REQUIRE_EMAIL_VERIFICATION = 'false'
process.env.NODE_ENV = 'production'
process.env.APP_URL = 'http://127.0.0.1:3940'
process.env.PORT = '3940'
process.env.API_PORT = '3940'

let resendCalls = 0
const realFetch = globalThis.fetch
globalThis.fetch = async (url, opts) => {
  if (String(url).startsWith('https://api.resend.com/emails')) {
    resendCalls++
    return new Response(JSON.stringify({ id: 're_unexpected' }), { status: 200 })
  }
  return realFetch(url, opts)
}

await import('../server/index.mjs')
const BASE = 'http://127.0.0.1:3940'
for (let i = 0; i < 40; i++) {
  try {
    const r = await realFetch(`${BASE}/api/health`)
    if (r.ok) break
  } catch {}
  await new Promise((r) => setTimeout(r, 150))
}

const { one, all } = await import('../server/db.mjs')
const {
  smtpConfigured,
  mailConfigured,
  senderEmail,
  sandboxNotice,
  sendMail,
  templates,
  setSmtpTransportFactoryForTest,
} = await import('../server/mail.mjs')

let pass = 0
let fail = 0
async function test(name, fn) {
  try {
    await fn()
    pass++
    console.log(`  ✓ ${name}`)
  } catch (err) {
    fail++
    console.error(`  ✗ ${name}:`, err)
  }
}

function clearMailEnv() {
  delete process.env.SMTP_HOST
  delete process.env.SMTP_PORT
  delete process.env.SMTP_SECURE
  delete process.env.SMTP_USER
  delete process.env.SMTP_PASS
  delete process.env.MAIL_FROM
  delete process.env.RESEND_FROM_EMAIL
  delete process.env.RESEND_API_KEY
}

try {
  await test('missing SMTP credentials disables SMTP and records controlled not_configured failure', async () => {
    clearMailEnv()
    process.env.SMTP_HOST = 'smtp.gmail.com'
    process.env.SMTP_PORT = '465'
    process.env.SMTP_SECURE = 'true'
    process.env.SMTP_USER = 'inspectratechnologies@gmail.com'
    // SMTP_PASS intentionally omitted
    assert.equal(smtpConfigured(), false)
    assert.equal(mailConfigured(), false)

    const res = await sendMail({
      to: 'customer@example.com',
      ...templates.reset('Asha', `${BASE}/reset-password?token=abc`),
    })
    assert.equal(res.ok, false)
    assert.equal(res.httpStatus, 503)
    const log = await one('SELECT status, error_message FROM email_delivery_logs WHERE id = ?', res.logId)
    assert.equal(log.status, 'failed')
    assert.match(log.error_message, /not configured/i)
  })

  await test('configured Gmail SMTP takes precedence over Resend and delivers password-reset, password-changed, and audit-received emails', async () => {
    clearMailEnv()
    process.env.SMTP_HOST = 'smtp.gmail.com'
    process.env.SMTP_PORT = '465'
    process.env.SMTP_SECURE = 'true'
    process.env.SMTP_USER = 'inspectratechnologies@gmail.com'
    process.env.SMTP_PASS = 'super-secret-app-password'
    process.env.MAIL_FROM = 'Inspectra Technologies <inspectratechnologies@gmail.com>'
    process.env.RESEND_API_KEY = 're_should_not_be_used'

    assert.equal(smtpConfigured(), true)
    assert.equal(mailConfigured(), true)
    assert.equal(senderEmail(), 'Inspectra Technologies <inspectratechnologies@gmail.com>')
    assert.equal(sandboxNotice().sandbox, false)

    const sentViaSmtp = []
    let transportOpts = null
    setSmtpTransportFactoryForTest((opts) => {
      transportOpts = opts
      return {
        async sendMail(mail) {
          sentViaSmtp.push(mail)
          return { messageId: `<msg-${sentViaSmtp.length}@smtp.gmail.com>` }
        },
      }
    })

    const r1 = await sendMail({ to: 'user1@example.com', ...templates.reset('Ria', `${BASE}/reset-password?token=t1`) })
    const r2 = await sendMail({ to: 'user1@example.com', ...templates.passwordChanged('Ria', BASE) })
    const r3 = await sendMail({ to: 'user1@example.com', ...templates.auditReceived('Ria', 'Atlas Site', 'req-12345678', BASE) })

    assert.equal(r1.ok, true)
    assert.equal(r2.ok, true)
    assert.equal(r3.ok, true)
    assert.equal(resendCalls, 0)
    assert.equal(sentViaSmtp.length, 3)
    assert.equal(transportOpts.host, 'smtp.gmail.com')
    assert.equal(transportOpts.port, 465)
    assert.equal(transportOpts.secure, true)
    assert.equal(transportOpts.auth.user, 'inspectratechnologies@gmail.com')
    assert.equal(transportOpts.auth.pass, 'super-secret-app-password')
    assert.equal(sentViaSmtp[0].from, 'Inspectra Technologies <inspectratechnologies@gmail.com>')
    assert.match(sentViaSmtp[0].subject, /Reset your Inspectra/i)
    assert.match(sentViaSmtp[1].subject, /password was changed/i)
    assert.match(sentViaSmtp[2].subject, /Audit request received/i)

    const logs = await all('SELECT status, provider_message_id FROM email_delivery_logs WHERE id IN (?,?,?)', r1.logId, r2.logId, r3.logId)
    assert.equal(logs.length, 3)
    assert.ok(logs.every((l) => l.status === 'sent' && /@smtp\.gmail\.com/.test(l.provider_message_id)))
  })

  await test('SMTP authentication and connection failures are logged without exposing SMTP_PASS and preserve anti-enumeration', async () => {
    setSmtpTransportFactoryForTest(() => ({
      async sendMail() {
        const err = new Error('Invalid login with super-secret-app-password: 535-5.7.8 Username and Password not accepted')
        err.code = 'EAUTH'
        err.responseCode = 535
        throw err
      },
    }))

    const authFail = await sendMail({
      to: 'user2@example.com',
      ...templates.reset('Dev', `${BASE}/reset-password?token=t2`),
    })
    assert.equal(authFail.ok, false)
    assert.equal(authFail.httpStatus, 502)
    assert.ok(!authFail.error.includes('super-secret-app-password'))
    assert.ok(!authFail.userError.includes('super-secret-app-password'))

    const log = await one('SELECT status, error_message FROM email_delivery_logs WHERE id = ?', authFail.logId)
    assert.equal(log.status, 'failed')
    assert.ok(!log.error_message.includes('super-secret-app-password'))

    // Anti-enumeration on forgot-password remains identical whether account exists or not
    const fpMissing = await realFetch(`${BASE}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email: 'missing-user@example.com' }),
    })
    assert.equal(fpMissing.status, 200)
    const fpJson = await fpMissing.json()
    assert.equal(fpJson.message, 'If an account exists for that email, a reset link has been sent.')
  })
} finally {
  setSmtpTransportFactoryForTest(null)
  console.log(`\nSMTP mail tests: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
