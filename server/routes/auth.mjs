import express from 'express'
import { one, run, id, audit } from '../db.mjs'
import {
  hashPassword, verifyPassword, upgradePassword, passwordProblem, createSession, destroySession,
  revokeAllSessions, issueToken, consumeToken, limiter, safeJson, bearerToken, emailVerificationRequired,
} from '../auth.mjs'
import { sendMail, templates, mailConfigured, baseUrl, sandboxNotice } from '../mail.mjs'
import { notify } from '../notify.mjs'

export const router = express.Router()
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
/* Absolute links must use the origin the user is actually on, otherwise the
   session cookie lands on a different host. APP_URL wins only when explicitly set. */
const appOrigin = (req) => (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')
const emailLimit = limiter(12, 60_000, (r) => r.ip)
const resendTargetLimit = limiter(3, 60_000, (r) => norm(r.body?.email) || r.ip)
const norm = (s) => String(s || '').trim().toLowerCase()
export const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e) && e.length <= 254

export function publicUser(u) {
  return {
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    company: u.company,
    company_name: u.company_name || u.company,
    phone: u.phone,
    role: u.role,
    status: u.status,
    email_verified: !!u.email_verified_at,
    email_verified_at: u.email_verified_at,
    notification_prefs: safeJson(u.notification_prefs, {}),
    notification_preferences: safeJson(u.notification_preferences, {}),
    created_at: u.created_at,
  }
}

/** Dev convenience: without a mail provider the link is surfaced so the flow can
 *  be exercised. Never returned in production. */
const devLinkAllowed = () => !mailConfigured() && process.env.NODE_ENV !== 'production'

/* Registration — always creates a customer. Role can never be supplied by a client. */
router.post('/register', emailLimit, wrap(async (req, res) => {
  const { full_name, email, password } = req.body || {}
  const name = String(full_name || '').trim()
  const mail = norm(email)
  const company = String(req.body?.company_name || req.body?.company || '').slice(0, 120) || null
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Please enter your full name.' })
  if (!validEmail(mail)) return res.status(400).json({ error: 'Enter a valid email address.' })
  const pwErr = passwordProblem(password)
  if (pwErr) return res.status(400).json({ error: pwErr })
  if (await one('SELECT id FROM users WHERE email = ?', mail)) {
    return res.status(409).json({ error: 'An account with this email already exists. Try signing in instead.' })
  }
  const userId = id()
  await run(
    `INSERT INTO users (id, email, password_hash, full_name, company, company_name, role,
       notification_preferences)
     VALUES (?,?,?,?,?,?, 'customer', '{"email_updates":true,"in_app_alerts":true}')`,
    userId, mail, hashPassword(password), name, company, company,
  )
  const user = await one('SELECT * FROM users WHERE id = ?', userId)
  const requireVerify = emailVerificationRequired()
  if (!requireVerify) {
    await notify(user, {
      type: 'account', title: 'Welcome to Inspectra Technologies',
      body: 'Your account is active and ready to use. Add your first website to request an audit.',
      link: '/dashboard/websites',
    })
    await audit({ id: userId, email: mail, role: 'customer' }, 'USER_REGISTERED', 'users', userId, { immediate_activation: true }, req.ip)
    return res.status(201).json({
      ok: true,
      message: 'Account created and ready to use. You can sign in right away.',
      email: mail,
      user: publicUser(user),
      email_verified: false,
      email_verification_required: false,
      email_delivery: 'skipped',
    })
  }
  const token = await issueToken(userId, 'verify', 24)
  const link = `${appOrigin(req)}/verify-email?token=${token}`
  const mailRes = await sendMail({ to: mail, ...templates.verify(name.split(' ')[0], link), userId, sentBy: userId })
  await notify(user, {
    type: 'account', title: 'Welcome to Inspectra Technologies',
    body: 'Verify your email address, then add your first website to request an audit.',
    link: '/dashboard/websites',
  })
  await audit({ id: userId, email: mail, role: 'customer' }, 'USER_REGISTERED', 'users', userId, {}, req.ip)
  res.status(201).json({
    ok: true,
    message: mailRes.ok
      ? 'Account created. Verification email sent — check your inbox or spam folder.'
      : mailConfigured()
        ? 'Account created, but the verification email could not be sent right now. Use Resend Verification to try again.'
        : 'Account created. Email delivery is not configured on this deployment.',
    email: mail,
    email_verified: false,
    email_verification_required: true,
    email_delivery: mailRes.ok ? 'accepted' : (mailConfigured() ? 'failed' : 'not_configured'),
    email_error: !mailRes.ok && mailConfigured() ? mailRes.userError : undefined,
    dev_verification_url: devLinkAllowed() ? link : undefined,
    sandbox_notice: mailConfigured() ? sandboxNotice().message : null,
  })
}))

