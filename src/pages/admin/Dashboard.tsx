import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle, ArrowRight, ArrowUpRight, CheckCircle2, Clock3, FileBarChart2, Globe2,
  ListChecks, Mail, Plus, Send, Users, XCircle,
} from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import type { AdminStats, AuditRequest, EmailLog } from '../../lib/types'
import { ErrorState, Modal, SkeletonRows, Spinner, Stat, useToast } from '../../components/ui'
import { formatDate, initials, prettyHost, timeAgo } from '../../lib/format'
import { AuditStatusPill } from '../customer/Websites'

export default function AdminDashboard() {
  const { user } = useAuth()
  const { push } = useToast()
  const canOperate = ['admin', 'super_admin'].includes(user?.role || '')
  const [stats, setStats] = useState<AdminStats | null>(null)
  const [emails, setEmails] = useState<EmailLog[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [requestBusy, setRequestBusy] = useState<string | null>(null)
  const [rejectRequest, setRejectRequest] = useState<AuditRequest | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  const load = () => {
    setError(null)
    api.get<AdminStats>('/admin/overview').then(setStats).catch((e) => setError(e.message))
    api.get<{ emails: EmailLog[] }>('/admin/emails').then((r) => setEmails(r.emails)).catch(() => setEmails([]))
  }
  useEffect(load, [])

  async function approveRequest(request: AuditRequest) {
    setRequestBusy(request.id)
    try {
      await api.post(`/admin/audit-requests/${request.id}/approve`)
      push({ kind: 'success', title: 'Audit request approved', body: 'The audit has started and will appear in Pending Report Review when complete.' })
      load()
    } catch (e) {
      push({ kind: 'error', title: 'Could not approve request', body: (e as Error).message })
    } finally { setRequestBusy(null) }
  }

  async function rejectPendingRequest() {
    if (!rejectRequest || !rejectReason.trim()) return
    setRequestBusy(rejectRequest.id)
    try {
      await api.post(`/admin/audit-requests/${rejectRequest.id}/reject`, { reason: rejectReason.trim() })
      push({ kind: 'success', title: 'Audit request rejected', body: 'The audit will not be executed.' })
      setRejectRequest(null)
      setRejectReason('')
      load()
    } catch (e) {
      push({ kind: 'error', title: 'Could not reject request', body: (e as Error).message })
    } finally { setRequestBusy(null) }
  }

  if (error) return <ErrorState message={error} onRetry={load} />

  const enquiries = stats?.recentEnquiries ?? stats?.recentAudits ?? []
  const sent = emails?.filter((e) => e.status === 'sent').length ?? null
  const attempted = emails?.length ?? 0
  const deliveryRate = sent != null && attempted > 0 ? Math.round((sent / attempted) * 100) : null

  return (
    <div className="animate-rise">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-[26px] font-bold leading-tight tracking-[-.025em] text-ink-900 sm:text-[30px]">
            Admin Dashboard
          </h1>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-600">
            Everything below reflects the live database — {user?.full_name} · {user?.role.replace('_', ' ')}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/admin/enquiries" className="btn-primary">Audit queue <ArrowRight size={14} /></Link>
          <span className="inline-flex items-center gap-2 rounded-lg border border-line bg-[#060D1A] py-1 pl-1.5 pr-3">
            <span className="grid h-7 w-7 place-items-center rounded bg-[#38BDF8] font-mono text-[10.5px] font-bold text-[#060D1A]">
              {initials(user?.full_name || 'A')}
            </span>
            <span className="font-mono text-[11px] font-semibold text-[#F8FAFC]">Admin</span>
          </span>
        </div>
      </div>

      {!stats ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <div key={i} className="card h-[128px]" />)}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Total customers" value={stats.customers} hint="Registered customer accounts" icon={<Users size={16} />} accent="ink" />
            <Stat label="Audit requests" value={stats.audits.total + stats.audits.pending} hint={`${stats.audits.pending} in flight · ${stats.audits.completed} completed`} icon={<ListChecks size={16} />} accent="sky" />
            <Stat label="Reports sent" value={sent == null ? '—' : sent} hint={attempted ? `${attempted} email attempts logged` : 'No email attempts yet'} icon={<Mail size={16} />} accent="mint" />
            <Stat label="Delivery rate" value={deliveryRate == null ? '—' : `${deliveryRate}%`} hint={stats.failedDeliveries ? `${stats.failedDeliveries} failed — needs review` : 'No failed deliveries'} icon={<FileBarChart2 size={16} />} accent={stats.failedDeliveries ? 'amber' : 'ink'} />
          </div>

          <section className="card mt-4 overflow-hidden" aria-labelledby="pending-audit-requests-title">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h2 id="pending-audit-requests-title" className="font-display text-[15.5px] font-bold text-ink-900">Pending Audit Requests</h2>
                <p className="mt-0.5 text-[12px] text-ink-500">These audits have not started; an administrator must approve each request.</p>
              </div>
              <span className="chip bg-[#FFFBEB] text-[#D97706]">{stats.pendingAuditApprovals ?? 0} pending</span>
            </div>
            {(stats.pendingAuditRequests || []).length === 0 ? (
              <p className="px-5 py-8 text-center text-[13px] text-ink-500">No audit requests are awaiting approval.</p>
            ) : (
              <div className="overflow-x-auto scrollbar-thin">
                <table className="w-full min-w-[980px]">
                  <thead><tr className="border-b border-line bg-surface2">
                    <th className="table-head">Website</th>
                    <th className="table-head">Customer</th>
                    <th className="table-head">Submitted</th>
                    <th className="table-head">Request status</th>
                    <th className="table-head">Audit progress</th>
                    <th className="table-head text-right">Actions</th>
                  </tr></thead>
                  <tbody className="divide-y divide-line">
                    {(stats.pendingAuditRequests || []).map((request) => (
                      <tr key={request.id} className="hover:bg-surface2/70">
                        <td className="table-cell">
                          <p className="font-medium text-ink-900">{request.website_name}</p>
                          <a className="block max-w-[280px] break-all font-mono text-[11px] text-primary-700 hover:underline"
                            href={request.url} target="_blank" rel="noopener noreferrer">{request.url}</a>
                        </td>
                        <td className="table-cell">
                          <p className="text-ink-800">{request.customer}</p>
                          <p className="text-[11.5px] text-ink-500">{request.email}</p>
                        </td>
                        <td className="table-cell whitespace-nowrap font-mono text-[12px] text-ink-500">{formatDate(request.requested_at, true)}</td>
                        <td className="table-cell"><span className="chip bg-[#FFFBEB] text-[#D97706]">Pending admin approval</span></td>
                        <td className="table-cell text-ink-500">Not started</td>
                        <td className="table-cell">
                          <div className="flex justify-end gap-1.5">
                            <Link to={`/admin/enquiries/${request.id}`} className="btn-quiet px-2.5 py-1.5 text-[12px]">Review</Link>
                            {canOperate && <>
                              <button className="btn-primary px-2.5 py-1.5 text-[12px]" onClick={() => approveRequest(request)}
                                disabled={!!requestBusy}>
                                {requestBusy === request.id ? <Spinner size={12} /> : 'Approve'}
                              </button>
                              <button className="btn-ghost px-2.5 py-1.5 text-[12px]" onClick={() => { setRejectRequest(request); setRejectReason('') }}
                                disabled={!!requestBusy}>Reject</button>
                            </>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="mt-4 grid gap-4 lg:grid-cols-[1.6fr_.9fr]">
            {/* Recent audit requests table */}
            <div className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <div>
                  <h2 className="font-display text-[15.5px] font-bold text-ink-900">Recent Audit Requests</h2>
                  <p className="mt-0.5 text-[12px] text-ink-500">Newest customer requests across every website</p>
                </div>
                <Link to="/admin/enquiries" className="text-[12px] font-semibold text-primary-700 hover:text-primary-600">Open queue →</Link>
              </div>
              {enquiries.length === 0 ? (
                <p className="px-5 py-12 text-center text-[13px] text-ink-500">No audit requests yet.</p>
              ) : (
                <div className="overflow-x-auto scrollbar-thin">
                  <table className="w-full min-w-[560px]">
                    <thead>
                      <tr className="border-b border-line bg-surface2">
                        <th className="table-head">Website</th>
                        <th className="table-head">Customer</th>
                        <th className="table-head">Status</th>
                        <th className="table-head">Requested</th>
                        <th className="table-head" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {enquiries.slice(0, 6).map((a) => (
                        <tr key={a.id} className="transition hover:bg-surface2/70">
                          <td className="table-cell">
                            <p className="font-medium text-ink-900">{a.website_name}</p>
                            <p className="font-mono text-[11px] text-ink-500">{prettyHost(a.url)}</p>
                          </td>
                          <td className="table-cell text-ink-600">{a.customer}</td>
                          <td className="table-cell"><AuditStatusPill status={a.status} /></td>
                          <td className="table-cell whitespace-nowrap font-mono text-[12px] text-ink-500">{timeAgo(a.requested_at)}</td>
                          <td className="table-cell text-right">
                            <Link to={`/admin/enquiries/${a.id}`} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-primary-700 hover:underline">
                              Open <ArrowRight size={12} />
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Send report card */}
            <div className="flex flex-col gap-4">
              <div className="relative overflow-hidden rounded-xl border border-[#38BDF8]/30 bg-[#060D1A] p-5 text-[#F8FAFC] shadow-card">
                <div className="pointer-events-none absolute inset-0 spatial-grid-dark opacity-45" aria-hidden="true" />
                <span className="relative grid h-10 w-10 place-items-center rounded-lg bg-[#38BDF8] text-[#060D1A]"><Send size={17} /></span>
                <h2 className="relative mt-4 font-display text-[16px] font-bold text-[#F8FAFC]">{canOperate ? 'Send Report' : 'Report delivery'}</h2>
                <p className="relative mt-1 text-[12.5px] leading-relaxed text-[#CBD5E1]">
                  {canOperate
                    ? 'Prepare manual report emails in your own email app for approved reports. Inspectra never sends report PDFs automatically.'
                    : 'Review delivery status and report history. Reports are shared manually by administrators.'}
                </p>
                <Link to="/admin/reports" className="relative mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#38BDF8] px-4 py-2.5 text-[13.5px] font-semibold text-[#060D1A] transition hover:bg-[#7DD3FC]">
                  {canOperate ? 'Send Email' : 'View reports'} <ArrowRight size={14} />
                </Link>
                {stats.email && (
                  <p className="relative mt-2.5 font-mono text-[11px] leading-relaxed text-[#8E8A82]">
                    {stats.email.configured ? `Sender: ${stats.email.sender}` : 'Email is not configured on this deployment.'}
                  </p>
                )}
              </div>

              <div className="card card-pad">
                <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[.1em] text-ink-500">Average score</p>
                <p className="mt-1.5 font-mono text-[32px] font-bold leading-none tabular-nums text-ink-900">{stats.avgScore ?? '—'}</p>
                <p className="mt-1.5 text-[11.5px] text-ink-500">Last 50 completed reports</p>
                <div className="mt-4 space-y-2.5 border-t border-line pt-3.5 text-[12.5px]">
                  <div className="flex items-center justify-between"><span className="inline-flex items-center gap-1.5 text-ink-600"><CheckCircle2 size={13} className="text-[#059669]" />Completed</span><span className="font-mono font-semibold tabular-nums text-ink-900">{stats.audits.completed}</span></div>
                  <Link to="/admin/reports?approval_status=pending" className="flex items-center justify-between rounded-md text-ink-600 transition hover:text-primary-700">
                    <span className="inline-flex items-center gap-1.5"><Clock3 size={13} className="text-[#D97706]" />Pending review</span>
                    <span className="font-mono font-semibold tabular-nums text-ink-900">{stats.pendingReports ?? 0}</span>
                  </Link>
                  <div className="flex items-center justify-between"><span className="inline-flex items-center gap-1.5 text-ink-600"><Clock3 size={13} className="text-[#D97706]" />In flight</span><span className="font-mono font-semibold tabular-nums text-ink-900">{stats.audits.pending}</span></div>
                  <div className="flex items-center justify-between"><span className="inline-flex items-center gap-1.5 text-ink-600"><XCircle size={13} className="text-[#DC2626]" />Failed</span><span className="font-mono font-semibold tabular-nums text-ink-900">{stats.audits.failed}</span></div>
                  <div className="flex items-center justify-between"><span className="inline-flex items-center gap-1.5 text-ink-600"><Mail size={13} className="text-ink-500" />Email issues</span><span className="font-mono font-semibold tabular-nums text-ink-900">{stats.unreadMailFailures}</span></div>
                </div>
                <Link to="/admin/emails" className="mt-3 inline-flex items-center gap-1 text-[12px] font-semibold text-primary-700 hover:underline">Email delivery log <ArrowUpRight size={12} /></Link>
              </div>
            </div>
          </div>

          {stats.unreadMailFailures > 0 && (
            <div className="mt-4 flex items-start gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
              <AlertTriangle size={17} className="mt-0.5 shrink-0 text-[#D97706]" />
              <div className="text-[12.5px] leading-relaxed text-[#92400E]">
                <p className="font-semibold">{stats.unreadMailFailures} email {stats.unreadMailFailures === 1 ? 'attempt was' : 'attempts were'} not delivered</p>
                <p className="mt-0.5">Either the provider rejected the send or <code className="rounded bg-white/70 px-1">RESEND_API_KEY</code> is not configured. Reports are never marked as delivered unless the provider accepted them.</p>
                <Link to="/admin/emails" className="mt-1.5 inline-block font-semibold underline">Review delivery log</Link>
              </div>
            </div>
          )}

          <div className="card mt-4">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <h2 className="font-display text-[15.5px] font-bold text-ink-900">Newest customers</h2>
              <Link to="/admin/customers" className="text-[12px] font-semibold text-primary-700 hover:text-primary-600">All customers →</Link>
            </div>
            {stats.recentCustomers.length === 0 ? <div className="p-0"><SkeletonRows rows={2} /></div> : (
              <div className="overflow-x-auto scrollbar-thin">
                <table className="w-full min-w-[560px]">
                  <thead><tr className="border-b border-line bg-surface2">
                    <th className="table-head">Customer</th><th className="table-head">Company</th>
                    <th className="table-head">Verified</th><th className="table-head">Joined</th><th className="table-head" />
                  </tr></thead>
                  <tbody className="divide-y divide-line">
                    {stats.recentCustomers.map((c) => (
                      <tr key={c.id} className="transition hover:bg-surface2/70">
                        <td className="table-cell"><p className="font-medium text-ink-900">{c.full_name}</p><p className="font-mono text-[11px] text-ink-500">{c.email}</p></td>
                        <td className="table-cell text-ink-600">{c.company || '—'}</td>
                        <td className="table-cell">{c.email_verified_at
                          ? <span className="chip bg-[#ECFDF5] text-[#059669]">verified</span>
                          : <span className="chip bg-[#FFFBEB] text-[#D97706]">pending</span>}</td>
                        <td className="table-cell whitespace-nowrap font-mono text-[12px] text-ink-500">{formatDate(c.created_at)}</td>
                        <td className="table-cell text-right"><Link to={`/admin/customers/${c.id}`} className="text-[12.5px] font-semibold text-primary-700 hover:underline">View</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {[
              { to: '/admin/enquiries', icon: ListChecks, t: 'Process the queue', d: canOperate ? 'Approve requests, track audits, add notes and deliver PDFs.' : 'Review requests and add internal notes.' },
              { to: '/admin/customers', icon: Users, t: 'Support a customer', d: canOperate ? 'Search accounts, review history and manage access.' : 'Search accounts and review audit history.' },
              { to: '/admin/emails', icon: Mail, t: 'Check delivery', d: canOperate ? 'Retry failed report emails with full logs.' : 'Review email delivery outcomes and logs.' },
            ].map((a) => (
              <Link key={a.t} to={a.to}
                className="group flex items-center gap-3 rounded-xl border border-line bg-surface p-4 transition hover:-translate-y-0.5 hover:border-primary-300 hover:shadow-card">
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-primary-200 bg-primary-50 text-primary-700 transition group-hover:bg-primary-600 group-hover:text-white"><a.icon size={16} /></span>
                <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold text-ink-900">{a.t}</span><span className="block text-[11.5px] text-ink-500">{a.d}</span></span>
                <ArrowUpRight size={14} className="text-ink-400 transition group-hover:text-primary-700" />
              </Link>
            ))}
          </div>
        </>
      )}
      <Modal
        open={!!rejectRequest}
        onClose={() => { setRejectRequest(null); setRejectReason('') }}
        title="Reject audit request"
        description={rejectRequest ? `${rejectRequest.website_name} · ${rejectRequest.customer} (${rejectRequest.email})` : undefined}
        footer={<>
          <button className="btn-ghost" onClick={() => { setRejectRequest(null); setRejectReason('') }}>Cancel</button>
          <button className="btn-primary" onClick={rejectPendingRequest} disabled={!rejectReason.trim() || !!requestBusy}>
            {requestBusy === rejectRequest?.id ? <><Spinner size={13} /> Rejecting…</> : 'Reject request'}
          </button>
        </>}
      >
        <label className="block text-[12px] font-medium text-ink-700" htmlFor="audit-rejection-reason">Reason (required)</label>
        <textarea id="audit-rejection-reason" className="input mt-1.5 min-h-24 resize-y" maxLength={500}
          value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
      </Modal>
      <span className="sr-only"><Globe2 /> <Plus /></span>
    </div>
  )
}
