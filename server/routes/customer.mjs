import express from 'express'
import { all, one, run, tx, id, audit, isPostgres, isUuid } from '../db.mjs'
import { requireAuth, isAdmin, limiter } from '../auth.mjs'
import { sendMail, templates, baseUrl } from '../mail.mjs'
import { notify, notifyStaff } from '../notify.mjs'
import { runDualAudit, persistReport, sendPush, assertPublicHost, assertPublicDns } from '../audit.mjs'
import { reportFile } from '../pdf.mjs'

export const router = express.Router()
router.use(requireAuth)
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

const siteLimit = limiter(20, 60_000, (r) => r.user.id)
const auditLimit = limiter(6, 60_000, (r) => r.user.id)
const activeRequestStatuses = "'pending','pending_admin_approval','in_progress','audit_in_progress','running'"

function isActiveRequestConflict(error) {
  return error?.constraint === 'idx_audit_requests_one_active_per_website'
    || /UNIQUE constraint failed: audit_requests\.website_id/.test(error?.message || '')
}

const safe = (v, f) => {
  if (v && typeof v === 'object') return v
  try { return JSON.parse(v) || f } catch { return f }
}

export function normalizedDomain(url) {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase() } catch { return null }
}

export function normaliseUrl(input) {
  let raw = String(input || '').trim()
  if (!raw) return null
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`
  try {
    const u = new URL(raw)
    if (!['http:', 'https:'].includes(u.protocol)) return null
    if (u.username || u.password) return null
    u.hash = ''
    const cleaned = u.toString().replace(/\/$/, '')
    assertPublicHost(cleaned) // throws for localhost / private IPs / bad hostnames
    return cleaned
  } catch {
    return null
  }
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url }
}

async function ownWebsite(userId, websiteId) {
  if (!isUuid(websiteId)) return null
  return one('SELECT * FROM websites WHERE id = ? AND customer_id = ?', websiteId, userId)
}

/** Customer-facing report shape. internal_admin_notes never appears here. */
export function reportShape(r) {
  if (!r) return null
  const mobile = safe(r.mobile_scores, null)
  const desktop = safe(r.desktop_scores, null)
  const legacy = {
    performance: r.performance, accessibility: r.accessibility,
    best_practices: r.best_practices, seo: r.seo,
  }
  const avg = (s) => {
    const vals = Object.values(s || {}).filter((v) => typeof v === 'number')
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null
  }
  return {
    id: r.id,
    audit_request_id: r.audit_request_id,
    website_id: r.website_id,
    url: r.url,
    status: r.status,
    approval_status: r.approval_status || 'pending',
    approved_at: r.approved_at || null,
    strategy: r.strategy,
    mobile_scores: mobile || legacy,
    desktop_scores: desktop,
    mobile_overall: avg(mobile || legacy),
    desktop_overall: avg(desktop),
    core_metrics: safe(r.core_metrics, {}),
    findings: safe(r.findings, []),
    recommendations: safe(r.recommendations, []),
    executive_summary: r.executive_summary,
    failure_reason: r.failure_reason,
    audited_at: r.audited_at || r.fetched_at,
    fetched_at: r.fetched_at,
    lighthouse_version: r.lighthouse_version,
    // legacy flat fields, still used by older views
    performance: (mobile || legacy).performance ?? null,
    seo: (mobile || legacy).seo ?? null,
    accessibility: (mobile || legacy).accessibility ?? null,
    best_practices: (mobile || legacy).best_practices ?? null,
    overall: r.overall ?? avg(mobile || legacy),
    metrics: safe(r.metrics, {}),
  }
}

/** Customer-facing request shape: admin-only fields stripped. */
export function requestShape(r) {
  if (!r) return null
  const {
    internal_admin_notes, assigned_admin_id, enquiry_status, ...rest
  } = r
  return {
    ...rest,
    customer_notes: r.customer_notes ?? r.customer_note ?? null,
    // status vocabulary from the spec; 'in_progress' covers the old 'running'
    status: r.status === 'running' ? 'in_progress' : r.status,
    overall: r.overall ?? null,
  }
}

/* ── overview ──────────────────────────────────────────────────────────── */
router.get(['/dashboard', '/overview'], wrap(async (req, res) => {
  const uid = req.user.id
  const websites = await all(
    `SELECT w.*, 
            (SELECT overall FROM audit_reports r
              JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
             WHERE r.website_id = w.id AND r.approval_status = 'approved' ORDER BY r.fetched_at DESC LIMIT 1) AS latest_score,
            (SELECT fetched_at FROM audit_reports r
              JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
             WHERE r.website_id = w.id AND r.approval_status = 'approved' ORDER BY r.fetched_at DESC LIMIT 1) AS latest_at,
            (SELECT status FROM audit_requests a WHERE a.website_id = w.id ORDER BY a.requested_at DESC LIMIT 1) AS latest_request_status
       FROM websites w WHERE w.customer_id = ? AND w.status = 'active' ORDER BY w.created_at DESC`, uid,
  )
  const rawCounts = await one(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN status IN ('pending','pending_admin_approval','in_progress','audit_in_progress','running') THEN 1 ELSE 0 END), 0) AS pending,
            COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
            COALESCE(SUM(CASE WHEN status IN ('failed','audit_failed') THEN 1 ELSE 0 END), 0) AS failed
       FROM audit_requests WHERE customer_id = ?`, uid,
  )
  const counts = {
    total: Number(rawCounts?.total || 0),
    pending: Number(rawCounts?.pending || 0),
    completed: Number(rawCounts?.completed || 0),
    failed: Number(rawCounts?.failed || 0),
  }
  const recentReports = await all(
    `SELECT r.id, r.url, r.overall, r.performance, r.seo, r.accessibility, r.best_practices,
            r.mobile_scores, r.desktop_scores, r.fetched_at, r.audited_at, r.audit_request_id,
            r.approval_status, r.approved_at, w.name AS website_name
       FROM audit_reports r JOIN websites w ON w.id = r.website_id
       JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.customer_id = ? AND r.approval_status = 'approved' ORDER BY r.fetched_at DESC LIMIT 5`, uid,
  )
  const recent = await all(
    `SELECT id, type, title, body, message, link, action_url, read_at, is_read, created_at
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 6`, uid,
  )
  const unread = Number((await one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', uid))?.n || 0)
  const reportCount = Number((await one(
    `SELECT COUNT(*) AS n FROM audit_reports r JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.customer_id = ? AND r.approval_status = 'approved'`, uid,
  ))?.n || 0)
  const scored = websites.filter((w) => w.latest_score != null)
  const health = scored.length ? Math.round(scored.reduce((s, w) => s + w.latest_score, 0) / scored.length) : null

  res.json({
    websites,
    counts: { ...counts, websites: websites.length, reports: reportCount },
    recentReports: recentReports.map((r) => reportShape({ ...r, status: 'completed' })),
    notifications: recent, unread, health,
    latest_average_score: health,
  })
}))

