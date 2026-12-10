import express from 'express'
import { all, one, run, tx, id, audit, isUuid } from '../db.mjs'
import { requireAuth, requireRole, isStaff, isAdmin, limiter, safeJson } from '../auth.mjs'
import { sendMail, templates, layout, baseUrl, sandboxNotice, senderEmail, mailConfigured } from '../mail.mjs'
import { reportFile, reportBundle } from '../pdf.mjs'
import { notify } from '../notify.mjs'
import { reserveApprovedAudit, reportShape, requestShape } from './customer.mjs'

export const router = express.Router()
router.use(requireAuth)
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)

const sendLimit = limiter(10, 60_000, (r) => r.user.id)
const validEnquiryStages = ['new', 'contacted', 'qualified', 'quoted', 'closed', 'spam']

const toStatus = (s) => (s === 'running' ? 'in_progress' : s)

export async function restoreUndispatchedAuditAttempt(requestId, claimId, previous, actor, action, ip) {
  const restored = await run(
    `UPDATE audit_requests
        SET status = ?, started_at = ?, execution_claim_id = ?, completed_at = ?, error = ?,
            assigned_admin_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'audit_in_progress' AND execution_claim_id = ?`,
    previous.status, previous.started_at, previous.execution_claim_id || null,
    previous.completed_at, previous.error, previous.assigned_admin_id || null,
    requestId, claimId,
  )
  if (!restored.changes) return false
  await audit(actor, action, 'audit_requests', requestId,
    { previous_status: 'audit_in_progress', status: previous.status }, ip)
  return true
}

/* ── overview ──────────────────────────────────────────────────────────── */
router.get(['/stats', '/overview'], requireRole('support'), wrap(async (req, res) => {
  const customers = Number((await one(`SELECT COUNT(*) AS n FROM users WHERE role = 'customer'`))?.n || 0)
  const pendingAuditApprovals = Number((await one(
    `SELECT COUNT(*) AS n FROM audit_requests WHERE status IN ('pending_admin_approval','pending')`,
  ))?.n || 0)
  const pendingAuditRequests = await all(
    `SELECT a.id, a.status, a.requested_at, a.customer_notes, a.strategy,
            w.name AS website_name, w.url, u.full_name AS customer, u.email
       FROM audit_requests a
       JOIN websites w ON w.id = a.website_id
       JOIN users u ON u.id = a.user_id
      WHERE a.status IN ('pending_admin_approval','pending')
      ORDER BY a.requested_at ASC LIMIT 100`,
  )
  const pendingEnquiries = Number((await one(
    `SELECT COUNT(*) AS n FROM audit_requests
      WHERE status IN ('pending','pending_admin_approval','in_progress','audit_in_progress','running')`,
  ))?.n || 0)
  const completed = Number((await one(`SELECT COUNT(*) AS n FROM audit_requests WHERE status = 'completed'`))?.n || 0)
  const failedCount = Number((await one(`SELECT COUNT(*) AS n FROM audit_requests WHERE status IN ('failed','audit_failed')`))?.n || 0)
  const failedDeliveries = Number((await one(
    `SELECT COUNT(*) AS n FROM email_delivery_logs WHERE status = 'failed' AND kind = 'report'`,
  ))?.n || 0)
  const reports = Number((await one('SELECT COUNT(*) AS n FROM audit_reports'))?.n || 0)
  const pendingReports = Number((await one(
    `SELECT COUNT(*) AS n FROM audit_reports r JOIN audit_requests a ON a.id = r.audit_request_id
      WHERE r.approval_status = 'pending' AND a.status = 'completed'`,
  ))?.n || 0)
  const scores = await all(`SELECT overall FROM audit_reports WHERE overall IS NOT NULL ORDER BY fetched_at DESC LIMIT 50`)
  const recentEnquiries = (await all(
    `SELECT a.id, a.status, a.strategy, a.requested_at, a.customer_notes, w.name AS website_name, w.url,
            u.full_name AS customer, u.email
       FROM audit_requests a JOIN websites w ON w.id = a.website_id JOIN users u ON u.id = a.user_id
      ORDER BY a.requested_at DESC LIMIT 8`,
  )).map(requestShape)
  const recentActivity = await all(
    `SELECT id, actor_email, actor_role, action, entity_type, entity_id, created_at
       FROM activity_logs ORDER BY created_at DESC LIMIT 10`,
  )
  const recentCustomers = await all(
    `SELECT id, full_name, email, company, created_at, email_verified_at FROM users
      WHERE role = 'customer' ORDER BY created_at DESC LIMIT 6`,
  )
  res.json({
    customers,
    pendingEnquiries,
    pendingAuditApprovals,
    pendingAuditRequests,
    completedAudits: completed,
    failedDeliveries,
    reports,
    pendingReports,
    avgScore: scores.length ? Math.round(scores.reduce((s, r) => s + r.overall, 0) / scores.length) : null,
    recentCustomers,
    recentEnquiries,
    recentAudits: recentEnquiries,
    recentActivity,
    email: { configured: mailConfigured(), ...sandboxNotice() },
    // legacy keys the existing dashboard reads
    audits: { total: completed, pending: pendingEnquiries, completed, failed: failedCount },
    unreadMailFailures: failedDeliveries,
  })
}))

