#!/usr/bin/env node
/**
 * UI smoke test — real browser walk-through of the customer + admin web apps.
 * Requires the dev server on :3000 and API on :8787, plus the seeded operator
 * password (data/admin-credentials.txt) for admin checks.
 * Usage: node scripts/ui-test.mjs
 */
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BASE = process.env.WEB_BASE || 'http://127.0.0.1:3000'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@siteops.in'
const credFile = 'data/admin-credentials.txt'
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ||
  (fs.existsSync(credFile) ? fs.readFileSync(credFile, 'utf8').match(/^password:\s*(.+)$/m)?.[1] : undefined)
const SCREENSHOT_DIR = process.env.QA_SCREENSHOT_DIR || path.join(os.tmpdir(), 'siteops-ui-test')
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })

const rand = Math.random().toString(36).slice(2, 7)
const results = []
let pass = 0, fail = 0
const check = (name, cond, extra = '') => {
  if (cond) { pass++; results.push(`  ✓ ${name}`) }
  else { fail++; results.push(`  ✗ ${name} ${extra}`) }
}

const browser = await chromium.launch({ args: ['--no-sandbox'], ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) })
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } })
const page = await ctx.newPage()
const consoleErrors = []
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
page.on('pageerror', (e) => consoleErrors.push(String(e)))

async function shot(name) {
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `ui-${name}.png`), fullPage: false })
}

// ── landing ────────────────────────────────────────────────────────────────
await page.goto(BASE + '/', { waitUntil: 'networkidle' })
check('landing renders hero', (await page.locator('h1').first().innerText()).includes('Built to perform'))
check('landing has services section', await page.locator('#services').isVisible())
check('landing hides pricing and keeps free audit offer', (await page.locator('#pricing').count()) === 0 && (await page.locator('body').innerText()).includes('Free first audit'))
await shot('landing')

// ── registration ───────────────────────────────────────────────────────────
await page.getByRole('link', { name: /Start free|Create your account|Start with a free audit/ }).first().click()
await page.waitForURL('**/register')
await page.waitForSelector('text=Create your Inspectra account', { timeout: 15000 })
check('register page loads', true)
await page.locator('#name').fill('Asha Rao')
await page.locator('#email').fill(`ui-${rand}@example.com`)
await page.locator('#company').fill('Kaveri Crafts')
await page.locator('#pw').fill('GoodPass1234')
await page.locator('#pw2').fill('GoodPass1234')
await page.getByRole('button', { name: /Create account/i }).click()
await page.waitForSelector('text=Account ready to use', { timeout: 15000 })
check('registration activates account immediately', true)
check('unverified status is disclosed honestly', (await page.locator('body').innerText()).includes('marked unverified'))
await shot('register-done')

// ── sign in ────────────────────────────────────────────────────────────────
await page.getByRole('link', { name: /Sign in to continue/i }).click()
await page.waitForURL('**/login**')
await page.locator('#email').fill(`ui-${rand}@example.com`)
await page.locator('#password').fill('GoodPass1234')
await page.getByRole('button', { name: /^Sign in/ }).click()
await page.waitForURL('**/dashboard', { timeout: 15000 })
await page.waitForSelector('text=Welcome back', { timeout: 15000 })
check('customer dashboard loads', true)
await shot('dashboard-empty')

// ── add website ────────────────────────────────────────────────────────────
await page.getByRole('link', { name: /Add website/i }).first().click()
await page.locator('#wn').fill('Example Store')
await page.locator('#wu').fill('example.com')
await page.getByRole('button', { name: /^Add website$/ }).last().click()
await page.waitForSelector('text=Example Store', { timeout: 15000 })
check('website added and listed', true)
await shot('websites')