router.post('/login', emailLimit, wrap(async (req, res) => {
  const mail = norm(req.body?.email)
  const password = String(req.body?.password || '')
  const user = await one('SELECT * FROM users WHERE email = ?', mail)
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Email or password is incorrect.' })
  }
  if (user.status !== 'active') {
    return res.status(403).json({ error: 'This account is suspended. Contact inspectratechnologies@gmail.com.' })
  }
  if (!user.email_verified_at && (user.role !== 'customer' || emailVerificationRequired())) {
    return res.status(403).json({ error: 'Please verify your email address before signing in.', code: 'email_unverified' })
  }
  await upgradePassword(user.id, password, user.password_hash)
  const token = await createSession(res, user, req)
  await audit(user, 'USER_LOGIN', 'users', user.id, {}, req.ip)
  // session_token is for mobile/API clients only; browsers use the httpOnly cookie.
  res.json({ user: publicUser(user), session_token: token, email_verification_required: emailVerificationRequired() })
}))

router.post('/admin/login', emailLimit, wrap(async (req, res) => {
  const mail = norm(req.body?.email)
  const password = String(req.body?.password || '')
  const user = await one('SELECT * FROM users WHERE email = ?', mail)
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Email or password is incorrect.' })
  }
  if (user.role !== 'admin' && user.role !== 'super_admin') {
    await audit({ id: user.id, email: user.email, role: user.role }, 'ADMIN_LOGIN_DENIED', 'users', user.id,
      { reason: 'insufficient_role', attempted_role: user.role }, req.ip)
    return res.status(403).json({ error: 'This account does not have administrator access.' })
  }
  if (user.status !== 'active') return res.status(403).json({ error: 'This account is suspended.' })
  if (!user.email_verified_at) return res.status(403).json({ error: 'Verify your email before signing in.', code: 'email_unverified' })
  await upgradePassword(user.id, password, user.password_hash)
  const token = await createSession(res, user, req)
  await audit(user, 'ADMIN_LOGIN', 'users', user.id, {}, req.ip)
  res.json({ user: publicUser(user), session_token: token })
}))

router.post('/logout', wrap(async (req, res) => {
  await destroySession(req, res)
  res.json({ ok: true })
}))

router.get('/me', (req, res) => {
  res.json({ user: req.user ? publicUser(req.user) : null, email_verification_required: emailVerificationRequired() })
})

router.post('/verify-email', wrap(async (req, res) => {
  const user = await consumeToken(String(req.body?.token || ''), 'verify')
  if (!user) return res.status(400).json({ error: 'This verification link is invalid or has expired. Request a new one.' })
  await run(`UPDATE users SET email_verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, user.id)
  await notify(user, { type: 'account', title: 'Email verified', body: 'Your Inspectra Technologies account is fully active.', link: '/dashboard' })
  sendMail({ to: user.email, ...templates.welcome(user.full_name.split(' ')[0], baseUrl(req)), userId: user.id })
  await audit(user, 'EMAIL_VERIFIED', 'users', user.id, {}, req.ip)
  res.json({ ok: true, message: 'Email verified. You can now sign in.' })
}))

router.post('/resend-verification', emailLimit, resendTargetLimit, wrap(async (req, res) => {
  const mail = norm(req.body?.email)
  if (!validEmail(mail)) return res.status(400).json({ error: 'Enter a valid email address.' })
  if (!mailConfigured() && !devLinkAllowed()) {
    console.warn('[auth] resend-verification blocked: email delivery is not configured')
    return res.status(503).json({
      error: 'Email delivery is not configured on this server. Please contact support.',
      code: 'email_not_configured',
    })
  }
  console.info('[auth] resend-verification requested', { domain: mail.split('@')[1] || 'unknown' })
  const user = await one('SELECT * FROM users WHERE email = ?', mail)
  // Same generic response whether or not the account exists or is already verified.
  if (user && !user.email_verified_at) {
    const token = await issueToken(user.id, 'verify', 24)
    const link = `${appOrigin(req)}/verify-email?token=${token}`
    const mailRes = await sendMail({ to: mail, ...templates.verify(user.full_name.split(' ')[0], link), userId: user.id })
    if (devLinkAllowed()) {
      return res.json({
        ok: true,
        email_delivery: 'not_configured',
        message: 'Email delivery is not configured on this development server. Use the verification link below.',
        dev_verification_url: link,
      })
    }
    if (!mailRes.ok) {
      const status = mailRes.httpStatus === 429 ? 429 : (mailRes.httpStatus === 503 ? 503 : 502)
      return res.status(status).json({
        error: mailRes.userError || 'Could not send verification email. Please try again later.',
        code: 'email_send_failed',
        email_delivery: 'failed',
        sandbox: !!mailRes.sandbox,
      })
    }
    return res.json({
      ok: true,
      email_delivery: 'accepted',
      message: 'Verification email sent. Resend accepted the request — check your inbox or spam folder.',
      sandbox_notice: sandboxNotice().message,
    })
  }
  res.json({ ok: true, message: 'If an unverified account exists for that address, a verification email has been sent.' })
}))

router.post('/forgot-password', emailLimit, wrap(async (req, res) => {
  const mail = norm(req.body?.email)
  if (!validEmail(mail)) return res.status(400).json({ error: 'Enter a valid email address.' })
  const user = await one('SELECT * FROM users WHERE email = ?', mail)
  let devLink
  if (user) {
    const token = await issueToken(user.id, 'reset', 1)
    const link = `${appOrigin(req)}/reset-password?token=${token}`
    await sendMail({ to: mail, ...templates.reset(user.full_name.split(' ')[0], link), userId: user.id })
    await audit({ id: user.id, email: mail, role: user.role }, 'PASSWORD_RESET_REQUESTED', 'users', user.id, {}, req.ip)
    if (devLinkAllowed()) devLink = link
  }
  // Identical wording whether or not the account exists.
  res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent.', dev_reset_url: devLink })
}))

router.post('/reset-password', emailLimit, wrap(async (req, res) => {
  const { token, password } = req.body || {}
  const pwErr = passwordProblem(password)
  if (pwErr) return res.status(400).json({ error: pwErr })
  const user = await consumeToken(String(token || ''), 'reset')
  if (!user) return res.status(400).json({ error: 'This reset link is invalid or has expired.' })
  await run(`UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, hashPassword(password), user.id)
  await revokeAllSessions(user.id)
  await audit(user, 'PASSWORD_RESET', 'users', user.id, {}, req.ip)
  res.json({ ok: true, message: 'Password updated. Sign in with your new password.' })
}))