/* ── customers ─────────────────────────────────────────────────────────── */
router.get('/customers', requireRole('support'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim()
  const params = []
  let searchSql = ''
  if (q) {
    const like = `%${q}%`
    searchSql = `AND (LOWER(u.email) LIKE LOWER(?) OR LOWER(u.full_name) LIKE LOWER(?) OR LOWER(COALESCE(u.company, '')) LIKE LOWER(?) OR LOWER(COALESCE(u.company_name, '')) LIKE LOWER(?))`
    params.push(like, like, like, like)
  }
  const rows = await all(
    `SELECT u.id, u.full_name, u.email, u.company, u.phone, u.status, u.role, u.created_at,
            u.email_verified_at,
            (SELECT COUNT(*) FROM websites w WHERE w.customer_id = u.id) AS websites,
            (SELECT COUNT(*) FROM audit_requests a WHERE a.customer_id = u.id) AS audits,
            (SELECT MAX(r.fetched_at) FROM audit_reports r WHERE r.customer_id = u.id) AS last_report
       FROM users u
      WHERE u.role = 'customer'
        ${searchSql}
      ORDER BY u.created_at DESC LIMIT 200`,
    ...params,
  )
  res.json({ customers: rows })
}))

router.get('/customers/:id', requireRole('support'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Customer not found.' })
  const user = await one(
    `SELECT id, full_name, email, company, company_name, phone, status, role, created_at, email_verified_at
       FROM users WHERE id = ?`, req.params.id,
  )
  if (!user) return res.status(404).json({ error: 'Customer not found.' })
  const websites = await all(
    `SELECT w.*, (SELECT overall FROM audit_reports r WHERE r.website_id = w.id ORDER BY r.fetched_at DESC LIMIT 1) AS latest_score
       FROM websites w WHERE w.customer_id = ? ORDER BY w.created_at DESC`, user.id,
  )
  const audits = (await all(
    `SELECT a.*, w.name AS website_name, w.url, r.id AS report_id, r.overall
       FROM audit_requests a JOIN websites w ON w.id = a.website_id
       LEFT JOIN audit_reports r ON r.audit_request_id = a.id
      WHERE a.customer_id = ? ORDER BY a.requested_at DESC LIMIT 50`, user.id,
  )).map((a) => ({ ...a, status: toStatus(a.status) }))
  const reports = await all(
    `SELECT r.id, r.url, r.overall, r.mobile_scores, r.desktop_scores, r.audited_at, r.fetched_at, w.name AS website_name
       FROM audit_reports r JOIN websites w ON w.id = r.website_id
      WHERE r.customer_id = ? ORDER BY r.fetched_at DESC LIMIT 25`, user.id,
  )
  const emails = await all('SELECT * FROM email_delivery_logs WHERE customer_id = ? ORDER BY created_at DESC LIMIT 25', user.id)
  const activity = await all('SELECT * FROM activity_logs WHERE actor_user_id = ? ORDER BY created_at DESC LIMIT 25', user.id)
  res.json({ customer: user, websites, audits, reports, emails, activity })
}))

router.patch('/customers/:id', requireRole('admin'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Customer not found.' })
  const user = await one('SELECT * FROM users WHERE id = ?', req.params.id)
  if (!user) return res.status(404).json({ error: 'Customer not found.' })
  if (user.role !== 'customer' && req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only a super admin can modify staff accounts.' })
  }
  const status = req.body?.status
  if (status && !['active', 'suspended'].includes(status)) return res.status(400).json({ error: 'Invalid status.' })
  if (status) {
    await run(`UPDATE users SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, status, user.id)
    if (status === 'suspended') await run('DELETE FROM sessions WHERE user_id = ?', user.id)
    await audit(req.user, `CUSTOMER_${status.toUpperCase()}`, 'users', user.id, {}, req.ip)
  }
  res.json({ customer: await one('SELECT id, email, status FROM users WHERE id = ?', user.id) })
}))

router.patch('/staff/:id/role', requireRole('super_admin'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'User not found.' })
  const role = req.body?.role
  if (!['customer', 'support', 'admin', 'super_admin'].includes(role)) return res.status(400).json({ error: 'Invalid role.' })
  const target = await one('SELECT * FROM users WHERE id = ?', req.params.id)
  if (!target) return res.status(404).json({ error: 'User not found.' })
  if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot change your own role.' })
  await run(`UPDATE users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, role, target.id)
  await audit(req.user, 'STAFF_ROLE_CHANGED', 'users', target.id, { from: target.role, to: role }, req.ip)
  res.json({ ok: true, role })
}))