/* ── websites ──────────────────────────────────────────────────────────── */
router.get('/websites', wrap(async (req, res) => {
  const rows = await all(
    `SELECT w.*,
            (SELECT overall FROM audit_reports r
              JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
             WHERE r.website_id = w.id AND r.approval_status = 'approved' ORDER BY r.fetched_at DESC LIMIT 1) AS latest_score,
            (SELECT fetched_at FROM audit_reports r
              JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
             WHERE r.website_id = w.id AND r.approval_status = 'approved' ORDER BY r.fetched_at DESC LIMIT 1) AS latest_at,
            (SELECT status FROM audit_requests a WHERE a.website_id = w.id ORDER BY a.requested_at DESC LIMIT 1) AS latest_request_status,
            (SELECT COUNT(*) FROM audit_requests a WHERE a.website_id = w.id) AS audit_count
       FROM websites w WHERE w.customer_id = ? AND w.status = 'active' ORDER BY w.created_at DESC`, req.user.id,
  )
  res.json({ websites: rows.map((w) => ({ ...w, display_name: w.display_name || w.name, name: w.display_name || w.name })) })
}))

router.post('/websites', siteLimit, wrap(async (req, res) => {
  const name = String(req.body?.display_name || req.body?.name || '').trim()
  const url = normaliseUrl(req.body?.url)
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Website name must be 2–80 characters.' })
  if (!url) return res.status(400).json({ error: 'Enter a valid public website URL, e.g. https://example.com' })
  const count = Number((await one(`SELECT COUNT(*) AS n FROM websites WHERE customer_id = ? AND status = 'active'`, req.user.id))?.n || 0)
  if (count >= 25) return res.status(400).json({ error: 'You have reached the 25 website limit on this plan.' })
  const wid = id()
  await run(
    `INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, notes, status)
     VALUES (?,?,?,?,?,?,?,?, 'active')`,
    wid, req.user.id, req.user.id, name, name, url, normalizedDomain(url),
    String(req.body?.notes || '').slice(0, 300) || null,
  )
  await audit(req.user, 'WEBSITE_CREATED', 'websites', wid, { url }, req.ip)
  res.status(201).json({ website: await one('SELECT * FROM websites WHERE id = ?', wid) })
}))

