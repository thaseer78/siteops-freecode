#!/usr/bin/env node
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inspectra-theme-test-'))
process.env.DB_DRIVER = 'sqlite'
process.env.DATABASE_URL = ''
process.env.DATA_DIR = tmpDir
process.env.SESSION_SECRET = 'theme-test-secret'
process.env.ADMIN_EMAIL = 'admin-theme@example.com'
process.env.ADMIN_PASSWORD = 'AdminThemePass123!'
process.env.REQUIRE_EMAIL_VERIFICATION = 'false'
process.env.NODE_ENV = 'production'
process.env.APP_URL = 'http://127.0.0.1:3945'
process.env.PORT = '3945'
process.env.API_PORT = '3945'

await import('../server/index.mjs')
const BASE = 'http://127.0.0.1:3945'
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`${BASE}/api/health`)
    if (r.ok) break
  } catch {}
  await new Promise((r) => setTimeout(r, 150))
}

const custEmail = `theme-cust-${Date.now()}@example.com`
const custPass = 'ThemePass1234'
const regRes = await fetch(`${BASE}/api/auth/register`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ full_name: 'Kiran Nair', email: custEmail, password: custPass }),
})
assert.equal(regRes.status, 201)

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
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } })
  const page = await ctx.newPage()
  const consoleErrors = []
  page.on('pageerror', (e) => consoleErrors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|fonts\.g|ERR_NAME_NOT_RESOLVED|401/i.test(m.text())) {
      consoleErrors.push(m.text())
    }
  })

  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.locator('#email').fill(custEmail)
  await page.locator('#password').fill(custPass)
  await page.getByRole('button', { name: /^Sign in/ }).click()
  await page.waitForURL('**/dashboard', { timeout: 15000 })
  await page.waitForSelector('text=Welcome back', { timeout: 15000 })

  await test('customer dashboard defaults to dark mode with obsidian surface', async () => {
    const info = await page.evaluate(() => {
      const shell = document.querySelector('.customer-shell')
      const card = document.querySelector('.card')
      const h1 = document.querySelector('h1')
      return {
        theme: shell?.getAttribute('data-theme'),
        bg: getComputedStyle(shell).backgroundColor,
        cardBg: getComputedStyle(card).backgroundColor,
        h1Color: getComputedStyle(h1).color,
        darkPressed: document.querySelector('button[aria-label="Dark mode"]')?.getAttribute('aria-pressed'),
        lightPressed: document.querySelector('button[aria-label="Light mode"]')?.getAttribute('aria-pressed'),
      }
    })
    assert.equal(info.theme, 'dark')
    assert.equal(info.bg, 'rgb(6, 13, 26)')
    assert.equal(info.darkPressed, 'true')
    assert.equal(info.lightPressed, 'false')
    assert.equal(info.h1Color, 'rgb(248, 250, 252)')
  })

  await test('switching to light mode updates immediately and persists across all customer pages and reload', async () => {
    await page.getByRole('button', { name: 'Light mode' }).click()
    await page.waitForTimeout(350)

    const lightDash = await page.evaluate(() => {
      const shell = document.querySelector('.customer-shell')
      const card = document.querySelector('.card')
      const h1 = document.querySelector('h1')
      return {
        theme: shell?.getAttribute('data-theme'),
        stored: localStorage.getItem('inspectra.customer.theme'),
        bg: getComputedStyle(shell).backgroundColor,
        cardBg: getComputedStyle(card).backgroundColor,
        h1Color: getComputedStyle(h1).color,
        lightPressed: document.querySelector('button[aria-label="Light mode"]')?.getAttribute('aria-pressed'),
      }
    })
    assert.equal(lightDash.theme, 'light')
    assert.equal(lightDash.stored, 'light')
    assert.equal(lightDash.bg, 'rgb(250, 249, 246)') // #FAF9F6 warm off-white
    assert.equal(lightDash.cardBg, 'rgb(255, 255, 255)') // #FFFFFF clean white card
    assert.equal(lightDash.h1Color, 'rgb(24, 24, 27)') // #18181B dark charcoal
    assert.equal(lightDash.lightPressed, 'true')

    for (const route of [
      '/dashboard/websites',
      '/dashboard/requests',
      '/dashboard/reports',
      '/dashboard/notifications',
      '/dashboard/settings',
    ]) {
      await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' })
      const state = await page.evaluate(() => {
        const shell = document.querySelector('.customer-shell')
        const h1 = document.querySelector('h1')
        return {
          theme: shell?.getAttribute('data-theme'),
          bg: getComputedStyle(shell).backgroundColor,
          h1Color: getComputedStyle(h1).color,
        }
      })
      assert.equal(state.theme, 'light', `${route} should preserve light mode`)
      assert.equal(state.bg, 'rgb(250, 249, 246)', `${route} should use warm off-white bg`)
      assert.equal(state.h1Color, 'rgb(24, 24, 27)', `${route} should use dark charcoal text`)
    }

    await page.reload({ waitUntil: 'networkidle' })
    assert.equal(await page.locator('.customer-shell').getAttribute('data-theme'), 'light')
  })

  await test('theme toggle works on mobile viewport without horizontal overflow', async () => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto(`${BASE}/dashboard`, { waitUntil: 'networkidle' })
    assert.equal(await page.locator('.customer-shell').getAttribute('data-theme'), 'light')
    await page.getByRole('button', { name: 'Dark mode' }).click()
    await page.waitForTimeout(150)
    const mob = await page.evaluate(() => ({
      theme: document.querySelector('.customer-shell')?.getAttribute('data-theme'),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      lightVisible: !!document.querySelector('button[aria-label="Light mode"]'),
      darkVisible: !!document.querySelector('button[aria-label="Dark mode"]'),
    }))
    assert.equal(mob.theme, 'dark')
    assert.equal(mob.overflowX, false)
    assert.equal(mob.lightVisible && mob.darkVisible, true)
  })

  await test('admin and public pages remain unaffected by customer theme setting', async () => {
    await page.setViewportSize({ width: 1360, height: 900 })
    await page.evaluate(() => localStorage.setItem('inspectra.customer.theme', 'light'))
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
    const pub = await page.evaluate(() => ({
      hasCustomerShell: !!document.querySelector('.customer-shell'),
      hasAurora: !!document.querySelector('#bg'),
    }))
    assert.equal(pub.hasCustomerShell, false)
    assert.equal(pub.hasAurora, true)

    const adminCtx = await browser.newContext({ viewport: { width: 1360, height: 900 } })
    const ap = await adminCtx.newPage()
    await ap.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle' })
    await ap.locator('#email').fill('admin-theme@example.com')
    await ap.locator('#password').fill('AdminThemePass123!')
    await ap.getByRole('button', { name: /^Sign in/ }).click()
    await ap.waitForURL('**/admin', { timeout: 15000 })
    const adm = await ap.evaluate(() => ({
      hasCustomerShell: !!document.querySelector('.customer-shell'),
      theme: document.querySelector('[data-theme="light"]')?.getAttribute('data-theme'),
      bg: getComputedStyle(document.querySelector('[data-theme="light"]')).backgroundColor,
    }))
    assert.equal(adm.hasCustomerShell, false)
    assert.equal(adm.theme, 'light')
    assert.equal(adm.bg, 'rgb(244, 248, 253)')
    await adminCtx.close()
  })

  await test('no unexpected console errors during theme switching and navigation', async () => {
    assert.equal(consoleErrors.length, 0, consoleErrors.join(' | '))
  })

  await ctx.close()
} finally {
  await browser.close()
  console.log(`\nCustomer theme tests: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