/* ── audit enquiries ───────────────────────────────────────────────────── */
async function enquiryRows(req) {
  const status = String(req.query.status || '').trim()
  const stage = String(req.query.enquiry_status || '').trim()
  const q = String(req.query.q || '').trim()
  const mapped = toStatus(status)
  const where = []
  const params = []
  if (mapped) {
    where.push('a.status = ?')
    params.push(mapped)
  }
  if (stage) {
    where.push('a.enquiry_status = ?')
    params.push(stage)
  }
  if (q) {
    const like = `%${q}%`
    where.push(`(LOWER(w.url) LIKE LOWER(?) OR LOWER(w.name) LIKE LOWER(?) OR LOWER(u.email) LIKE LOWER(?) OR LOWER(u.full_name) LIKE LOWER(?))`)
    params.push(like, like, like, like)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const rows = await all(
    `SELECT a.*, w.name AS website_name, w.display_name, w.url, w.normalized_domain,
            u.full_name AS customer, u.email, u.company,
            r.id AS report_id, r.overall,
            (SELECT full_name FROM users WHERE id = a.assigned_admin_id) AS assigned_admin
       FROM audit_requests a
       JOIN websites w ON w.id = a.website_id
       JOIN users u ON u.id = a.user_id
       LEFT JOIN audit_reports r ON r.audit_request_id = a.id
      ${whereSql}
      ORDER BY CASE a.status WHEN 'pending_admin_approval' THEN 0 WHEN 'pending' THEN 1
                WHEN 'audit_in_progress' THEN 2 WHEN 'in_progress' THEN 2 WHEN 'running' THEN 2
                WHEN 'audit_failed' THEN 3 WHEN 'failed' THEN 3 ELSE 4 END, a.requested_at DESC
      LIMIT 200`,
    ...params,
  )
  return rows.map((r) => ({ ...r, status: toStatus(r.status) }))
}

router.get(['/enquiries', '/audits'], requireRole('support'), wrap(async (req, res) => {
  const rows = await enquiryRows(req)
  res.json({ enquiries: rows, audits: rows })
}))

async function enquiryDetail(enquiryId) {
  if (!isUuid(enquiryId)) return null
  const row = await one(
    `SELECT a.*, w.name AS website_name, w.display_name, w.url, w.normalized_domain,
            u.full_name AS customer, u.email, u.id AS customer_id, u.company, u.phone
       FROM audit_requests a JOIN websites w ON w.id = a.website_id JOIN users u ON u.id = a.user_id
      WHERE a.id = ?`, enquiryId,
  )
  if (!row) return null
  const report = row.status === 'completed'
    ? await one('SELECT * FROM audit_reports WHERE audit_request_id = ?', row.id)
    : null
  const notes = await all(
    `SELECT n.*, u.full_name AS author FROM admin_notes n LEFT JOIN users u ON u.id = n.author_id
      WHERE n.audit_request_id = ? ORDER BY n.created_at DESC`, row.id,
  )
  const emails = report
    ? await all('SELECT * FROM email_delivery_logs WHERE report_id = ? ORDER BY created_at DESC', report.id)
    : []
  return {
    audit: { ...row, status: toStatus(row.status) },
    enquiry: { ...row, status: toStatus(row.status) },
    report: report ? { ...reportShape(report), website_name: row.website_name, customer: row.customer, email: row.email } : null,
    raw_report: report || null,
    notes,
    emails,
    email: { configured: mailConfigured(), ...sandboxNotice() },
  }
}

router.get(['/enquiries/:id', '/audits/:id'], requireRole('support'), wrap(async (req, res) => {
  const detail = await enquiryDetail(req.params.id)
  if (!detail) return res.status(404).json({ error: 'Audit enquiry not found.' })
  res.json(detail)
}))

router.patch(['/enquiries/:id', '/audits/:id/status'], requireRole('admin'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Audit enquiry not found.' })
  const row = await one('SELECT * FROM audit_requests WHERE id = ?', req.params.id)
  if (!row) return res.status(404).json({ error: 'Audit enquiry not found.' })
  const patch = {}
  if (req.body?.status !== undefined) {
    return res.status(409).json({ error: 'Audit request status changes require the approve, reject, or retry action.' })
  }
  if (req.body?.enquiry_status !== undefined) {
    if (!validEnquiryStages.includes(req.body.enquiry_status)) {
      return res.status(400).json({ error: 'Invalid enquiry stage.' })
    }
    patch.enquiry_status = req.body.enquiry_status
  }
  if (req.body?.internal_admin_notes !== undefined) {
    patch.internal_admin_notes = String(req.body.internal_admin_notes).slice(0, 5000) || null
  }
  if (req.body?.assigned_admin_id !== undefined) {
    const assignee = req.body.assigned_admin_id && isUuid(req.body.assigned_admin_id)
      ? await one(`SELECT id FROM users WHERE id = ? AND role IN ('support','admin','super_admin')`, req.body.assigned_admin_id)
      : null
    if (req.body.assigned_admin_id && !assignee) return res.status(400).json({ error: 'Assigned admin not found.' })
    patch.assigned_admin_id = assignee?.id || null
  }
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update.' })
  const sets = Object.keys(patch).map((k) => `${k} = ?`).join(', ')
  await run(`UPDATE audit_requests SET ${sets}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, ...Object.values(patch), row.id)
  const action = patch.enquiry_status ? 'ENQUIRY_STAGE_UPDATED' : 'ENQUIRY_UPDATED'
  await audit(req.user, action, 'audit_requests', row.id,
    { ...patch, status: toStatus(row.status), previous_enquiry_status: row.enquiry_status }, req.ip)
  res.json(await enquiryDetail(row.id))
}))

router.post(['/enquiries/:id/notes', '/audits/:id/notes'], requireRole('support'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Audit enquiry not found.' })
  const body = String(req.body?.body || '').trim()
  if (body.length < 2 || body.length > 2000) return res.status(400).json({ error: 'Note must be 2–2000 characters.' })
  const row = await one('SELECT id FROM audit_requests WHERE id = ?', req.params.id)
  if (!row) return res.status(404).json({ error: 'Audit enquiry not found.' })
  await run('INSERT INTO admin_notes (id, audit_request_id, author_id, body) VALUES (?,?,?,?)', id(), row.id, req.user.id, body)
  await audit(req.user, 'ADMIN_NOTE_ADDED', 'audit_requests', row.id)
  res.status(201).json({ ok: true })
}))

router.post('/audit-requests/:id/approve', requireRole('admin'), sendLimit, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Audit enquiry not found.' })
  const claimId = id()
  const reservation = reserveApprovedAudit(req.params.id, claimId)
  if (!reservation) return res.status(409).json({ error: 'This audit is already queued for execution.' })
  let previous
  let claimed
  try {
    claimed = await tx(async () => {
      previous = await one(
        `SELECT status, started_at, execution_claim_id, completed_at, error, assigned_admin_id FROM audit_requests
          WHERE id = ? AND status IN ('pending_admin_approval','pending')`,
        req.params.id,
      )
      if (!previous) return false
      const result = await run(
        `UPDATE audit_requests
            SET status = 'audit_in_progress', started_at = CURRENT_TIMESTAMP, execution_claim_id = ?,
                completed_at = NULL, error = NULL,
                assigned_admin_id = COALESCE(assigned_admin_id, ?), updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = ?`,
        claimId, req.user.id, req.params.id, previous.status,
      )
      if (!result.changes) return false
      await audit(req.user, 'AUDIT_REQUEST_APPROVED', 'audit_requests', req.params.id,
        { previous_status: previous.status, status: 'audit_in_progress' }, req.ip)
      return true
    })
  } catch (error) {
    reservation.release()
    throw error
  }
  if (!claimed) {
    reservation.release()
    const current = await one('SELECT status FROM audit_requests WHERE id = ?', req.params.id)
    return current
      ? res.status(409).json({ error: `This request is ${current.status} and cannot be approved.` })
      : res.status(404).json({ error: 'Audit enquiry not found.' })
  }
  try {
    reservation.dispatch({ ...req.user, ip: req.ip }, baseUrl(req))
  } catch (error) {
    reservation.release()
    await restoreUndispatchedAuditAttempt(
      req.params.id, claimId, previous, req.user, 'AUDIT_APPROVAL_DISPATCH_FAILED', req.ip,
    )
    console.error('[audit] approved request dispatch failed:', error.message)
    return res.status(503).json({ error: 'The audit could not be dispatched. The request remains available for approval.' })
  }
  res.status(202).json({ ok: true, status: 'audit_in_progress', id: req.params.id })
}))

router.post('/audit-requests/:id/reject', requireRole('admin'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Audit enquiry not found.' })
  const reason = String(req.body?.reason || '').trim().slice(0, 500)
  if (!reason) return res.status(400).json({ error: 'Enter a rejection reason.' })
  const rejected = await tx(async () => {
    const pending = await one(
      `SELECT status FROM audit_requests WHERE id = ? AND status IN ('pending_admin_approval','pending')`,
      req.params.id,
    )
    if (!pending) return false
    const result = await run(
      `UPDATE audit_requests
          SET status = 'rejected', error = ?, completed_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = ?`,
      reason, req.params.id, pending.status,
    )
    if (!result.changes) return false
    await audit(req.user, 'AUDIT_REQUEST_REJECTED', 'audit_requests', req.params.id,
      { previous_status: pending.status, status: 'rejected', reason }, req.ip)
    return true
  })
  if (!rejected) {
    const current = await one('SELECT status FROM audit_requests WHERE id = ?', req.params.id)
    return current
      ? res.status(409).json({ error: `This request is ${current.status} and cannot be rejected.` })
      : res.status(404).json({ error: 'Audit enquiry not found.' })
  }
  res.json({ ok: true, status: 'rejected' })
}))

router.post('/audit-requests/:id/retry', requireRole('admin'), sendLimit, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Audit enquiry not found.' })
  const claimId = id()
  const reservation = reserveApprovedAudit(req.params.id, claimId)
  if (!reservation) return res.status(409).json({ error: 'This audit is already queued for execution.' })
  let claimed
  let failedRequest
  try {
    claimed = await tx(async () => {
      failedRequest = await one(
        `SELECT status, started_at, execution_claim_id, completed_at, error, assigned_admin_id FROM audit_requests
          WHERE id = ? AND status IN ('audit_failed','failed')`,
        req.params.id,
      )
      if (!failedRequest) return false
      const result = await run(
        `UPDATE audit_requests
            SET status = 'audit_in_progress', started_at = CURRENT_TIMESTAMP, execution_claim_id = ?,
                completed_at = NULL, error = NULL, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = ?
            AND NOT EXISTS (
              SELECT 1 FROM audit_requests active
               WHERE active.website_id = audit_requests.website_id
                 AND active.id <> audit_requests.id
                 AND active.status IN ('pending','pending_admin_approval','in_progress','audit_in_progress','running')
            )`,
        claimId, req.params.id, failedRequest.status,
      )
      if (!result.changes) return false
      await audit(req.user, 'AUDIT_RETRY_STARTED', 'audit_requests', req.params.id,
        { previous_status: failedRequest.status, status: 'audit_in_progress' }, req.ip)
      return true
    })
  } catch (error) {
    reservation.release()
    if (error?.constraint === 'idx_audit_requests_one_active_per_website'
      || /UNIQUE constraint failed: audit_requests\.website_id/.test(error?.message || '')) {
      return res.status(409).json({ error: 'Another audit for this website is already in progress.' })
    }
    throw error
  }
  if (!claimed) {
    reservation.release()
    const current = await one('SELECT status, website_id FROM audit_requests WHERE id = ?', req.params.id)
    if (current && ['audit_failed', 'failed'].includes(current.status)) {
      const active = await one(
        `SELECT id FROM audit_requests
          WHERE website_id = ? AND id <> ?
            AND status IN ('pending','pending_admin_approval','in_progress','audit_in_progress','running')`,
        current.website_id, req.params.id,
      )
      if (active) return res.status(409).json({ error: 'Another audit for this website is already in progress.' })
    }
    return current
      ? res.status(409).json({ error: `This request is ${current.status} and cannot be retried.` })
      : res.status(404).json({ error: 'Audit enquiry not found.' })
  }
  try {
    reservation.dispatch({ ...req.user, ip: req.ip }, baseUrl(req))
  } catch (error) {
    reservation.release()
    await restoreUndispatchedAuditAttempt(
      req.params.id, claimId, failedRequest, req.user, 'AUDIT_RETRY_DISPATCH_FAILED', req.ip,
    )
    console.error('[audit] retry dispatch failed:', error.message)
    return res.status(503).json({ error: 'The retry could not be dispatched. The request remains available for retry.' })
  }
  res.status(202).json({ ok: true, status: 'audit_in_progress', id: req.params.id })
}))

/* keep the older admin surface working */
router.get('/audits', requireRole('support'), wrap(async (req, res) => {
  const rows = await enquiryRows(req)
  res.json({ audits: rows })
}))

/* ── reports ───────────────────────────────────────────────────────────── */
function adminReportMeta(r) {
  return {
    ...reportShape(r),
    approval_status: r.approval_status || 'pending',
    approved_at: r.approved_at || null,
    rejected_at: r.rejected_at || null,
    reviewed_by: r.reviewed_by || null,
    reviewer_name: r.reviewer_name || null,
    rejection_reason: r.rejection_reason || null,
    approval_notified_at: r.approval_notified_at || null,
  }
}

router.get('/reports', requireRole('support'), wrap(async (req, res) => {
  const approval = String(req.query.approval_status || '').trim()
  const where = ['pending', 'approved', 'rejected'].includes(approval) ? `WHERE r.approval_status = ?` : ''
  const params = where ? [approval] : []
  const rows = await all(
    `SELECT r.*, w.name AS website_name, u.full_name AS customer, u.email AS customer_email,
            rev.full_name AS reviewer_name
       FROM audit_reports r
       JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
       JOIN websites w ON w.id = r.website_id
       JOIN users u ON u.id = r.user_id
       LEFT JOIN users rev ON rev.id = r.reviewed_by
      ${where ? `${where} AND a.status = 'completed'` : 'WHERE a.status = \'completed\''}
      ORDER BY CASE r.approval_status WHEN 'pending' THEN 0 WHEN 'rejected' THEN 1 ELSE 2 END, r.fetched_at DESC
      LIMIT 200`,
    ...params,
  )
  res.json({
    reports: rows.map((r) => ({
      ...adminReportMeta(r), website_name: r.website_name, customer: r.customer, customer_email: r.customer_email,
    })),
  })
}))

router.get('/reports/:id', requireRole('support'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Report not found.' })
  const report = await one(
    `SELECT r.*, rev.full_name AS reviewer_name
       FROM audit_reports r
       JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
       LEFT JOIN users rev ON rev.id = r.reviewed_by
      WHERE r.id = ?`,
    req.params.id,
  )
  if (!report) return res.status(404).json({ error: 'Report not found.' })
  const detail = await enquiryDetail(report.audit_request_id)
  if (!detail) return res.status(404).json({ error: 'Report not found.' })
  res.json({
    ...detail,
    report: {
      ...adminReportMeta(report),
      website_name: detail.audit.website_name,
    },
  })
}))

router.post('/reports/:id/approve', requireRole('admin'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Report not found.' })
  const existing = await one(
    `SELECT r.* FROM audit_reports r JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.id = ?`, req.params.id,
  )
  if (!existing) return res.status(404).json({ error: 'Report not found.' })

  const previousStatus = existing.approval_status || 'pending'
  const expectedStatus = req.body?.expected_status ?? 'pending'
  if (!['pending', 'approved', 'rejected'].includes(expectedStatus)) {
    return res.status(400).json({ error: 'Invalid expected report approval status.' })
  }
  if (previousStatus === 'approved') {
    return res.json({ ok: true, notified: false, report: adminReportMeta(existing) })
  }
  if (previousStatus !== expectedStatus) {
    return res.status(409).json({ error: `This report is ${previousStatus}; refresh before approving it.` })
  }
  const approval = await tx(async () => {
    const transitioned = await run(
      `UPDATE audit_reports
          SET approval_status = 'approved',
              approved_at = COALESCE(approved_at, CURRENT_TIMESTAMP),
              rejected_at = NULL,
              rejection_reason = NULL,
              reviewed_by = ?,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND approval_status = ?`,
      req.user.id, existing.id, expectedStatus,
    )
    if (!transitioned.changes) return null
    await audit(req.user, 'REPORT_APPROVED', 'audit_reports', existing.id,
      { previous_status: previousStatus }, req.ip)
    const claimed = await run(
      `UPDATE audit_reports
          SET approval_notified_at = CURRENT_TIMESTAMP
        WHERE id = ? AND approval_status = 'approved' AND approval_notified_at IS NULL`,
      existing.id,
    )
    return { notificationClaimed: !!claimed.changes }
  })

  if (!approval) {
    const current = await one('SELECT * FROM audit_reports WHERE id = ?', existing.id)
    if (!current) return res.status(404).json({ error: 'Report not found.' })
    if (current.approval_status !== 'approved') {
      return res.status(409).json({ error: `This report is ${current.approval_status} and cannot be approved.` })
    }
    return res.json({ ok: true, notified: false, report: adminReportMeta(current) })
  }

  let notified = false
  if (approval.notificationClaimed) {
    try {
      const customer = await one('SELECT * FROM users WHERE id = ?', existing.customer_id || existing.user_id)
      const site = await one('SELECT name, display_name FROM websites WHERE id = ?', existing.website_id)
      const siteName = site?.display_name || site?.name || existing.url
      if (customer) {
        await notify(customer, {
          type: 'report',
          title: 'Audit report approved',
          body: `Your audit report for ${siteName} has been approved and is ready to view.`,
          link: `/dashboard/reports/${existing.id}`,
        })
        const prefs = safeJson(customer.notification_prefs, {})
        if (prefs.email_reports !== false && prefs.email_audits !== false && mailConfigured()) {
          await sendMail({
            to: customer.email,
            ...templates.reportApproved(customer.full_name.split(' ')[0], siteName, existing.id, baseUrl(req)),
            userId: customer.id,
            sentBy: req.user.id,
          })
        }
        notified = true
      }
    } catch (err) {
      console.error('[admin] approval notification failed (non-fatal):', err.message)
    }
  }

  const updated = await one(
    `SELECT r.*, rev.full_name AS reviewer_name
       FROM audit_reports r LEFT JOIN users rev ON rev.id = r.reviewed_by
      WHERE r.id = ?`,
    existing.id,
  )
  res.json({ ok: true, notified, report: adminReportMeta(updated) })
}))

router.post('/reports/:id/reject', requireRole('admin'), wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Report not found.' })
  const existing = await one(
    `SELECT r.* FROM audit_reports r JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.id = ?`, req.params.id,
  )
  if (!existing) return res.status(404).json({ error: 'Report not found.' })
  const reason = String(req.body?.reason || '').trim().slice(0, 500)
  if (!reason) return res.status(400).json({ error: 'Enter a rejection reason.' })

  const previousStatus = existing.approval_status || 'pending'
  const expectedStatus = req.body?.expected_status ?? 'pending'
  if (!['pending', 'approved', 'rejected'].includes(expectedStatus)) {
    return res.status(400).json({ error: 'Invalid expected report approval status.' })
  }
  if (previousStatus === 'rejected') return res.json({ ok: true, report: adminReportMeta(existing) })
  if (previousStatus !== expectedStatus) {
    return res.status(409).json({ error: `This report is ${previousStatus}; refresh before rejecting it.` })
  }
  const rejected = await tx(async () => {
    const transitioned = await run(
      `UPDATE audit_reports
          SET approval_status = 'rejected',
              rejected_at = CURRENT_TIMESTAMP,
              approved_at = NULL,
              reviewed_by = ?,
              rejection_reason = ?,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND approval_status = ?`,
      req.user.id, reason, existing.id, expectedStatus,
    )
    if (!transitioned.changes) return false
    await audit(req.user, 'REPORT_REJECTED', 'audit_reports', existing.id, {
      previous_status: previousStatus,
      reason,
    }, req.ip)
    return true
  })

  if (!rejected) {
    const current = await one('SELECT * FROM audit_reports WHERE id = ?', existing.id)
    if (!current) return res.status(404).json({ error: 'Report not found.' })
    if (current.approval_status !== 'rejected') {
      return res.status(409).json({ error: `This report is ${current.approval_status} and cannot be rejected.` })
    }
    return res.json({ ok: true, report: adminReportMeta(current) })
  }

  const updated = await one(
    `SELECT r.*, rev.full_name AS reviewer_name
       FROM audit_reports r LEFT JOIN users rev ON rev.id = r.reviewed_by
      WHERE r.id = ?`,
    existing.id,
  )
  res.json({ ok: true, report: adminReportMeta(updated) })
}))

async function pdfBundle(reportId) {
  if (!isUuid(reportId)) return null
  const exists = await one(
    `SELECT r.id FROM audit_reports r JOIN audit_requests a ON a.id = r.audit_request_id AND a.status = 'completed'
      WHERE r.id = ?`, reportId,
  )
  if (!exists) return null
  return reportFile(reportId)
}

router.get('/reports/:id/pdf', requireRole('support'), wrap(async (req, res) => {
  const bundle = await pdfBundle(req.params.id)
  if (!bundle) return res.status(404).json({ error: 'Report not found.' })
  const name = (bundle.website?.display_name || bundle.website?.name || 'site').replace(/[^a-z0-9]+/gi, '-')
  const rawDate = bundle.report.audited_at || bundle.report.fetched_at
  const date = (rawDate instanceof Date ? rawDate.toISOString() : String(rawDate || '')).slice(0, 10)
  res.setHeader('Content-Type', 'application/pdf')
  res.setHeader('Content-Disposition', `attachment; filename="Inspectra-${name}-${date}.pdf"`)
  res.send(bundle.buf)
}))

/** Regenerate the branded PDF and record where the file was stored. */
router.post('/reports/:id/pdf', requireRole('admin'), wrap(async (req, res) => {
  const bundle = await pdfBundle(req.params.id)
  if (!bundle) return res.status(404).json({ error: 'Report not found.' })
  await run(`UPDATE audit_reports SET pdf_file_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    bundle.file, req.params.id)
  await audit(req.user, 'REPORT_PDF_GENERATED', 'audit_reports', req.params.id, {}, req.ip)
  res.json({ ok: true, bytes: bundle.buf.length, generated_at: new Date().toISOString() })
}))

