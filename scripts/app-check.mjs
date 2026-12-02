import { chromium } from 'playwright-core'
import fs from 'node:fs'
const BASE = process.env.WEB_BASE || 'http://127.0.0.1:3000'
const API = 'http://127.0.0.1:8787'
let pass = 0, fail = 0
const ok = (n, c, e = '') => { if (c) { pass++; console.log('  ✓', n) } else { fail++; console.log('  ✗', n, e) } }
const rgb = (s) => s.match(/\d+/g)?.slice(0,3).map(Number) || []
const near = (s, [r,g,b], t = 14) => { const c = rgb(s); return c.length === 3 && Math.abs(c[0]-r)<=t && Math.abs(c[1]-g)<=t && Math.abs(c[2]-b)<=t }
const dark = (s) => { const c = rgb(s); return c.length === 3 && (0.299*c[0]+0.587*c[1]+0.114*c[2]) < 62 }
const light = (s) => { const c = rgb(s); return c.length === 3 && (0.299*c[0]+0.587*c[1]+0.114*c[2]) > 235 }

const b = await chromium.launch({ args: ['--no-sandbox'], ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) })

/* ── Auth pages ── */
const ac = await b.newContext({ viewport: { width: 1440, height: 1000 } })
const ap = await ac.newPage()
for (const [path, label] of [['/login','login'],['/register','register'],['/verify-email','verify'],['/forgot-password','forgot'],['/admin/login','admin-login']]) {
  await ap.goto(BASE + path, { waitUntil: 'networkidle' })
  const info = await ap.evaluate(() => {
    const shell = document.querySelector('[data-theme="light"]')
    const card = [...document.querySelectorAll('.rounded-xl')].find(e => getComputedStyle(e).backgroundColor === 'rgb(255, 255, 255)')
    const input = document.querySelector('input.input, input#email')
    const btn = [...document.querySelectorAll('button')].find(x => /Sign in|Continue|Send|Create/i.test(x.textContent))
    return {
      bg: shell ? getComputedStyle(shell).backgroundColor : 'none',
      cardBg: card ? getComputedStyle(card).backgroundColor : 'none',
      cardBorder: card ? getComputedStyle(card).borderColor : 'none',
      inputBg: input ? getComputedStyle(input).backgroundColor : 'none',
      inputFocusRing: input ? getComputedStyle(input).getPropertyValue('--tw-ring-color') : '',
      btnBg: btn ? getComputedStyle(btn).backgroundColor : 'none',
      hasLogo: !!document.querySelector('svg'),
    }
  })
  ok(`${label}: ice-white background`, light(info.bg), info.bg)
  ok(`${label}: crisp white card`, rgb(info.cardBg).length===3 && light(info.cardBg), info.cardBg)
  ok(`${label}: electric-blue submit button`, info.btnBg === 'none' || near(info.btnBg, [37,99,235], 20), info.btnBg)
  if (label === 'login') {
    ok('login: crisp input surface', light(info.inputBg) || info.inputBg === 'none', info.inputBg)
    ok('login: logo present', info.hasLogo)
  }
}
await ac.close()

/* ── Customer dark shell ── */
const email = `app-${Date.now()}@example.com`
const reg = await fetch(API + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ full_name: 'App Check', email, password: 'GoodPass1234' }) }).then(r => r.json())
await fetch(API + '/api/auth/verify-email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: new URL(reg.dev_verification_url).searchParams.get('token') }) })
const login = await fetch(API + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'GoodPass1234' }) })
const cookie = (login.headers.getSetCookie() || []).map(c => c.split(';')[0]).find(c => c.startsWith('siteops_session='))
const h = { 'content-type': 'application/json', cookie }
await fetch(API + '/api/websites', { method: 'POST', headers: h, body: JSON.stringify({ display_name: 'Kaveri Crafts', url: 'example.com' }) })

const cc = await b.newContext({ viewport: { width: 1440, height: 1000 } })
await cc.addCookies([{ name: 'siteops_session', value: cookie.split('=')[1], domain: '127.0.0.1', path: '/' }])
const cp = await cc.newPage()