router.patch('/websites/:id', siteLimit, wrap(async (req, res) => {
  const site = await ownWebsite(req.user.id, req.params.id)
  if (!site) return res.status(404).json({ error: 'Website not found.' })
  const name = String(req.body?.display_name ?? req.body?.name ?? site.display_name ?? site.name).trim()
  const url = req.body?.url ? normaliseUrl(req.body.url) : site.url
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Website name must be 2–80 characters.' })
  if (!url) return res.status(400).json({ error: 'Enter a valid public website URL.' })
  await run(
    `UPDATE websites SET name = ?, display_name = ?, url = ?, normalized_domain = ?, notes = ?,
       updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    name, name, url, normalizedDomain(url), String(req.body?.notes || '').slice(0, 300) || null, site.id,
  )
  await audit(req.user, 'WEBSITE_UPDATED', 'websites', site.id, { url }, req.ip)
  res.json({ website: await one('SELECT * FROM websites WHERE id = ?', site.id) })
}))

router.delete('/websites/:id', wrap(async (req, res) => {
  const site = await ownWebsite(req.user.id, req.params.id)
  if (!site) return res.status(404).json({ error: 'Website not found.' })
  // Archive instead of destroying audit history.
  await run(`UPDATE websites SET status = 'archived', archived = TRUE, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, site.id)
  await audit(req.user, 'WEBSITE_ARCHIVED', 'websites', site.id, { url: site.url }, req.ip)
  res.json({ ok: true })
}))

/* ── audit requests ────────────────────────────────────────────────────── */
router.get(['/audit-requests', '/audits'], wrap(async (req, res) => {
  const rows = await all(
    `SELECT a.*, w.name AS website_name, w.display_name, w.url,
            r.id AS report_id, r.overall
       FROM audit_requests a JOIN websites w ON w.id = a.website_id
       LEFT JOIN audit_reports r ON r.audit_request_id = a.id AND r.approval_status = 'approved' AND a.status = 'completed'
      WHERE a.customer_id = ? ORDER BY a.requested_at DESC LIMIT 100`, req.user.id,
  )
  res.json({ audits: rows.map(requestShape), requests: rows.map(requestShape) })
}))

const queue = new Map()