/* ── manual report email ───────────────────────────────────────────────── */
function reportEmail(report, website, user, base) {
  const m = safeJson(report.mobile_scores, {})
  const d = safeJson(report.desktop_scores, {})
  const rowsHtml = [['Mobile', m], ['Desktop', d]].flatMap(([label, s]) =>
    s && Object.keys(s).length
      ? [[`${label} performance`, s.performance], [`${label} accessibility`, s.accessibility],
         [`${label} best practices`, s.best_practices], [`${label} SEO`, s.seo]]
      : []).map(([k, v]) =>
      `<tr><td style="padding:6px 0;border-bottom:1px solid #D5E0F0;font-size:13px;color:#425575">${k}</td>
           <td style="padding:6px 0;border-bottom:1px solid #D5E0F0;font-size:13px;font-weight:700;text-align:right;color:#0A1628">${v ?? '—'}/100</td></tr>`).join('')
  return {
    subject: `Your Inspectra Technologies report — ${website.display_name || website.name} (${report.overall ?? '—'}/100)`,
    html: layout({
      heading: 'Your website health report is attached',
      intro: `Hi ${user.full_name.split(' ')[0]}, here is the completed Inspectra Technologies audit for <strong>${website.display_name || website.name}</strong> (${report.url}).`,
      body: `${rowsHtml ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:8px 0 4px">${rowsHtml}</table>` : ''}
        <p style="font-size:12.5px;color:#64748B;margin:14px 0 0">The full branded PDF is attached. Findings are Lighthouse measurements for a single run on each device; network conditions can change scores.</p>`,
      cta: 'Open the report', ctaUrl: `${base}/dashboard/reports/${report.id}`,
      footerNote: 'You are receiving this report because you requested an audit in Inspectra Technologies.',
    }),
  }
}

/** Locked recipient: always the email stored on the customer record. */
async function recipientFor(reportId) {
  const report = await reportBundle(reportId)
  if (!report) return null
  const website = await one('SELECT * FROM websites WHERE id = ?', report.website_id)
  const user = await one('SELECT * FROM users WHERE id = ?', report.user_id)
  if (!user) return null
  return { report, website, user, recipient: user.email }
}

router.post('/reports/:id/send', requireRole('admin'), sendLimit, wrap(async (req, res) => {
  const bundle = await pdfBundle(req.params.id)
  if (!bundle) return res.status(404).json({ error: 'Report not found.' })
  if ((bundle.report.approval_status || 'pending') !== 'approved') {
    return res.status(409).json({ error: 'Approve this report before emailing it to the customer.' })
  }
  const locked = await recipientFor(req.params.id)
  // The request body's email is ignored by design: the recipient comes from the DB.
  const { report, website, user } = locked
  const mail = reportEmail(report, website, user, baseUrl(req))
  const result = await sendMail({
    to: user.email, subject: mail.subject, html: mail.html, kind: 'report',
    attachments: [{ filename: `Inspectra-Report-${(website.display_name || website.name).replace(/[^a-z0-9]+/gi, '-')}.pdf`,
      content: bundle.buf.toString('base64') }],
    userId: user.id, reportId: report.id, sentBy: req.user.id,
  })
  if (result.ok) {
    await notify(user, {
      type: 'report', title: 'Report emailed to you',
      body: `Your Inspectra Technologies report for ${website.display_name || website.name} was sent to ${user.email}.`,
      link: `/dashboard/reports/${report.id}`,
    })
    await audit(req.user, 'REPORT_EMAIL_SENT', 'audit_reports', report.id, { recipient: user.email, log: result.logId }, req.ip)
  } else {
    await audit(req.user, 'REPORT_EMAIL_FAILED', 'audit_reports', report.id,
      { recipient: user.email, error: result.error }, req.ip)
  }
  res.status(result.status === 'duplicate' ? 409 : result.ok ? 200 : 502).json({
    ...result,
    recipient: user.email,
    sandbox_notice: sandboxNotice().message,
    message: result.ok ? `Report sent to ${user.email}.`
      : result.status === 'failed' && !mailConfigured()
        ? 'Email is not configured. Set RESEND_API_KEY and RESEND_FROM_EMAIL, then retry.'
        : `Email failed: ${result.error}`,
  })
}))

router.post('/email-logs/:id/retry', requireRole('admin'), sendLimit, wrap(async (req, res) => {
  if (!isUuid(req.params.id)) return res.status(404).json({ error: 'Delivery log not found.' })
  const log = (await one('SELECT * FROM email_delivery_logs WHERE id = ?', req.params.id))
    || (await one('SELECT * FROM email_logs WHERE id = ?', req.params.id))
  if (!log) return res.status(404).json({ error: 'Delivery log not found.' })
  if (log.status === 'sent') return res.status(409).json({ error: 'This email was already delivered.' })
  const reportId = log.report_id
  if (!reportId) return res.status(400).json({ error: 'Only report emails can be retried from this view.' })
  const bundle = await pdfBundle(reportId)
  if (!bundle) return res.status(404).json({ error: 'Report no longer exists.' })
  if ((bundle.report.approval_status || 'pending') !== 'approved') {
    return res.status(409).json({ error: 'Approve this report before emailing it to the customer.' })
  }
  const locked = await recipientFor(reportId)
  if (!locked) return res.status(404).json({ error: 'Customer record no longer exists.' })
  const mail = reportEmail(locked.report, locked.website, locked.user, baseUrl(req))
  const result = await sendMail({
    to: locked.user.email, subject: mail.subject, html: mail.html, kind: 'report',
    attachments: [{ filename: 'Inspectra-Report.pdf', content: bundle.buf.toString('base64') }],
    userId: locked.user.id, reportId, sentBy: req.user.id,
  })
  if (result.status === 'duplicate') return res.status(409).json({ error: result.error })
  await run(`UPDATE email_delivery_logs SET retry_count = retry_count + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    log.id)
  if (!mailConfigured()) return res.status(502).json({ ...result, error: 'Email delivery is not configured on this deployment.' })
  await audit(req.user, 'EMAIL_RETRIED', 'email_delivery_logs', log.id,
    { ok: result.ok, retry_count: (log.retry_count || 0) + 1 }, req.ip)
  res.status(result.ok ? 200 : 502).json({ ...result, recipient: locked.user.email })
}))