// sidebar nav labels
await cp.goto(BASE + '/dashboard', { waitUntil: 'networkidle' })
await cp.waitForTimeout(1200)
const side = await cp.evaluate(() => {
  const shell = document.querySelector('[data-theme="dark"]')
  const aside = shell.querySelector('aside')
  const active = aside.querySelector('.nav-link-active')
  const links = [...aside.querySelectorAll('nav a')].map(a => a.textContent.trim())
  return {
    pageBg: getComputedStyle(shell).backgroundColor,
    asideBg: getComputedStyle(aside).backgroundColor,
    asideBorder: getComputedStyle(aside).borderRightColor,
    activeBg: active ? getComputedStyle(active).backgroundImage : 'none',
    activeColor: active ? getComputedStyle(active).color : 'none',
    links,
    logoutLast: /\bLogout\b/i.test(aside.innerText),
    avatar: (() => { const a = [...shell.querySelectorAll('header .rounded-full, header .rounded-lg')].find(e => /gradient/.test(getComputedStyle(e).backgroundImage) || getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)'); return a ? (getComputedStyle(a).backgroundImage !== 'none' ? getComputedStyle(a).backgroundImage : getComputedStyle(a).backgroundColor) : 'none' })(),
  }
})
ok('customer page bg is #060D1A', near(side.pageBg, [6,13,26], 6), side.pageBg)
ok('sidebar on #0C172B', near(side.asideBg, [12,23,43], 8), side.asideBg)
ok('sidebar hairline ice-blue', /56, 189, 248/.test(side.asideBorder), side.asideBorder)
ok('active nav pill is blue gradient', /gradient/.test(side.activeBg), side.activeBg)
ok('nav has spec labels', ['Dashboard','My websites','Audit requests','Reports','Notifications'].every(l => side.links.some(x => x.includes(l))), side.links.join(','))
ok('logout at sidebar bottom', side.logoutLast)
ok('avatar uses brand accent', side.avatar !== 'none', side.avatar)

const kpis = await cp.evaluate(() => {
  const labels = [...document.querySelectorAll('.card')].map(c => c.innerText.split('\n')[0])
  const kpis = ['TOTAL WEBSITES','AUDIT REQUESTS','REPORTS READY','AVG SCORE'].filter(l => document.body.innerText.toUpperCase().includes(l))
  return { labels, kpis, chart: !!document.querySelector('svg[aria-label="Website health trend"]'), greeting: /Welcome back,/.test(document.body.innerText) }
})
ok('four KPI cards', kpis.kpis.length === 4, kpis.labels.join('|'))
ok('greeting header present', kpis.greeting)
await cp.goto(BASE + '/dashboard/reports', { waitUntil: 'networkidle' })
await cp.waitForTimeout(600)
const reportBg = await cp.evaluate(() => {
  const c = document.querySelector('.card')
  return { cardBg: getComputedStyle(c).backgroundColor, cardBorder: getComputedStyle(c).borderColor }
})
ok('customer cards on dark elevated surface', near(reportBg.cardBg, [12,23,43], 8), reportBg.cardBg)
ok('customer card border ice-blue hairline', /56, 189, 248/.test(reportBg.cardBorder), reportBg.cardBorder)
await cc.close()

/* ── Admin light shell ── */
const cred = fs.readFileSync('data/admin-credentials.txt', 'utf8')
const aEmail = cred.match(/^email:\s*(.+)$/m)[1].trim()
const aPass = cred.match(/^password:\s*(.+)$/m)[1].trim()
const lc = await b.newContext({ viewport: { width: 1440, height: 1000 } })
const lp = await lc.newPage()
await lp.goto(BASE + '/admin/login', { waitUntil: 'networkidle' })
await lp.locator('#email').fill(aEmail)
await lp.locator('#password').fill(aPass)
await lp.getByRole('button', { name: /^Sign in/ }).click()
await lp.waitForURL('**/admin', { timeout: 20000 })
await lp.waitForTimeout(1500)
const adm = await lp.evaluate(() => {
  const shell = document.querySelector('[data-theme="light"]')
  const aside = shell.querySelector('aside')
  const active = aside.querySelector('.nav-link-active')
  const card = shell.querySelector('.card')
  return {
    pageBg: getComputedStyle(shell).backgroundColor,
    asideBg: getComputedStyle(aside).backgroundColor,
    asideBorder: getComputedStyle(aside).borderRightColor,
    activeBg: getComputedStyle(active).backgroundColor,
    activeColor: getComputedStyle(active).color,
    cardBg: getComputedStyle(card).backgroundColor,
    cardBorder: getComputedStyle(card).borderColor,
    links: [...aside.querySelectorAll('nav a')].map(a => a.textContent.trim()),
    badge: /Admin|Operations/i.test(shell.querySelector('header').innerText),
    sendCard: /Send (Report|Email)/i.test(shell.innerText),
    table: !!shell.querySelector('table'),
    h1: shell.querySelector('h1')?.innerText.trim(),
  }
})
ok('admin page bg #F4F8FD', near(adm.pageBg, [244,248,253], 6), adm.pageBg)
ok('admin sidebar white', light(adm.asideBg), adm.asideBg)
ok('admin sidebar border #D5E0F0', near(adm.asideBorder, [213,224,240], 8), adm.asideBorder)
ok('admin active pill #DBEAFE', near(adm.activeBg, [219,234,254], 10), adm.activeBg)
ok('admin active text #1E40AF', near(adm.activeColor, [30,64,175], 20), adm.activeColor)
ok('admin cards white with crisp border', light(adm.cardBg) && near(adm.cardBorder, [213,224,240], 8), `${adm.cardBg} / ${adm.cardBorder}`)
ok('admin nav labels match spec', ['Dashboard','Customers','Audit requests','Reports','Email logs','Activity logs'].every(l => adm.links.some(x => x.includes(l))), adm.links.join(','))
ok('admin header has Operations/Admin badge', adm.badge)
ok('admin dashboard titled Admin Dashboard', adm.h1 === 'Admin Dashboard', adm.h1)
ok('Send Report card present', adm.sendCard)
ok('recent requests table present', adm.table)
await lc.close()
await b.close()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