/* ── authenticated account actions ─────────────────────────────────────── */
router.post('/change-password', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' })
  const { current_password, password } = req.body || {}
  const row = await one('SELECT password_hash FROM users WHERE id = ?', req.user.id)
  if (!verifyPassword(String(current_password || ''), row.password_hash)) {
    return res.status(400).json({ error: 'Current password is incorrect.' })
  }
  const pwErr = passwordProblem(password)
  if (pwErr) return res.status(400).json({ error: pwErr })
  await run(`UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, hashPassword(password), req.user.id)
  await revokeAllSessions(req.user.id)
  await destroySession(req, res)
  await audit(req.user, 'PASSWORD_CHANGED', 'users', req.user.id, {}, req.ip)
  await sendMail({
    to: req.user.email,
    ...templates.passwordChanged(req.user.full_name.split(' ')[0], appOrigin(req)),
    userId: req.user.id,
  })
  res.json({ ok: true, message: 'Password changed. Please sign in again.', signed_out: true })
}))

router.patch(['/profile', '/account'], wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' })
  const name = String(req.body?.full_name || '').trim()
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Please enter your full name.' })
  const company = String(req.body?.company_name ?? req.body?.company ?? '').slice(0, 120) || null
  const phone = String(req.body?.phone ?? '').slice(0, 30) || null
  await run(
    `UPDATE users SET full_name = ?, company = ?, company_name = ?, phone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    name, company, company, phone, req.user.id,
  )
  await audit(req.user, 'PROFILE_UPDATED', 'users', req.user.id, {}, req.ip)
  res.json({ user: publicUser(await one('SELECT * FROM users WHERE id = ?', req.user.id)) })
}))

router.patch('/preferences', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' })
  const body = req.body || {}
  // Spec-shaped preferences (email_updates / in_app_alerts) and the legacy
  // email_reports / email_audits / push keys both work.
  const current = await one('SELECT notification_preferences, notification_prefs FROM users WHERE id = ?', req.user.id)
  const spec = safeJson(current?.notification_preferences, {})
  const legacy = safeJson(current?.notification_prefs, {})
  for (const k of ['email_updates', 'in_app_alerts']) if (typeof body[k] === 'boolean') spec[k] = body[k]
  for (const k of ['email_reports', 'email_audits', 'push']) if (typeof body[k] === 'boolean') legacy[k] = body[k]
  if (typeof body.email_updates === 'boolean') {
    legacy.email_reports = body.email_updates
    legacy.email_audits = body.email_updates
  }
  await run(
    `UPDATE users SET notification_prefs = ?, notification_preferences = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    JSON.stringify(legacy), JSON.stringify(spec), req.user.id,
  )
  res.json({ notification_preferences: spec, notification_prefs: legacy })
}))

/* ── sessions (for account settings / mobile device list) ──────────────── */
router.get('/sessions', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' })
  const rows = await one('SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1', req.user.id)
  res.json({ current: !!rows, note: 'Session tokens are stored hashed and cannot be listed.' })
}))
router.post('/sessions/revoke-all', wrap(async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' })
  await revokeAllSessions(req.user.id)
  await destroySession(req, res)
  await audit(req.user, 'SESSIONS_REVOKED', 'users', req.user.id, { token_present: !!bearerToken(req) })
  res.json({ ok: true })
}))