/** Reserve the in-memory dispatch slot before changing the request status. */
export function reserveApprovedAudit(requestId, claimId) {
  if (queue.has(requestId)) return null
  const reservation = { claimId, dispatched: false }
  queue.set(requestId, reservation)
  return {
    dispatch(actor, base) {
      if (reservation.dispatched || queue.get(requestId) !== reservation) {
        throw new Error('The audit dispatch reservation is no longer available.')
      }
      setImmediate(async () => {
        try { await executeApprovedAudit(requestId, claimId, actor, base) }
        catch (err) { console.error('[audit] approved request execution failed:', err.message) }
        finally {
          if (queue.get(requestId) === reservation && reservation.claimId === claimId) {
            queue.delete(requestId)
          }
        }
      })
      reservation.dispatched = true
    },
    release() {
      if (reservation.dispatched) return
      if (queue.get(requestId) === reservation) queue.delete(requestId)
    },
  }
}

export async function recoverStaleAuditRequests() {
  const inProgress = await all(
    `SELECT id, started_at, execution_claim_id FROM audit_requests WHERE status = 'audit_in_progress'`,
  )
  const cutoff = Date.now() - 5 * 60_000
  const cutoffValue = new Date(cutoff).toISOString()
  const dbCutoff = isPostgres ? cutoffValue : cutoffValue.replace('T', ' ').slice(0, 19)
  for (const request of inProgress) {
    const started = Date.parse(request.started_at)
    if (!Number.isFinite(started) || started > cutoff) continue
    const claimPredicate = request.execution_claim_id === null
      ? 'execution_claim_id IS NULL'
      : 'execution_claim_id = ?'
    const claimParams = request.execution_claim_id === null ? [] : [request.execution_claim_id]
    const recovered = await tx(async () => {
      const result = await run(
        `UPDATE audit_requests
            SET status = 'audit_failed',
                execution_claim_id = NULL,
                error = 'Audit worker stopped before completion. An administrator can retry this request.',
                completed_at = NULL, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'audit_in_progress' AND started_at <= ? AND ${claimPredicate}`,
        request.id, dbCutoff, ...claimParams,
      )
      if (!result.changes) return false
      await audit(
        { email: 'system', role: 'system' },
        'AUDIT_WORKER_INTERRUPTED',
        'audit_requests',
        request.id,
        { previous_status: 'audit_in_progress', status: 'audit_failed' },
      )
      return true
    })
    const reservation = queue.get(request.id)
    if (recovered && reservation?.claimId === request.execution_claim_id) {
      queue.delete(request.id)
    }
  }
}

export function startAuditRecovery() {
  const timer = setInterval(() => {
    recoverStaleAuditRequests().catch((err) => {
      console.error('[audit] stale request recovery failed:', err.message)
    })
  }, 60_000)
  timer.unref()
}

