import nodemailer from 'nodemailer'
import { run, one, id } from './db.mjs'

const API = 'https://api.resend.com/emails'
const apiKey = () => (process.env.RESEND_API_KEY || '').trim()

function smtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim()
  const rawPort = (process.env.SMTP_PORT || '').trim()
  const port = rawPort ? Number(rawPort) : 465
  const rawSecure = (process.env.SMTP_SECURE || '').trim().toLowerCase()
  const secure = rawSecure ? rawSecure === 'true' : port === 465
  const user = (process.env.SMTP_USER || '').trim()
  const pass = (process.env.SMTP_PASS || '').trim()
  return { host, port, secure, user, pass }
}

export const smtpConfigured = () => {
  const s = smtpConfig()
  return !!(s.host && s.user && s.pass && Number.isInteger(s.port) && s.port > 0 && s.port <= 65535)
}

export const mailConfigured = () => smtpConfigured() || !!apiKey()

let smtpTransportFactory = (opts) => nodemailer.createTransport(opts)
export function setSmtpTransportFactoryForTest(factory) {
  smtpTransportFactory = typeof factory === 'function' ? factory : (opts) => nodemailer.createTransport(opts)
}

/** Public base URL for links inside emails: explicit APP_URL, else the request origin. */
export const baseUrl = (req) =>
  (process.env.APP_URL || (req ? `${req.protocol}://${req.get('host')}` : 'http://localhost:3000')).replace(/\/$/, '')

