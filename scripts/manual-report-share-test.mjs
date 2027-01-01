#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-manual-share-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATABASE_URL = ''
process.env.DATA_DIR = tmpDir
process.env.SESSION_SECRET = 'manual-share-secret'
process.env.ADMIN_EMAIL = 'admin-share@example.com'
process.env.ADMIN_PASSWORD = 'AdminSharePass123!'
process.env.REQUIRE_EMAIL_VERIFICATION = 'false'
process.env.RESEND_API_KEY = 're_test_mock_key'
process.env.RESEND_FROM_EMAIL = 'Inspectra <noreply@example.com>'
process.env.NODE_ENV = 'production'
process.env.APP_URL = 'http://127.0.0.1:3930'
process.env.PORT = '3930'
process.env.API_PORT = '3930'

const sentToResend = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).startsWith('https://api.resend.com/emails')) {
    sentToResend.push(JSON.parse(opts.body || '{}'))
    return new Response(JSON.stringify({ id: `re_mock_${sentToResend.length}` }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  return realFetch(url, opts)
}

await import('../server/index.mjs')
const BASE = 'http://127.0.0.1:3930'
for (let i = 0; i < 40; i++) {
  try {
    const r = await realFetch(`${BASE}/api/health`)
    if (r.ok) break
  } catch {}
  await new Promise((r) => setTimeout(r, 150))
}

const { one, run, id } = await import('../server/db.mjs')
const { hashPassword } = await import('../server/auth.mjs')

const admin = await one('SELECT id FROM users WHERE email = ?', 'admin-share@example.com')
const supportId = id()
await run(
  `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
   VALUES (?,?,?,?, 'support', 'active', CURRENT_TIMESTAMP)`,
  supportId, 'support-share@example.com', hashPassword('SupportSharePass123!'), 'Support Staff',
)

const custId = id()
const custEmail = 'client-share@example.com'
await run(
  `INSERT INTO users (id, email, password_hash, full_name, role, status, email_verified_at)
   VALUES (?,?,?,?, 'customer', 'active', CURRENT_TIMESTAMP)`,
  custId, custEmail, hashPassword('ClientSharePass123!'), 'Maya Nair',
)

const siteId = id()
await run(
  `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain)
   VALUES (?,?,?,?,?,?,?)`,
  siteId, custId, custId, 'Atlas Studio', 'Atlas Studio', 'https://atlas.example', 'atlas.example',
)

async function createReport(approvalStatus) {
  const reqId = id()
  const repId = id()
  await run(
    `INSERT INTO audit_requests (id, user_id, customer_id, website_id, status)
     VALUES (?,?,?,?, 'completed')`,
    reqId, custId, custId, siteId,
  )
  await run(
    `INSERT INTO audit_reports (
       id, audit_request_id, website_id, user_id, customer_id, url, strategy, approval_status,
       overall, performance, accessibility, best_practices, seo,
       mobile_scores, desktop_scores, metrics, findings, recommendations, executive_summary
     ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    repId, reqId, siteId, custId, custId, 'https://atlas.example', 'both', approvalStatus,
    89, 86, 92, 90, 88,
    JSON.stringify({ performance: 86, accessibility: 92, best_practices: 90, seo: 88, overall: 89 }),
    JSON.stringify({ performance: 92, accessibility: 94, best_practices: 92, seo: 90, overall: 92 }),
    JSON.stringify({ lcp: '1.8s', cls: '0.02' }),
    JSON.stringify([]),
    JSON.stringify([]),
    'Atlas Studio summary',
  )
  return repId
}

const approvedReportId = await createReport('approved')
const pendingReportId = await createReport('pending')
const rejectedReportId = await createReport('rejected')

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

const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const browser = await chromium.launch({
  args: ['--no-sandbox'],
  ...(fs.existsSync(chromePath) ? { executablePath: chromePath } : {}),
})

try {
  await test('customer and support cannot access admin PDF endpoint or share unapproved reports', async () => {
    const custLogin = await realFetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email: custEmail, password: 'ClientSharePass123!' }),
    })
    const custToken = (await custLogin.json()).session_token

    for (const rid of [pendingReportId, rejectedReportId]) {
      const custPdf = await realFetch(`${BASE}/api/reports/${rid}/pdf`, {
        headers: { authorization: `Bearer ${custToken}` },
      })
      assert.equal(custPdf.status, 404)
      const adminPdfAsCust = await realFetch(`${BASE}/api/v1/admin/reports/${rid}/pdf`, {
        headers: { authorization: `Bearer ${custToken}` },
      })
      assert.equal(adminPdfAsCust.status, 403)
    }

    const supLogin = await realFetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email: 'support-share@example.com', password: 'SupportSharePass123!' }),
    })
    const supToken = (await supLogin.json()).session_token
    const sendAsSupport = await realFetch(`${BASE}/api/v1/admin/reports/${approvedReportId}/send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${supToken}`, origin: BASE },
    })
    assert.equal(sendAsSupport.status, 403)
  })

  await test('Web Share API supported: retrieves valid PDF File, calls navigator.share with attachment, handles AbortError, and makes zero Resend calls', async () => {
    const resendBefore = sentToResend.length
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } })
    await ctx.addInitScript(() => {
      window.__shareCalls = []
      window.__shareShouldAbort = false
      window.__clipboardWrites = []
      navigator.canShare = (data) => Array.isArray(data?.files) && data.files.length === 1 && data.files[0].type === 'application/pdf'
      navigator.share = async (data) => {
        window.__shareCalls.push({
          title: data.title,
          text: data.text,
          fileCount: data.files?.length || 0,
          fileName: data.files?.[0]?.name,
          fileType: data.files?.[0]?.type,
          fileSize: data.files?.[0]?.size,
        })
        if (window.__shareShouldAbort) {
          const e = new Error('User cancelled')
          e.name = 'AbortError'
          throw e
        }
      }
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (v) => { window.__clipboardWrites.push(v) },
        },
        configurable: true,
      })
    })
    const page = await ctx.newPage()
    await page.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' })
    await page.locator('#email').fill('admin-share@example.com')
    await page.locator('#password').fill('AdminSharePass123!')
    await page.getByRole('button', { name: /^Sign in/ }).click()
    await page.waitForURL('**/admin', { timeout: 15000 })

    // Pending & rejected reports must not show Send Report button
    await page.goto(`${BASE}/admin/reports/${pendingReportId}`, { waitUntil: 'networkidle' })
    assert.equal(await page.getByRole('button', { name: 'Send Report' }).count(), 0)
    await page.goto(`${BASE}/admin/reports/${rejectedReportId}`, { waitUntil: 'networkidle' })
    assert.equal(await page.getByRole('button', { name: 'Send Report' }).count(), 0)

    // Approved report
    await page.goto(`${BASE}/admin/reports/${approvedReportId}`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Send Report' }).click()
    await page.waitForSelector('text=Email draft prepared — awaiting manual sending', { timeout: 10000 })
    await page.waitForSelector('text=PDF ready', { timeout: 10000 })
    assert.ok(await page.locator('text=Inspectra-Atlas-Studio-Audit-Report.pdf').isVisible())

    // Copy Email & Copy Email Details
    await page.getByRole('button', { name: 'Copy Email', exact: true }).click()
    await page.getByRole('button', { name: 'Copy Email Details', exact: true }).click()

    // Share with attachment (success)
    await page.getByRole('button', { name: 'Share with attachment' }).click()
    await page.waitForSelector('text=Share interface opened — awaiting manual sending', { timeout: 10000 })

    // Share with attachment (AbortError cancellation)
    await page.evaluate(() => { window.__shareShouldAbort = true })
    await page.getByRole('button', { name: 'Share with attachment' }).click()
    await page.waitForSelector('text=Email draft prepared — awaiting manual sending', { timeout: 10000 })

    const state = await page.evaluate(() => ({
      shareCalls: window.__shareCalls,
      clipboardWrites: window.__clipboardWrites,
      mailto: document.querySelector('a[href^="mailto:"]')?.getAttribute('href'),
    }))
    assert.equal(state.shareCalls.length, 2)
    assert.equal(state.shareCalls[0].title, 'Your Website Audit Report — Inspectra Technologies')
    assert.equal(state.shareCalls[0].fileName, 'Inspectra-Atlas-Studio-Audit-Report.pdf')
    assert.equal(state.shareCalls[0].fileType, 'application/pdf')
    assert.ok(state.shareCalls[0].fileSize > 1000)
    assert.equal(state.clipboardWrites[0], custEmail)
    assert.ok(state.clipboardWrites[1].includes(`To: ${custEmail}`))
    assert.ok(state.clipboardWrites[1].includes('Subject: Your Website Audit Report — Inspectra Technologies'))
    assert.ok(state.mailto.startsWith(`mailto:${encodeURIComponent(custEmail)}?`))

    // Download PDF works
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download PDF' }).click(),
    ])
    assert.equal(dl.suggestedFilename(), 'Inspectra-Atlas-Studio-Audit-Report.pdf')
    assert.equal(sentToResend.length, resendBefore)
    await ctx.close()
  })

  await test('Unsupported Web Share file fallback shows Download PDF, Copy Email, Copy Email Details, and mailto draft', async () => {
    const resendBefore = sentToResend.length
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } })
    await ctx.addInitScript(() => {
      navigator.canShare = () => false
      navigator.share = undefined
    })
    const page = await ctx.newPage()
    await page.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' })
    await page.locator('#email').fill('admin-share@example.com')
    await page.locator('#password').fill('AdminSharePass123!')
    await page.getByRole('button', { name: /^Sign in/ }).click()
    await page.waitForURL('**/admin', { timeout: 15000 })

    await page.goto(`${BASE}/admin/reports/${approvedReportId}`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Send Report' }).click()
    await page.waitForSelector('text=Email draft prepared — awaiting manual sending', { timeout: 10000 })
    await page.waitForSelector('text=PDF ready', { timeout: 10000 })
    assert.equal(await page.getByRole('button', { name: 'Share with attachment' }).count(), 0)
    assert.ok(await page.locator('text=Direct file sharing is not supported in this browser').isVisible())
    assert.ok(await page.getByRole('button', { name: 'Download PDF' }).isVisible())
    assert.ok(await page.getByRole('button', { name: 'Copy Email', exact: true }).isVisible())
    assert.ok(await page.getByRole('button', { name: 'Copy Email Details', exact: true }).isVisible())
    assert.ok(await page.getByRole('link', { name: /Open Email App/i }).isVisible())
    assert.equal(sentToResend.length, resendBefore)
    await ctx.close()
  })

  await test('password-related email flows remain intact', async () => {
    const before = sentToResend.length
    const fp = await realFetch(`${BASE}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email: custEmail }),
    })
    assert.equal(fp.status, 200)
    assert.equal(sentToResend.length, before + 1)
    assert.match(sentToResend[sentToResend.length - 1].subject, /Reset your Inspectra/i)
  })
} finally {
  await browser.close()
  console.log(`\nManual report share tests: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
