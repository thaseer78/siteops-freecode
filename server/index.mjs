import express from 'express'
import cookieParser from 'cookie-parser'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bootstrapAdmin, userFromRequest, COOKIE } from './auth.mjs'
import { initDb, healthCheckDb, closeDb, dbDriver } from './db.mjs'
import { router as authRouter } from './routes/auth.mjs'
import { router as customerRouter, recoverStaleAuditRequests, startAuditRecovery } from './routes/customer.mjs'
import { router as adminRouter } from './routes/admin.mjs'
import { mailConfigured, senderEmail, sandboxNotice } from './mail.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const API_PORT = Number(process.env.API_PORT || 8787)
const WEB_PORT = Number(process.env.PORT || 3000)
const DIST = path.join(ROOT, 'dist')

await initDb()
await bootstrapAdmin()
await recoverStaleAuditRequests()
startAuditRecovery()

export const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  )
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }
  next()
})
app.use(express.json({ limit: '256kb' }))
app.use(cookieParser())

/* Same-origin guard for state-changing requests (CSRF defence for cookie auth).
   Compares hostnames only, and honours the forwarded host set by a proxy/tunnel.
   Bearer-token requests from the mobile app carry no cookie, so they are exempt. */
app.use(['/api', '/api/v1'], (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  const header = req.get('authorization') || ''
  if (header.startsWith('Bearer ')) return next()
  const origin = req.get('origin') || req.get('referer')
  if (!origin) {
    if (req.cookies?.[COOKIE]) {
      return res.status(403).json({ error: 'Request blocked: missing origin header.' })
    }
    return next() // unauthenticated or non-cookie API clients
  }
  try {
    const originHost = new URL(origin).hostname.toLowerCase()
    const hosts = new Set(
      [req.get('host'), req.get('x-forwarded-host')]
        .filter(Boolean)
        .map((h) => String(h).split(':')[0].toLowerCase()),
    )
    if (process.env.APP_URL) {
      try { hosts.add(new URL(process.env.APP_URL).hostname.toLowerCase()) } catch { /* ignore invalid APP_URL */ }
    }
    if (process.env.NODE_ENV !== 'production') {
      hosts.add('localhost')
      hosts.add('127.0.0.1')
    }
    if (!hosts.has(originHost)) {
      return res.status(403).json({ error: 'Request blocked: cross-origin request rejected.' })
    }
  } catch {
    return res.status(403).json({ error: 'Request blocked: invalid origin.' })
  }
  next()
})

/* Lightweight per-IP ceiling on the whole API. */
const ipHits = new Map()
app.use(['/api', '/api/v1'], (req, res, next) => {
  const now = Date.now()
  const key = req.ip
  const e = ipHits.get(key)
  if (!e || e.reset < now) ipHits.set(key, { n: 1, reset: now + 60_000 })
  else if (++e.n > 600) return res.status(429).json({ error: 'Too many requests. Slow down.' })
  next()
})

app.use(async (req, _res, next) => {
  try {
    req.user = await userFromRequest(req)
    next()
  } catch (err) {
    next(err)
  }
})

const health = async (_req, res) => {
  const db = await healthCheckDb()
  res.status(db.ok ? 200 : 503).json({
    ok: db.ok,
    status: db.ok ? 'ok' : 'degraded',
    service: 'inspectra-api',
    db: db.ok ? 'connected' : 'unavailable',
    time: new Date().toISOString(),
  })
}
app.get('/api/health', health)
app.get('/api/v1/health', health)

/* One application behind two mounts: /api is the original surface, /api/v1 is the
   versioned one the spec calls for. Both behave identically.

   The versioned mount is registered first. The unversioned mount then skips any
   /v1 path, because otherwise the customer router's requireAuth would answer
   /api/v1/auth/login with 401 before the auth router is reached. Auth and admin
   routers are mounted under their own prefixes so they are never auth-gated. */
const skipV1 = (req, _res, next) => {
  if (req.path === '/v1' || req.path.startsWith('/v1/')) return next()
  next()
}

app.use('/api/v1/auth', authRouter)
app.use('/api/v1/admin', adminRouter)
app.use('/api/v1', customerRouter)
app.use('/api/v1', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }))

app.use('/api/auth', authRouter)
app.use('/api/admin', adminRouter)
app.use('/api', skipV1, customerRouter)
app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }))

app.use((err, _req, res, _next) => {
  console.error('[api error]', err)
  res.status(err.status || 500).json({ error: err.expose ? err.message : err.status === 413 ? 'Request too large.' : 'Something went wrong. Please try again.' })
})

/* Static web app (production build) or redirect to Vite in development. */
const staticDist = express.static(DIST)
function serveSpa(req, res, next) {
  if (fs.existsSync(path.join(DIST, 'index.html'))) {
    return staticDist(req, res, () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next()
      return res.sendFile(path.join(DIST, 'index.html'))
    })
  }
  if (req.path === '/') return res.redirect(`http://localhost:${WEB_PORT}/`)
  res.status(404).send(`<!doctype html><body style="font-family:system-ui;padding:40px;line-height:1.6">
    <h2>Inspectra Technologies API is running</h2><p>The web app is served by Vite in development.</p>
    <p>Open <a href="http://localhost:${WEB_PORT}/">http://localhost:${WEB_PORT}/</a>, or run <code>npm run build</code> and restart to serve the built app from this port.</p></body>`)
}
app.use(serveSpa)

const serveWeb = process.env.NODE_ENV === 'production' || process.env.SERVE_WEB === '1'
if (serveWeb) {
  const explicitApiPort = process.env.API_PORT ? Number(process.env.API_PORT) : null
  app.listen(WEB_PORT, '0.0.0.0', () => {
    console.log(`[inspectra] web + API listening on http://0.0.0.0:${WEB_PORT}`)
  })
  if (explicitApiPort && explicitApiPort !== WEB_PORT) {
    app.listen(explicitApiPort, '0.0.0.0', () => {
      console.log(`[inspectra] API listening on http://0.0.0.0:${explicitApiPort}`)
    })
  }
} else {
  app.listen(API_PORT, '0.0.0.0', () => {
    console.log(`[inspectra] API listening on http://0.0.0.0:${API_PORT}`)
  })
}

const shutdown = async () => {
  await closeDb()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