const SENDER_RE = /^([^<>\r\n]+<)?[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+>?$/
export const senderEmail = () => {
  const explicit = (process.env.MAIL_FROM || process.env.RESEND_FROM_EMAIL || '').trim()
  if (explicit) return explicit
  if (smtpConfigured()) {
    const { user } = smtpConfig()
    return `Inspectra Technologies <${user}>`
  }
  return 'Inspectra Technologies <onboarding@resend.dev>'
}

export const senderValidationError = () => {
  const configured = (process.env.MAIL_FROM || process.env.RESEND_FROM_EMAIL || '').trim()
  if (!configured) return null
  if (!SENDER_RE.test(configured) || (configured.includes('<') !== configured.includes('>'))) {
    return 'Configured sender address (MAIL_FROM / RESEND_FROM_EMAIL) is invalid. Use "Name <email@domain.com>" or "email@domain.com".'
  }
  return null
}

const SANDBOX_SENDER = /onboarding@resend\.dev/i
const isSandbox = () => !smtpConfigured() && SANDBOX_SENDER.test(senderEmail())

/** Resend's shared sandbox sender can only deliver to the account owner's address. */
export const sandboxNotice = () =>
  isSandbox()
    ? {
        sandbox: true,
        sender: senderEmail(),
        message:
          'Emails are being sent from Resend\'s sandbox address (onboarding@resend.dev). Until a custom domain is verified in Resend, delivery is restricted to the Resend account owner\'s email address. Verify a domain and set RESEND_FROM_EMAIL to send to any customer.',
      }
    : { sandbox: false, sender: senderEmail(), message: null }

async function claimReportSend(reportId, kind, recipientEmail, sentBy) {
  const claimId = id()
  const inserted = await run(
    `INSERT INTO email_send_claims
      (id, report_id, kind, recipient_email, claimed_by, status)
     VALUES (?,?,?,?,?,'claimed')
     ON CONFLICT (report_id, kind) DO NOTHING`,
    claimId, reportId, kind, recipientEmail, sentBy,
  )
  if (inserted.changes) return claimId

  const existing = await one(
    'SELECT id, status FROM email_send_claims WHERE report_id = ? AND kind = ?',
    reportId, kind,
  )
  if (existing?.status !== 'failed') return null
  const reclaimed = await run(
    `UPDATE email_send_claims
        SET status = 'claimed', recipient_email = ?, claimed_by = ?, claimed_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'failed'`,
    recipientEmail, sentBy, existing.id,
  )
  return reclaimed.changes ? existing.id : null
}

/**
 * Send a transactional email and always record the attempt.
 * Delivery status is queued | sent | failed. `not_configured` is kept in the
 * legacy email_logs table for backward compatibility and reported as failed here.
 */
export async function sendMail({
  to, subject, html, text, attachments = [], kind, userId = null, reportId = null, sentBy = null,
}) {
  const startedAt = new Date().toISOString()
  const from = senderEmail()
  let claimId = null
  try {
    claimId = reportId && kind === 'report'
      ? await claimReportSend(reportId, kind, to, sentBy)
      : null
  } catch (err) {
    return { ok: false, status: 'failed', error: String(err.message).slice(0, 400) }
  }
  if (reportId && kind === 'report' && !claimId) {
    return {
      ok: false,
      status: 'duplicate',
      error: 'A report email is already being sent or has already been delivered.',
    }
  }
  const finishClaim = async (status) => {
    if (!claimId) return
    try {
      await run(`UPDATE email_send_claims SET status = ? WHERE id = ? AND status = 'claimed'`, status, claimId)
    } catch { /* avoid unhandled rejection on claim cleanup */ }
  }

  const logDelivery = async (status, extra = {}) => {
    const logId = extra.id || id()
    try {
      await run(
        `INSERT INTO email_delivery_logs
          (id, report_id, customer_id, recipient_email, sender_email, subject, kind, status,
           provider_message_id, error_message, retry_count, triggered_by_admin_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        logId, reportId, userId, to, from, subject, kind || 'transactional', status,
        extra.providerId || null, extra.error || null, extra.retryCount || 0, sentBy, startedAt, startedAt,
      )
    } catch { /* avoid unhandled rejection if delivery logging fails */ }
    return logId
  }
  const logLegacy = async (status, extra = {}) => {
    try {
      await run(
        `INSERT INTO email_logs (id, user_id, report_id, to_email, kind, subject, status, provider_id, error, sent_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        extra.id, userId, reportId, to, kind, subject, status, extra.providerId || null, extra.error || null, sentBy,
      )
    } catch { /* avoid unhandled rejection if legacy logging fails */ }
  }

  if (!mailConfigured()) {
    const logId = id()
    console.warn('[mail] delivery skipped (not configured)', { kind: kind || 'transactional', logId })
    await finishClaim('failed')
    await logDelivery('failed', { id: logId, error: 'Email provider is not configured (SMTP or RESEND_API_KEY missing)' })
    await logLegacy('not_configured', { id: logId, error: 'Email provider is not configured (SMTP or RESEND_API_KEY missing)' })
    return {
      ok: false,
      status: 'failed',
      httpStatus: 503,
      error: 'Email delivery is not configured on this deployment.',
      userError: 'Email delivery is not configured on this server. Please contact support.',
      logId,
    }
  }

  const senderErr = senderValidationError()
  if (senderErr) {
    const logId = id()
    console.error('[mail] delivery rejected (invalid sender config)', { kind: kind || 'transactional', logId })
    await finishClaim('failed')
    await logDelivery('failed', { id: logId, error: senderErr })
    await logLegacy('failed', { id: logId, error: senderErr })
    return { ok: false, status: 'failed', httpStatus: 500, error: senderErr, userError: senderErr, logId }
  }

  const toDomain = String(to || '').split('@')[1] || 'unknown'

  if (smtpConfigured()) {
    const cfg = smtpConfig()
    console.info('[mail] smtp request initiated', {
      kind: kind || 'transactional', toDomain, host: cfg.host, port: cfg.port, secure: cfg.secure,
    })
    try {
      const transporter = smtpTransportFactory({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: { user: cfg.user, pass: cfg.pass },
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 15_000,
      })
      const mailOptions = {
        from,
        to,
        subject,
        html,
        ...(text ? { text } : {}),
        ...(attachments.length
          ? {
              attachments: attachments.map((a) => ({
                filename: a.filename,
                content: a.content,
                encoding: typeof a.content === 'string' ? 'base64' : undefined,
              })),
            }
          : {}),
      }
      const info = await transporter.sendMail(mailOptions)
      await finishClaim('completed')
      const logId = id()
      const providerId = info?.messageId || null
      console.info('[mail] smtp accepted', { kind: kind || 'transactional', logId, providerId })
      await logDelivery('sent', { id: logId, providerId })
      await logLegacy('sent', { id: logId, providerId })
      return { ok: true, status: 'sent', httpStatus: 200, logId, providerId }
    } catch (err) {
      const logId = id()
      const rawMessage = String(err?.message || 'SMTP delivery failed').slice(0, 400)
      const safeError = cfg.pass ? rawMessage.split(cfg.pass).join('[redacted]') : rawMessage
      const isAuth = err?.code === 'EAUTH' || err?.responseCode === 535 || /auth|credentials|535/i.test(safeError)
      const httpStatus = isAuth ? 502 : 503
      const userError = isAuth
        ? 'Email provider authentication failed. Please contact support.'
        : 'Could not reach the email provider. Please try again in a moment.'
      console.error('[mail] smtp failure', {
        kind: kind || 'transactional', logId, code: err?.code || null, responseCode: err?.responseCode || null, error: safeError,
      })
      await finishClaim('failed')
      await logDelivery('failed', { id: logId, error: safeError })
      await logLegacy('failed', { id: logId, error: safeError })
      return { ok: false, status: 'failed', httpStatus, error: safeError, userError, logId }
    }
  }

  const body = {
    from,
    to: [to], subject, html, text,
    ...(attachments.length ? { attachments } : {}),
  }
  console.info('[mail] resend request initiated', { kind: kind || 'transactional', toDomain, sandbox: isSandbox() })
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok) {
      const err = json?.message || json?.error?.message || `Resend returned HTTP ${res.status}`
      let userError = 'Could not send email via the email provider. Please try again later.'
      if (res.status === 401) {
        userError = 'Email provider authentication failed. Please contact support.'
      } else if (res.status === 403) {
        userError = isSandbox()
          ? 'Email delivery is restricted by Resend sandbox mode (onboarding@resend.dev). Verify a custom domain in Resend to send to customer addresses.'
          : 'Email provider rejected the sender or recipient. Verify your sending domain in Resend.'
      } else if (res.status === 422) {
        userError = 'Email provider rejected the recipient or sender address format.'
      } else if (res.status === 429) {
        userError = 'Email provider rate limit reached. Please wait a moment and try again.'
      }
      await finishClaim('failed')
      const logId = id()
      console.error('[mail] resend api rejected', {
        kind: kind || 'transactional', httpStatus: res.status, logId, sandbox: isSandbox(), error: err,
      })
      await logDelivery('failed', { id: logId, error: err })
      await logLegacy('failed', { id: logId, error: err })
      return { ok: false, status: 'failed', httpStatus: res.status, error: err, userError, logId, sandbox: isSandbox() }
    }
    await finishClaim('completed')
    const logId = id()
    console.info('[mail] resend api accepted', {
      kind: kind || 'transactional', httpStatus: res.status, logId, providerId: json?.id || null,
    })
    await logDelivery('sent', { id: logId, providerId: json?.id })
    await logLegacy('sent', { id: logId, providerId: json?.id })
    return { ok: true, status: 'sent', httpStatus: res.status, logId, providerId: json?.id }
  } catch (err) {
    const logId = id()
    const message = String(err.message).slice(0, 400)
    console.error('[mail] resend network failure', { kind: kind || 'transactional', logId, error: message })
    await finishClaim('failed')
    await logDelivery('failed', { id: logId, error: message })
    await logLegacy('failed', { id: logId, error: message })
    return {
      ok: false,
      status: 'failed',
      httpStatus: 503,
      error: message,
      userError: 'Could not reach the email provider. Please try again in a moment.',
      logId,
    }
  }
}