// The partial unique index is the final concurrency guard. Its conflict target
// mirrors the index predicate so a racing request becomes a normal 409.
router.post(['/audit-requests', '/websites/:id/audits'], auditLimit, wrap(async (req, res) => {
  let site
  let urlValidated = false
  if (req.params.id) site = await ownWebsite(req.user.id, req.params.id)
  else if (req.body?.website_id) site = await ownWebsite(req.user.id, req.body.website_id)
  else if (req.body?.url) {
    // Register a website and request an audit in one step.
    const url = normaliseUrl(req.body.url)
    if (!url) return res.status(400).json({ error: 'Enter a valid public website URL, e.g. https://example.com' })
    try { await assertPublicDns(url) }
    catch (err) { return res.status(400).json({ error: err.message }) }
    urlValidated = true
    const wid = id()
    const name = String(req.body?.display_name || hostOf(url)).slice(0, 80)
    await run(`INSERT INTO websites (id, user_id, customer_id, name, display_name, url, normalized_domain, status)
         VALUES (?,?,?,?,?,?,?, 'active')`, wid, req.user.id, req.user.id, name, name, url, normalizedDomain(url))
    await audit(req.user, 'WEBSITE_CREATED', 'websites', wid, { url, via: 'audit_request' }, req.ip)
    site = await one('SELECT * FROM websites WHERE id = ?', wid)
  }
  if (!site) return res.status(404).json({ error: 'Website not found. Add the website first or send a url.' })
  const active = await one(
    `SELECT id FROM audit_requests
      WHERE website_id = ? AND status IN (${activeRequestStatuses})`,
    site.id,
  )
  if (active) return res.status(409).json({ error: 'An audit for this website is already in progress.' })

  if (!urlValidated) {
    try { await assertPublicDns(site.url) }
    catch (err) { return res.status(400).json({ error: err.message }) }
  }

  const notes = String(req.body?.customer_notes || req.body?.note || '').slice(0, 1000) || null
  const requestId = id()
  const inserted = await run(
    `INSERT INTO audit_requests (id, website_id, user_id, customer_id, strategy, audit_scope,
       customer_note, customer_notes, status)
     VALUES (?,?,?,?, 'both', 'full_site_health', ?, ?, 'pending_admin_approval')
     ON CONFLICT (website_id)
       WHERE status IN (${activeRequestStatuses})
     DO NOTHING`,
    requestId, site.id, req.user.id, req.user.id, notes, notes,
  )
  if (!inserted.changes) {
    return res.status(409).json({ error: 'An audit for this website is already in progress.' })
  }
  await audit(req.user, 'AUDIT_REQUESTED', 'audit_requests', requestId, { website: site.url }, req.ip)
  await notify(req.user, {
    type: 'audit', title: 'Audit request received',
    body: `Your request for ${hostOf(site.url)} is waiting for admin approval. The audit has not started yet.`,
    link: '/dashboard/requests',
  })
  await notifyStaff({
    type: 'enquiry',
    title: 'Audit request pending approval',
    body: `${req.user.full_name} requested an audit for ${hostOf(site.url)}`,
    link: `/admin/enquiries/${requestId}`,
  })
  sendPush(req.user.id, 'Audit request received', `${site.name} is waiting for admin approval. The audit has not started.`)
  const prefs = safe(req.user.notification_prefs, {})
  if (prefs.email_audits !== false) {
    sendMail({
      to: req.user.email,
      ...templates.auditReceived(req.user.full_name.split(' ')[0], site.name, requestId, baseUrl(req)),
      userId: req.user.id, sentBy: req.user.id,
    })
  }
  res.status(202).json({ audit_request_id: requestId, id: requestId, status: 'pending_admin_approval' })
}))