router.get(['/emails', '/email-logs', '/logs/emails'], requireRole('support'), wrap(async (req, res) => {
  const status = String(req.query.status || '').trim()
  const params = []
  let whereSql = ''
  if (status) {
    whereSql = 'WHERE e.status = ?'
    params.push(status)
  }
  const rows = await all(
    `SELECT e.*, u.full_name AS customer, r.url AS report_url
       FROM email_delivery_logs e
       LEFT JOIN users u ON u.id = e.customer_id
       LEFT JOIN audit_reports r ON r.id = e.report_id
      ${whereSql}
      ORDER BY e.created_at DESC LIMIT 200`, ...params,
  )
  res.json({
    emails: rows.map((r) => ({
      ...r, to_email: r.recipient_email, user_id: r.customer_id, provider_id: r.provider_message_id,
      error: r.error_message, sent_by: r.triggered_by_admin_id,
    })),
    configured: mailConfigured(),
    ...sandboxNotice(),
  })
}))

/* ── activity logs ─────────────────────────────────────────────────────── */
router.get(['/logs', '/activity'], requireRole('support'), wrap(async (req, res) => {
  const q = String(req.query.q || '').trim()
  const action = String(req.query.action || '').trim()
  const where = []
  const params = []
  if (action) {
    where.push('LOWER(action) LIKE LOWER(?)')
    params.push(`%${action}%`)
  }
  if (q) {
    const like = `%${q}%`
    where.push(`(LOWER(COALESCE(actor_email, '')) LIKE LOWER(?) OR LOWER(action) LIKE LOWER(?) OR LOWER(COALESCE(entity_type, '')) LIKE LOWER(?))`)
    params.push(like, like, like)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const rows = await all(
    `SELECT id, actor_id, actor_email, actor_role, action, entity_type, entity_id,
            metadata, ip_address, created_at
       FROM activity_logs
      ${whereSql}
      ORDER BY created_at DESC LIMIT 300`,
    ...params,
  )
  const actions = (await all('SELECT DISTINCT action FROM activity_logs ORDER BY action')).map((r) => r.action)
  res.json({
    activity: rows.map((r) => ({ ...r, meta: safeJson(r.metadata, {}), entity: r.entity_type })),
    actions,
  })
}))

router.get('/staff', requireRole('admin'), wrap(async (req, res) => {
  res.json({
    staff: await all(
      `SELECT id, full_name, email, role, status, created_at FROM users
        WHERE role != 'customer' ORDER BY role DESC`,
    ),
  })
}))

/* ── admin enquiry & audit alerts ─────────────────────────────────────── */
router.get('/notifications', requireRole('support'), wrap(async (req, res) => {
  const notifications = await all(
    `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`,
    req.user.id,
  )
  const unread = Number((await one(
    `SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = FALSE`,
    req.user.id,
  ))?.n || 0)
  res.json({ notifications, unread })
}))

router.post('/notifications/read', requireRole('support'), wrap(async (req, res) => {
  const nid = req.body?.id
  if (nid) {
    if (isUuid(String(nid))) {
      await run(`UPDATE notifications SET is_read = TRUE, read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE id = ? AND user_id = ?`, String(nid), req.user.id)
    }
  } else {
    await run(`UPDATE notifications SET is_read = TRUE, read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE user_id = ?`, req.user.id)
  }
  res.json({ ok: true })
}))

export { isStaff, isAdmin }