/** Bump the retry counter of an existing delivery attempt and re-send. */
export async function retryDelivery(log, payload) {
  await run(
    `UPDATE email_delivery_logs SET retry_count = retry_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    log.id,
  )
  return sendMail({ ...payload, retryCount: (log.retry_count || 0) + 1 })
}

/* ── Branded email layout ─────────────────────────────────────────────── */
export function layout({ heading, intro, body = '', cta, ctaUrl, footerNote }) {
  return `<!doctype html><html><body style="margin:0;background:#F4F8FD;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0A1628">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F8FD;padding:32px 12px">
   <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #D5E0F0">
     <tr><td style="background:#060D1A;padding:22px 28px">
       <span style="color:#38BDF8;font-size:11px;letter-spacing:2.5px;font-weight:700">INSPECTRA TECHNOLOGIES</span>
       <div style="color:#94A3B8;font-size:11px;margin-top:4px">Beyond Logic. Into Possibility.</div>
     </td></tr>
     <tr><td style="padding:30px 28px 8px">
       <h1 style="margin:0 0 12px;font-size:21px;line-height:1.3;color:#0A1628">${heading}</h1>
       <p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#425575">${intro}</p>
       ${body}
       ${cta ? `<p style="margin:22px 0 6px"><a href="${ctaUrl}" style="background:#2563EB;color:#fff;text-decoration:none;padding:12px 20px;border-radius:9px;font-size:14px;font-weight:600;display:inline-block">${cta}</a></p>
       <p style="font-size:12px;color:#64748B;margin:10px 0 0;word-break:break-all">${ctaUrl}</p>` : ''}
     </td></tr>
     <tr><td style="padding:22px 28px 28px">
       <p style="margin:0;font-size:11.5px;color:#64748B;line-height:1.6;border-top:1px solid #D5E0F0;padding-top:14px">
         ${footerNote || 'You are receiving this because you have an Inspectra Technologies account.'}<br>Inspectra Technologies · inspectratechnologies@gmail.com
       </p>
     </td></tr>
    </table>
   </td></tr>
  </table></body></html>`
}

export const templates = {
  verify: (name, link) => ({
    subject: 'Verify your Inspectra Technologies email address',
    html: layout({
      heading: 'Confirm your email address',
      intro: `Hi ${name}, welcome to Inspectra Technologies. Confirm your email to activate your account and start registering websites.`,
      cta: 'Verify email', ctaUrl: link,
      footerNote: 'This link expires in 24 hours. If you did not create an Inspectra Technologies account, ignore this email.',
    }),
    kind: 'verify',
  }),
  reset: (name, link) => ({
    subject: 'Reset your Inspectra Technologies password',
    html: layout({
      heading: 'Choose a new password',
      intro: `Hi ${name}, we received a request to reset your Inspectra Technologies password. This link is valid for one hour.`,
      cta: 'Reset password', ctaUrl: link,
      footerNote: 'If you did not request this, your password has not changed.',
    }),
    kind: 'reset',
  }),
  passwordChanged: (name, base = baseUrl()) => ({
    subject: 'Your Inspectra Technologies password was changed',
    html: layout({
      heading: 'Password updated',
      intro: `Hi ${name}, your Inspectra Technologies account password was just changed and all active sessions have been signed out.`,
      cta: 'Sign in', ctaUrl: `${base}/login`,
      footerNote: 'If you did not make this change, please reset your password immediately or contact inspectratechnologies@gmail.com.',
    }),
    kind: 'password_changed',
  }),
  welcome: (name, base = baseUrl()) => ({
    subject: 'Your Inspectra Technologies account is ready',
    html: layout({
      heading: `You're all set, ${name}`,
      intro: 'Your email is verified. Add your first website to request a PageSpeed audit and receive a branded health report.',
      cta: 'Open dashboard', ctaUrl: `${base}/dashboard`,
    }),
    kind: 'welcome',
  }),
  auditReceived: (name, website, requestId, base = baseUrl()) => ({
    subject: `Audit request received — ${website}`,
    html: layout({
      heading: 'Your audit request is awaiting approval',
      intro: `Hi ${name}, we've received your audit request for <strong>${website}</strong>. Our team will review and approve the request before the audit starts. We'll notify you when the report has been reviewed.`,
      body: `<p style="font-size:12px;color:#64748B;margin:0">Request reference: ${requestId.slice(0, 8).toUpperCase()}</p>`,
      cta: 'View request', ctaUrl: `${base}/dashboard/requests`,
    }),
    kind: 'audit_received',
  }),
  auditCompleted: (name, website, base = baseUrl()) => ({
    subject: `Audit completed — ${website}`,
    html: layout({
      heading: 'Your website audit is complete',
      intro: `Hi ${name}, the audit for <strong>${website}</strong> has finished. Open Inspectra Technologies to review mobile and desktop scores, findings and priorities.`,
      cta: 'View report', ctaUrl: `${base}/dashboard/reports`,
    }),
    kind: 'audit_completed',
  }),
  reportApproved: (name, website, reportId, base = baseUrl()) => ({
    subject: `Your Inspectra report is ready — ${website}`,
    html: layout({
      heading: 'Your audit report has been approved',
      intro: `Hi ${name}, our team has reviewed and approved your website audit report for <strong>${website}</strong>. You can now view scores, findings, and download the PDF.`,
      cta: 'View approved report', ctaUrl: `${base}/dashboard/reports/${reportId}`,
    }),
    kind: 'report_approved',
  }),
}