async function executeApprovedAudit(requestId, claimId, actor, base) {
  const request = await one(
    `SELECT a.*, w.url, w.name AS website_name FROM audit_requests a JOIN websites w ON w.id = a.website_id WHERE a.id = ?`,
    requestId,
  )
  if (!request) throw new Error('Audit request not found.')
  if (request.status !== 'audit_in_progress' || request.execution_claim_id !== claimId) {
    throw new Error('Audit execution claim is no longer active.')
  }

  try {
    let report = await one('SELECT * FROM audit_reports WHERE audit_request_id = ?', requestId)
    const pdfOnlyRetry = !!report
    if (!report) {
      const dual = await runDualAudit(request.url)
      report = await persistReport(request, actor, dual, {
        completeRequest: false,
        executionClaimId: claimId,
      })
    }
    if (!report) throw new Error('The audit report could not be saved.')

    const generated = await reportFile(report.id)
    if (!generated) throw new Error('The PDF report could not be generated.')
    const pdfPathUpdated = await run(
      `UPDATE audit_reports
          SET pdf_file_path = COALESCE(?, pdf_file_path), updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND EXISTS (
          SELECT 1 FROM audit_requests a
           WHERE a.id = audit_reports.audit_request_id
             AND a.status = 'audit_in_progress'
             AND a.execution_claim_id = ?
        )`,
      generated.file, report.id, claimId,
    )
    if (!pdfPathUpdated.changes) throw new Error('The approved audit request is no longer in progress.')

    await tx(async () => {
      const completed = await run(
        `UPDATE audit_requests
            SET status = 'completed', execution_claim_id = NULL,
                completed_at = CURRENT_TIMESTAMP, error = NULL, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'audit_in_progress' AND execution_claim_id = ?`,
        requestId, claimId,
      )
      if (!completed.changes) throw new Error('The approved audit request is no longer in progress.')
      await audit(actor, pdfOnlyRetry ? 'AUDIT_PDF_REGENERATED' : 'AUDIT_EXECUTED', 'audit_requests', requestId,
        { report: report.id, overall: report.overall, approval_status: report.approval_status || 'pending' }, actor?.ip)
    })

    const websiteName = request.website_name || hostOf(request.url)
    try {
      await notifyStaff({
        type: 'report_pending',
        title: 'Report pending approval',
        body: `Audit for ${websiteName} (${hostOf(request.url)}) completed and is awaiting admin approval.`,
        link: `/admin/reports/${report.id}`,
      })
    } catch (err) {
      console.error('[audit] report-pending notification failed:', err.message)
    }
    return report
  } catch (err) {
    const message = String(err.message).slice(0, 700)
    const failed = await run(
      `UPDATE audit_requests
          SET status = 'audit_failed', execution_claim_id = NULL,
              error = ?, completed_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'audit_in_progress' AND execution_claim_id = ?`,
      message, requestId, claimId,
    )
    if (failed.changes) {
      try {
        await audit(actor, 'AUDIT_FAILED', 'audit_requests', requestId, { error: message.slice(0, 300) }, actor?.ip)
      } catch (logError) {
        console.error('[audit] failure activity log could not be saved:', logError.message)
      }
      try {
        await notifyStaff({
          type: 'audit_failed',
          title: 'Audit failed',
          body: `${hostOf(request.url)} failed: ${message.slice(0, 140)}`,
          link: `/admin/enquiries/${requestId}`,
        })
      } catch (notifyError) {
        console.error('[audit] failure notification could not be sent:', notifyError.message)
      }
    }
    throw err
  }
}

router.get(['/audit-requests/:id', '/audits/:id'], wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Audit request not found.' })
  const row = await one(
    `SELECT a.*, w.name AS website_name, w.display_name, w.url FROM audit_requests a
       JOIN websites w ON w.id = a.website_id
      WHERE a.id = ? AND a.customer_id = ?`, req.params.id, req.user.id,
  )
  if (!row) return res.status(404).json({ error: 'Audit request not found.' })
  const report = row.status === 'completed'
    ? await one(`SELECT * FROM audit_reports WHERE audit_request_id = ? AND approval_status = 'approved'`, row.id)
    : null
  res.json({ audit: requestShape(row), request: requestShape(row), report: report ? reportShape(report) : null })
}))

/* ── reports ───────────────────────────────────────────────────────────── */
router.get('/reports', wrap(async (req, res) => {
  const rows = await all(
    `SELECT r.*, w.name AS website_name, w.id AS website_id
       FROM audit_reports r JOIN websites w ON w.id = r.website_id
       JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.customer_id = ? AND r.approval_status = 'approved' ORDER BY r.fetched_at DESC LIMIT 100`, req.user.id,
  )
  res.json({ reports: rows.map((r) => ({ ...reportShape(r), website_name: r.website_name })) })
}))