// ── request audit ──────────────────────────────────────────────────────────
await page.getByRole('button', { name: /Request audit/i }).first().click()
await page.getByRole('button', { name: /Submit request/i }).click()
await page.waitForSelector('text=Waiting for admin approval', { timeout: 15000 })
check('audit request accepted in UI', true)
await shot('audit-modal')
await page.keyboard.press('Escape')
await page.goto(BASE + '/dashboard/requests', { waitUntil: 'networkidle' })
try { await page.waitForSelector('text=Example Store', { timeout: 15000 }) }
catch { results.push('    ↳ audits page text: ' + (await page.locator('body').innerText()).slice(0, 300).replace(/\n/g, ' | ')) }
check('audit listed awaiting admin approval', (await page.locator('body').innerText()).includes('Pending admin approval'))
await shot('audits')

// ── other customer pages ───────────────────────────────────────────────────
await page.goto(BASE + '/dashboard/reports', { waitUntil: 'networkidle' })
await page.waitForSelector('h1', { timeout: 15000 })
check('reports page renders', (await page.locator('h1').first().innerText()).includes('Audit reports'))
await page.goto(BASE + '/dashboard/notifications', { waitUntil: 'networkidle' })
await page.waitForSelector('h1', { timeout: 15000 })
check('notifications page renders', (await page.locator('h1').first().innerText()).includes('notifications'))
await page.goto(BASE + '/dashboard/settings', { waitUntil: 'networkidle' })
await page.waitForSelector('h1', { timeout: 15000 })
check('profile page renders', (await page.locator('h1').first().innerText()).includes('Profile'))
// legacy /app paths redirect to /dashboard
await page.goto(BASE + '/app/profile', { waitUntil: 'networkidle' })
check('legacy /app/profile redirects to /dashboard/settings', page.url().includes('/dashboard/settings'))
await page.goto(BASE + '/app/audits', { waitUntil: 'networkidle' })
check('legacy /app/audits redirects to /dashboard/requests', page.url().includes('/dashboard/requests'))
await shot('profile')

// ── access control in the browser ──────────────────────────────────────────
await page.goto(BASE + '/admin', { waitUntil: 'networkidle' })
check('customer redirected away from admin', page.url().includes('/admin/login'))
await shot('admin-login-denied')

// ── mobile viewport ────────────────────────────────────────────────────────
const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
const mp = await mobile.newPage()
await mp.goto(BASE + '/', { waitUntil: 'networkidle' })
check('landing responsive on mobile', (await mp.locator('h1').first().innerText()).includes('Built to perform'))
await mp.screenshot({ path: path.join(SCREENSHOT_DIR, 'ui-mobile-landing.png') })
await mp.goto(BASE + '/dashboard', { waitUntil: 'networkidle' })
check('customer app redirects to login when signed out', mp.url().includes('/login'))
await mobile.close()

