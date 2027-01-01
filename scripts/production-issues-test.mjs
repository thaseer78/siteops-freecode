#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-prod-issues-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATABASE_URL = ''
process.env.DATA_DIR = tmpDir
process.env.SESSION_SECRET = 'prod-issues-test-secret'
process.env.ADMIN_EMAIL = 'admin-issues@example.com'
process.env.ADMIN_PASSWORD = 'AdminIssuesPass123!'
process.env.REQUIRE_EMAIL_VERIFICATION = 'false'
process.env.RESEND_API_KEY = 're_test_mock_key'
process.env.RESEND_FROM_EMAIL = 'Inspectra <noreply@example.com>'
process.env.NODE_ENV = 'production'
const TEST_PORT = process.env.PORT || '3925'
process.env.APP_URL = `http://127.0.0.1:${TEST_PORT}`
process.env.PORT = TEST_PORT
process.env.API_PORT = TEST_PORT

const sentPayloads = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).startsWith('https://api.resend.com/emails')) {
    sentPayloads.push(JSON.parse(opts.body || '{}'))
    return new Response(JSON.stringify({ id: `re_mock_${sentPayloads.length}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return realFetch(url, opts)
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
    console.error(`  ✗ ${name}:`, err)
  }
}

await import('../server/index.mjs')
for (let i = 0; i < 40; i++) {
  try {
    const r = await realFetch(`http://127.0.0.1:${TEST_PORT}/api/health`)
    if (r.ok) break
  } catch {}
  await new Promise((r) => setTimeout(r, 150))
}

const BASE = `http://127.0.0.1:${TEST_PORT}`
const email = `issue-cust-${Date.now()}@example.com`
const pw1 = 'InitialPass1234'
const pw2 = 'UpdatedPass5678'
const pw3 = 'ResetPass9012'

try {
  await test('register + login + change-password sends passwordChanged email only on success', async () => {
    const reg = await realFetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ full_name: 'Ria Sen', email, password: pw1 }),
    })
    assert.equal(reg.status, 201)

    const login = await realFetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email, password: pw1 }),
    })
    assert.equal(login.status, 200)
    const loginJson = await login.json()
    const token = loginJson.session_token

    const beforeCount = sentPayloads.length
    const badChange = await realFetch(`${BASE}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ current_password: 'WrongPassword1', password: pw2 }),
    })
    assert.equal(badChange.status, 400)
    assert.equal(sentPayloads.length, beforeCount)

    const okChange = await realFetch(`${BASE}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ current_password: pw1, password: pw2 }),
    })
    assert.equal(okChange.status, 200)
    const okJson = await okChange.json()
    assert.equal(okJson.signed_out, true)
    assert.equal(sentPayloads.length, beforeCount + 1)
    const sent = sentPayloads[sentPayloads.length - 1]
    assert.deepEqual(sent.to, [email])
    assert.match(sent.subject, /password was changed/i)
    assert.ok(!sent.html.includes(pw1) && !sent.html.includes(pw2))
  })

  await test('forgot-password sends reset link and reset-password updates password', async () => {
    const beforeCount = sentPayloads.length
    const fp = await realFetch(`${BASE}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email }),
    })
    assert.equal(fp.status, 200)
    const fpJson = await fp.json()
    assert.equal(fpJson.dev_reset_url, undefined)
    assert.equal(sentPayloads.length, beforeCount + 1)
    const resetMail = sentPayloads[sentPayloads.length - 1]
    const match = resetMail.html.match(/\/reset-password\?token=([A-Za-z0-9_-]+)/)
    assert.ok(match, 'reset email should contain reset-password token link')

    const rp = await realFetch(`${BASE}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ token: match[1], password: pw3 }),
    })
    assert.equal(rp.status, 200)

    const loginNew = await realFetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email, password: pw3 }),
    })
    assert.equal(loginNew.status, 200)
  })

  const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  const browser = await chromium.launch({
    args: ['--no-sandbox'],
    ...(fs.existsSync(chromePath) ? { executablePath: chromePath } : {}),
  })
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()

  try {
    await test('customer dashboard hides internal integration warnings and README references', async () => {
      await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
      await page.locator('#email').fill(email)
      await page.locator('#password').fill(pw3)
      await page.getByRole('button', { name: /^Sign in/ }).click()
      await page.waitForURL('**/dashboard', { timeout: 15000 })
      await page.waitForSelector('text=Welcome back', { timeout: 15000 })
      const dashText = await page.locator('body').innerText()
      assert.ok(!/Deployment integrations not configured/i.test(dashText))
      assert.ok(!/PAGESPEED_API_KEY|RESEND_API_KEY|docs\/SETUP\.md/i.test(dashText))

      await page.goto(`${BASE}/dashboard/settings`, { waitUntil: 'networkidle' })
      const profileText = await page.locator('body').innerText()
      assert.ok(!/README\.md/i.test(profileText))
    })

    await test('reset-password page shows Inspectra branding without README.md content', async () => {
      await page.goto(`${BASE}/reset-password?token=testtoken`, { waitUntil: 'networkidle' })
      const text = await page.locator('body').innerText()
      assert.ok(/Choose a new password/i.test(text))
      assert.ok(/Inspectra Technologies/i.test(text))
      assert.ok(!/README\.md/i.test(text))
    })
  } finally {
    await browser.close()
  }
} finally {
  console.log(`\nProduction issues tests: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