router.get('/reports/:id', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Report not found.' })
  const report = await one(
    `SELECT r.* FROM audit_reports r JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.id = ? AND r.customer_id = ? AND r.approval_status = 'approved'`,
    req.params.id, req.user.id,
  )
  if (!report) return res.status(404).json({ error: 'Report not found.' })
  const history = await all(
    `SELECT r.id, r.overall, r.mobile_scores, r.desktop_scores, r.fetched_at, r.audited_at,
            h.mobile_overall_avg, h.desktop_overall_avg
       FROM audit_reports r LEFT JOIN report_history h ON h.report_id = r.id
       JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.website_id = ? AND r.customer_id = ? AND r.approval_status = 'approved' ORDER BY r.fetched_at ASC LIMIT 30`,
    report.website_id, req.user.id,
  )
  const website = await one('SELECT id, name, display_name, url FROM websites WHERE id = ? AND customer_id = ?',
    report.website_id, req.user.id)
  const request = await one(
    `SELECT id, requested_at, completed_at, strategy, status, audit_scope FROM audit_requests
      WHERE id = ? AND customer_id = ?`, report.audit_request_id, req.user.id,
  )
  const shaped = reportShape(report)
  res.json({
    report: shaped,
    website: website ? { ...website, name: website.display_name || website.name } : null,
    history: history.map((h) => {
      const s = reportShape({ ...h, status: 'completed' })
      return {
        id: h.id, fetched_at: h.fetched_at, audited_at: h.audited_at,
        mobile_overall_avg: h.mobile_overall_avg, desktop_overall_avg: h.desktop_overall_avg,
        overall: s.overall, performance: s.performance, seo: s.seo,
        accessibility: s.accessibility, best_practices: s.best_practices,
        mobile_scores: s.mobile_scores, desktop_scores: s.desktop_scores,
      }
    }),
    request,
    // Explicitly absent: internal_admin_notes.
  })
}))

router.get('/reports/:id/pdf', wrap(async (req, res, next) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Report not found.' })
  const report = await one(
    `SELECT r.id FROM audit_reports r JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.id = ? AND r.customer_id = ? AND r.approval_status = 'approved'`,
    req.params.id, req.user.id,
  )
  if (!report) return res.status(404).json({ error: 'Report not found.' })
  try {
    const generated = await reportFile(report.id)
    if (!generated) return res.status(404).json({ error: 'Report not found.' })
    const name = (generated.website?.display_name || generated.website?.name || 'site').replace(/[^a-z0-9]+/gi, '-')
    const rawDate = generated.report.audited_at || generated.report.fetched_at
    const date = (rawDate instanceof Date ? rawDate.toISOString() : String(rawDate || '')).slice(0, 10)
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="Inspectra-${name}-${date}.pdf"`)
    res.send(generated.buf)
  } catch (err) { next(err) }
}))

/* ── notifications ─────────────────────────────────────────────────────── */
router.get('/notifications', wrap(async (req, res) => {
  const rows = await all(
    `SELECT id, type, title, body, message, link, action_url, read_at, is_read, created_at
       FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`, req.user.id,
  )
  const unread = Number((await one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', req.user.id))?.n || 0)
  res.json({
    notifications: rows.map((n) => ({
      ...n, message: n.message || n.body, body: n.body || n.message,
      action_url: n.action_url || n.link, link: n.link || n.action_url, is_read: !!n.read_at || !!n.is_read,
    })),
    unread,
  })
}))
router.post('/notifications/read-all', wrap(async (req, res) => {
  await run(`UPDATE notifications SET read_at = CURRENT_TIMESTAMP, is_read = TRUE WHERE user_id = ? AND read_at IS NULL`, req.user.id)
  res.json({ ok: true })
}))
router.post('/notifications/:id/read', wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.json({ ok: true })
  await run(`UPDATE notifications SET read_at = CURRENT_TIMESTAMP, is_read = TRUE WHERE id = ? AND user_id = ?`,
    req.params.id, req.user.id)
  res.json({ ok: true })
}))

/* mobile push token registration */
router.post('/push-tokens', wrap(async (req, res) => {
  const token = String(req.body?.token || '')
  const platform = req.body?.platform === 'ios' ? 'ios' : 'android'
  if (token.length < 8) return res.status(400).json({ error: 'Invalid push token.' })
  await run(`INSERT INTO push_tokens (id, user_id, token, platform) VALUES (?,?,?,?)
       ON CONFLICT(token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform`,
    id(), req.user.id, token.slice(0, 300), platform)
  res.json({ ok: true })
}))

export { isAdmin }
