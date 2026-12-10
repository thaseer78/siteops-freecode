import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, Play, RefreshCw, Search, ShieldAlert } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import type { AuditRequest } from '../../lib/types'
import { EmptyState, ErrorState, Modal, PageHeader, SkeletonRows, Spinner, Tabs, useToast } from '../../components/ui'
import { formatDate, prettyHost, timeAgo } from '../../lib/format'
import { AuditStatusPill } from '../customer/Websites'

type Filter = 'all' | 'pending_admin_approval' | 'pending' | 'audit_in_progress' | 'audit_failed' | 'failed' | 'completed' | 'rejected'
type StageFilter = 'all' | NonNullable<AuditRequest['enquiry_status']>
const STAGES: Exclude<StageFilter, 'all'>[] = ['new', 'contacted', 'qualified', 'quoted', 'closed', 'spam']

export default function AdminEnquiries() {
  const { user } = useAuth()
  const canOperate = ['admin', 'super_admin'].includes(user?.role || '')
  const { push } = useToast()
  const [rows, setRows] = useState<AuditRequest[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [stage, setStage] = useState<StageFilter>('all')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [rejectRequest, setRejectRequest] = useState<AuditRequest | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  const load = (quiet = false) => {
    if (!quiet) setError(null)
    const query = new URLSearchParams()
    if (filter !== 'all') query.set('status', filter)
    if (stage !== 'all') query.set('enquiry_status', stage)
    if (q.trim()) query.set('q', q.trim())
    api.get<{ enquiries: AuditRequest[] }>(`/admin/enquiries?${query}`)
      .then((r) => setRows(r.enquiries)).catch((e) => setError(e.message))
  }
  useEffect(() => { void load() }, [filter, stage])

  async function runAction(request: AuditRequest, action: 'approve' | 'retry') {
    setBusy(request.id)
    try {
      await api.post(`/admin/audit-requests/${request.id}/${action}`)
      push({
        kind: 'success',
        title: action === 'approve' ? 'Audit request approved' : 'Audit retry started',
        body: action === 'approve'
          ? 'The audit has started and will appear in Pending Report Review when complete.'
          : 'The approved audit is being retried.',
      })
      load(true)
    } catch (e) { push({ kind: 'error', title: action === 'approve' ? 'Could not approve request' : 'Could not retry audit', body: (e as Error).message }) } finally { setBusy(null) }
  }

  async function reject() {
    if (!rejectRequest || !rejectReason.trim()) return
    setBusy(rejectRequest.id)
    try {
      await api.post(`/admin/audit-requests/${rejectRequest.id}/reject`, { reason: rejectReason.trim() })
      push({ kind: 'success', title: 'Audit request rejected', body: 'The audit will not be executed.' })
      setRejectRequest(null)
      setRejectReason('')
      load(true)
    } catch (e) { push({ kind: 'error', title: 'Could not reject request', body: (e as Error).message }) } finally { setBusy(null) }
  }

  return (
    <div>
      <PageHeader eyebrow="Operations" title="Audit enquiries"
        subtitle="Review audit requests, manage internal notes, and track approved audits through execution."
        actions={<button className="btn-ghost" onClick={() => load()}><RefreshCw size={14} /> Refresh</button>} />

      <div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Tabs tabs={[
            { id: 'all', label: 'All' }, { id: 'pending_admin_approval', label: 'Pending approval' }, { id: 'pending', label: 'Legacy pending' },
            { id: 'audit_in_progress', label: 'In progress' }, { id: 'audit_failed', label: 'Audit failed' },
            { id: 'failed', label: 'Legacy failed' },
            { id: 'completed', label: 'Completed' }, { id: 'rejected', label: 'Rejected' },
          ]} value={filter} onChange={setFilter} />
          <label className="sr-only" htmlFor="enquiry-stage-filter">Filter by enquiry stage</label>
          <select id="enquiry-stage-filter" className="input w-full sm:w-44" value={stage} onChange={(e) => setStage(e.target.value as StageFilter)}>
            <option value="all">All enquiry stages</option>
            {STAGES.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
          </select>
        </div>
        <form className="relative w-full xl:w-72" onSubmit={(e) => { e.preventDefault(); load() }}>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <input className="input w-full pl-9" placeholder="Search domain, name or email"
            value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search enquiries" />
        </form>
      </div>

      {error && <div className="card"><ErrorState message={error} onRetry={() => load()} /></div>}
      {!error && rows === null && <div className="card"><SkeletonRows rows={5} /></div>}
      {rows && rows.length === 0 && (
        <div className="card"><EmptyState icon={<Play size={22} />} title="Nothing in this queue"
          body="New customer audit enquiries appear here immediately. Try a different filter or clear the search." /></div>
      )}
      {rows && rows.length > 0 && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full min-w-[860px]">
              <thead><tr className="border-b border-ink-900/[.07]">
                <th className="table-head">Enquiry</th><th className="table-head">Customer</th>
                <th className="table-head">Status</th><th className="table-head">Stage</th><th className="table-head">Assigned</th>
                <th className="table-head">Requested</th><th className="table-head text-right">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-ink-900/[.05]">
                {rows.map((a) => (
                  <tr key={a.id} className="hover:bg-surface2">
                    <td className="table-cell">
                      <Link to={`/admin/enquiries/${a.id}`} className="font-medium text-ink-900 hover:text-primary-700">
                        {a.website_name || prettyHost(a.url)}
                      </Link>
                      <p className="text-[11.5px] text-ink-500">{prettyHost(a.url)} · #{a.id.slice(0, 8).toUpperCase()}</p>
                    </td>
                    <td className="table-cell">
                      <p className="text-ink-800">{a.customer}</p>
                      <p className="text-[11.5px] text-ink-500">{a.email}</p>
                    </td>
                    <td className="table-cell"><AuditStatusPill status={a.status} />
                      {['failed', 'audit_failed'].includes(a.status) && a.error && (
                        <p className="mt-1 max-w-[220px] truncate text-[11px] text-red-600" title={a.error}>{a.error}</p>
                      )}
                    </td>
                    <td className="table-cell">
                      <span className="chip bg-primary-50 text-primary-700">{(a.enquiry_status || 'new').replace('_', ' ')}</span>
                    </td>
                    <td className="table-cell text-ink-600">{a.assigned_admin || '—'}</td>
                    <td className="table-cell whitespace-nowrap text-ink-500" title={formatDate(a.requested_at, true)}>{timeAgo(a.requested_at)}</td>
                    <td className="table-cell">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {a.report_id && (
                          <Link to={`/admin/reports/${a.report_id}`} className="btn-quiet px-2.5 py-1.5 text-[12px]">Report</Link>
                        )}
                        {canOperate && ['pending_admin_approval', 'pending'].includes(a.status) && <>
                          <button className="btn-primary px-2.5 py-1.5 text-[12px]" onClick={() => runAction(a, 'approve')} disabled={!!busy}>
                            {busy === a.id ? <Spinner size={12} /> : 'Approve'}
                          </button>
                          <button className="btn-ghost px-2.5 py-1.5 text-[12px]" onClick={() => { setRejectRequest(a); setRejectReason('') }} disabled={!!busy}>Reject</button>
                        </>}
                        {canOperate && ['audit_failed', 'failed'].includes(a.status) && (
                          <button className="btn-ghost px-2.5 py-1.5 text-[12px]" onClick={() => runAction(a, 'retry')} disabled={!!busy}>
                            {busy === a.id ? <><Spinner size={12} /> Retrying…</> : 'Retry audit'}
                          </button>
                        )}
                        <Link to={`/admin/enquiries/${a.id}`} className="btn-quiet px-2.5 py-1.5 text-[12px]">Open</Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-ink-900/10 bg-white p-4 text-[12px] leading-relaxed text-ink-600">
        <ShieldAlert size={15} className="mt-0.5 shrink-0 text-ink-400" />
        <p>Internal notes and assignments are staff-only. They are never included in customer or mobile API responses.</p>
        <Link to="/admin/logs" className="ml-auto inline-flex shrink-0 items-center gap-1.5 font-semibold text-primary-700 hover:underline">
          <Activity size={12} /> Activity log
        </Link>
      </div>
      <Modal open={!!rejectRequest}
        onClose={() => { setRejectRequest(null); setRejectReason('') }}
        title="Reject audit request"
        description={rejectRequest ? `${rejectRequest.website_name} · ${rejectRequest.customer} (${rejectRequest.email})` : undefined}
        footer={<>
          <button className="btn-ghost" onClick={() => { setRejectRequest(null); setRejectReason('') }}>Cancel</button>
          <button className="btn-primary" onClick={reject} disabled={!rejectReason.trim() || !!busy}>
            {busy === rejectRequest?.id ? <><Spinner size={13} /> Rejecting…</> : 'Reject request'}
          </button>
        </>}
      >
        <label className="block text-[12px] font-medium text-ink-700" htmlFor="enquiry-rejection-reason">Reason (required)</label>
        <textarea id="enquiry-rejection-reason" className="input mt-1.5 min-h-24 resize-y" maxLength={500}
          value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
      </Modal>
    </div>
  )
}