// ── admin console ──────────────────────────────────────────────────────────
if (ADMIN_PASSWORD) {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const ap = await adminCtx.newPage()
  await ap.goto(BASE + '/admin/login', { waitUntil: 'networkidle' })
  check('admin login page renders', (await ap.locator('body').innerText()).includes('Operations sign in'))
  await ap.screenshot({ path: path.join(SCREENSHOT_DIR, 'ui-admin-login.png') })
  await ap.locator('#email').fill(ADMIN_EMAIL)
  await ap.locator('#password').fill(ADMIN_PASSWORD)
  await ap.getByRole('button', { name: /^Sign in/ }).click()
  await ap.waitForURL('**/admin', { timeout: 15000 })
  await ap.waitForSelector('text=Admin Dashboard', { timeout: 15000 })
  check('admin dashboard loads', true)
  await ap.waitForFunction(() => {
    const body = document.body.innerText
    return body.includes('Pending Audit Requests') && body.includes('Example Store')
  }, null, { timeout: 15000 })
  check('admin dashboard shows pending audit request', (await ap.locator('body').innerText()).includes('Pending Audit Requests')
    && (await ap.locator('body').innerText()).includes('Example Store'))
  await ap.screenshot({ path: path.join(SCREENSHOT_DIR, 'ui-admin-dashboard.png') })
  await ap.goto(BASE + '/admin/enquiries', { waitUntil: 'networkidle' })
  check('admin enquiry queue lists customer request', (await ap.locator('body').innerText()).includes('Example Store'))
  await ap.screenshot({ path: path.join(SCREENSHOT_DIR, 'ui-admin-enquiries.png') })
  await ap.goto(BASE + '/admin/logs', { waitUntil: 'networkidle' })
  check('admin activity log renders', /Activity logs?/i.test(await ap.locator('body').innerText()))
  await ap.screenshot({ path: path.join(SCREENSHOT_DIR, 'ui-admin-logs.png') })
  await ap.goto(BASE + '/admin/customers', { waitUntil: 'networkidle' })
  check('admin customers lists new account', (await ap.locator('body').innerText()).includes(`ui-${rand}@example.com`))
  await ap.screenshot({ path: path.join(SCREENSHOT_DIR, 'ui-admin-customers.png') })
  await ap.goto(BASE + '/admin/emails', { waitUntil: 'networkidle' })
  check('admin email log renders', /Email (logs|delivery)/i.test(await ap.locator('body').innerText()))
  await ap.route('**/api/admin/reports/ui-share-fixture', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      report: {
        id: 'ui-share-fixture', approval_status: 'approved', url: 'https://example.com',
        website_name: 'Example Store', customer: 'Asha Rao', email: 'customer@example.com',
        findings: [], recommendations: [],
        mobile_scores: { performance: 80, accessibility: 90, best_practices: 90, seo: 90 },
        desktop_scores: { performance: 90, accessibility: 90, best_practices: 90, seo: 90 },
        mobile_overall: 88, desktop_overall: 90, overall: 89,
        audited_at: '2026-01-01T00:00:00.000Z', fetched_at: '2026-01-01T00:00:00.000Z',
      },
      enquiry: {
        id: 'ui-share-request', status: 'completed', url: 'https://example.com',
        website_name: 'Example Store', customer: 'Asha Rao', email: 'customer@example.com',
        customer_id: 'ui-share-customer', requested_at: '2026-01-01T00:00:00.000Z',
        internal_admin_notes: null, assigned_admin: null,
      },
      emails: [],
    }),
  }))
  let sentViaProvider = false
  await ap.route('**/api/v1/admin/reports/ui-share-fixture/send', (route) => {
    sentViaProvider = true
    return route.abort()
  })
  await ap.route('**/api/v1/admin/reports/ui-share-fixture/pdf', (route) => route.fulfill({
    status: 200,
    contentType: 'application/pdf',
    body: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF'),
  }))
  await ap.goto(`${BASE}/admin/reports/ui-share-fixture`, { waitUntil: 'networkidle' })
  await ap.getByRole('button', { name: 'Send Report' }).click()
  await ap.waitForSelector('text=Email draft prepared — awaiting manual sending', { timeout: 10000 })
  await ap.waitForSelector('text=PDF ready', { timeout: 10000 })
  const mailto = await ap.getByRole('link', { name: /Open Email App/i }).getAttribute('href') || ''
  const decodedMailto = decodeURIComponent(mailto)
  const hasCopyEmail = await ap.getByRole('button', { name: 'Copy Email', exact: true }).isVisible()
  const hasDownloadPdf = await ap.getByRole('button', { name: /Download PDF/i }).isVisible()
  check('manual report sharing opens an email-app draft with the authenticated report URL and awaits manual sending',
    !sentViaProvider
      && hasCopyEmail
      && hasDownloadPdf
      && mailto.startsWith('mailto:customer%40example.com?')
      && decodedMailto.includes(new URL('/dashboard/reports/ui-share-fixture', BASE).toString())
      && decodedMailto.includes('Your Website Audit Report — Inspectra Technologies')
      && decodedMailto.includes('reviewed and approved by Inspectra Technologies'))
  await adminCtx.close()
} else {
  results.push('  ! admin checks skipped (no operator password available)')
}

// ── console hygiene ────────────────────────────────────────────────────────
const meaningful = consoleErrors.filter((e) => !/favicon|Download the React DevTools|Failed to load resource: the server responded with a status of 40[13]/i.test(e))
check('no unexpected browser console errors', meaningful.length === 0, meaningful.slice(0, 3).join(' | '))

await browser.close()
console.log(results.join('\n'))
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
