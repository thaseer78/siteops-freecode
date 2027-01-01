import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft, CheckCircle2, Copy, Download, ExternalLink, FileText, Mail, Monitor,
  RefreshCw, RotateCw, Send, ShieldCheck, Smartphone, StickyNote, Wand2, XCircle,
} from 'lucide-react'
import { api, downloadFile } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import type { EmailLog, Finding, Report, StrategyScores } from '../../lib/types'
import { ErrorState, Modal, PageHeader, SkeletonRows, Spinner, useToast } from '../../components/ui'
import { categoryLabel, formatDate, prettyHost, scoreTone, severityTone, timeAgo } from '../../lib/format'
import { ApprovalStatusPill } from './Reports'

interface Enquiry {
  id: string; status: string; url: string; website_name: string; customer: string; email: string
  customer_id: string; requested_at: string; internal_admin_notes: string | null; assigned_admin: string | null
}
interface Payload {
  report: Report & { website_name: string; customer: string; email: string }
  enquiry: Enquiry
  emails: EmailLog[]
}

const CATS = [
  ['performance', 'Performance'], ['accessibility', 'Accessibility'],
  ['best_practices', 'Best practices'], ['seo', 'SEO'],
] as const

export default function AdminReportDetail() {
  const { id } = useParams()
  const { user } = useAuth()
  const { push } = useToast()
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [copyBusy, setCopyBusy] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [confirmAction, setConfirmAction] = useState<'approve' | 'reject' | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [pdfStatus, setPdfStatus] = useState<'preparing' | 'ready' | 'error'>('preparing')
  const [draftStatus, setDraftStatus] = useState<string>('Email draft prepared — awaiting manual sending')
  const [preparedPdf, setPreparedPdf] = useState<File | null>(null)
  const [canShareFile, setCanShareFile] = useState(false)
  const canOperate = ['admin', 'super_admin'].includes(user?.role || '')

  const load = (quiet = false) => {
    if (!quiet) setError(null)
    api.get<Payload>(`/admin/reports/${id}`).then(setData).catch((e) => setError(e.message))
  }
  useEffect(() => { void load() }, [id])

  async function generate() {
    setBusy('pdf')
    try {
      const r = await api.post<{ ok: boolean; bytes: number }>(`/admin/reports/${id}/pdf`)
      push({ kind: 'success', title: 'PDF generated', body: `${Math.round(r.bytes / 1024)} KB, stored outside the public web root.` })
      load(true)
    } catch (e) { push({ kind: 'error', title: 'PDF failed', body: (e as Error).message }) } finally { setBusy(null) }
  }
  async function download() {
    setBusy('download')
    try {
      const name = (data?.report.website_name || 'report')
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-+|-+$/g, '') || 'report'
      await downloadFile(`/admin/reports/${id}/pdf`, `Inspectra-${name}.pdf`)
      push({ kind: 'success', title: 'PDF downloaded', body: 'The report PDF is ready to attach to your email.' })
    } catch (e) { push({ kind: 'error', title: 'Download failed', body: (e as Error).message }) } finally { setBusy(null) }
  }
  async function preview() {
    setBusy('preview')
    // Open the tab during the click so popup blockers allow it.
    const tab = window.open('', '_blank')
    try {
      const res = await fetch(`/api/v1/admin/reports/${id}/pdf`, { credentials: 'include' })
      if (!res.ok) throw new Error('Could not generate the PDF preview.')
      const url = URL.createObjectURL(await res.blob())
      if (tab) tab.location.href = url
      else window.open(url, '_blank', 'noopener')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) {
      tab?.close()
      push({ kind: 'error', title: 'Preview failed', body: (e as Error).message })
    } finally { setBusy(null) }
  }

  async function approve() {
    setBusy('approve')
    try {
      const r = await api.post<{ ok: boolean; notified?: boolean }>(`/admin/reports/${id}/approve`, {
        expected_status: report.approval_status,
      })
      push({
        kind: 'success',
        title: 'Report approved',
        body: r.notified ? 'The report is now visible to the customer and notification was sent.' : 'The report is now visible to the customer.',
      })
      setConfirmAction(null)
      load(true)
    } catch (e) { push({ kind: 'error', title: 'Approval failed', body: (e as Error).message }) } finally { setBusy(null) }
  }
  async function reject() {
    if (!rejectReason.trim()) {
      push({ kind: 'error', title: 'Reason required', body: 'Enter a rejection reason before rejecting this report.' })
      return
    }
    setBusy('reject')
    try {
      await api.post(`/admin/reports/${id}/reject`, {
        reason: rejectReason.trim(),
        expected_status: report.approval_status,
      })
      push({ kind: 'success', title: 'Report rejected', body: 'The report remains hidden from the customer.' })
      setConfirmAction(null)
      load(true)
    } catch (e) { push({ kind: 'error', title: 'Rejection failed', body: (e as Error).message }) } finally { setBusy(null) }
  }

  async function openShareModal() {
    if (!data || !canOperate || data.report.approval_status !== 'approved') return
    setShareOpen(true)
    setPdfStatus('preparing')
    setDraftStatus('Email draft prepared — awaiting manual sending')
    setPreparedPdf(null)
    setCanShareFile(false)
    try {
      const res = await fetch(`/api/v1/admin/reports/${id}/pdf`, { credentials: 'include' })
      if (!res.ok) throw new Error('Could not retrieve the approved PDF.')
      const rawBlob = await res.blob()
      if (!rawBlob.size) throw new Error('Approved PDF response was empty.')
      const pdfBlob = rawBlob.type === 'application/pdf' ? rawBlob : new Blob([rawBlob], { type: 'application/pdf' })
      const safeName = data.enquiry.website_name.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '')
      const filename = safeName ? `Inspectra-${safeName}-Audit-Report.pdf` : 'Inspectra-Website-Audit-Report.pdf'
      const file = new File([pdfBlob], filename, { type: 'application/pdf' })
      setPreparedPdf(file)
      setPdfStatus('ready')
      const shareSupported =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      setCanShareFile(Boolean(shareSupported))
    } catch (e) {
      setPdfStatus('error')
      push({ kind: 'error', title: 'PDF preparation failed', body: (e as Error).message })
    }
  }

  async function shareWithAttachment() {
    if (!preparedPdf || !canShareFile) return
    setBusy('share')
    try {
      await navigator.share({
        files: [preparedPdf],
        title: emailSubject,
        text: emailBody,
      })
      setDraftStatus('Share interface opened — awaiting manual sending')
    } catch (e) {
      const err = e as Error
      if (err?.name === 'AbortError') {
        setDraftStatus('Email draft prepared — awaiting manual sending')
        push({ kind: 'info', title: 'Share cancelled', body: 'You can try sharing again or download the PDF manually.' })
      } else {
        push({ kind: 'error', title: 'Share unavailable', body: 'Use Download PDF and Open Email App to send manually.' })
      }
    } finally {
      setBusy(null)
    }
  }

  async function downloadPreparedPdf() {
    if (preparedPdf) {
      const url = URL.createObjectURL(preparedPdf)
      const a = document.createElement('a')
      a.href = url
      a.download = preparedPdf.name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      push({ kind: 'success', title: 'PDF downloaded', body: 'Attach the downloaded PDF to your email before sending.' })
      return
    }
    await download()
  }

  async function copyToClipboard(value: string, title: string, action: string) {
    setCopyBusy(action)
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser.')
      await navigator.clipboard.writeText(value)
      push({ kind: 'success', title, body: 'Copied to clipboard.' })
    } catch (e) {
      push({ kind: 'error', title: 'Copy failed', body: (e as Error).message })
    } finally { setCopyBusy(null) }
  }
  async function retry(logId: string) {
    setBusy(logId)
    try {
      const r = await api.post<{ ok: boolean; error?: string }>(`/admin/email-logs/${logId}/retry`)
      push({ kind: r.ok ? 'success' : 'error', title: r.ok ? 'Email sent' : 'Retry failed', body: r.ok ? 'Provider accepted the message.' : r.error })
      load(true)
    } catch (e) { push({ kind: 'error', title: 'Retry failed', body: (e as Error).message }) } finally { setBusy(null) }
  }

  if (error) return <><PageHeader title="Report" /><div className="card"><ErrorState message={error} onRetry={() => load()} /></div></>
  if (!data) return <><PageHeader title="Report" subtitle="Loading measurements…" /><div className="card"><SkeletonRows rows={5} /></div></>

  const { report, enquiry, emails } = data
  const findings = report.findings || []
  const mobile: Partial<StrategyScores> = report.mobile_scores || {}
  const desktop: Partial<StrategyScores> | null = report.desktop_scores || null
  const recs = report.recommendations || []
  const safeFileSlug = enquiry.website_name.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '')
  const pdfFilename = preparedPdf?.name || (safeFileSlug ? `Inspectra-${safeFileSlug}-Audit-Report.pdf` : 'Inspectra-Website-Audit-Report.pdf')
  const reportLink = new URL(`/dashboard/reports/${report.id}`, window.location.origin).toString()
  const emailSubject = 'Your Website Audit Report — Inspectra Technologies'
  const firstName = enquiry.customer.trim().split(/\s+/)[0] || 'there'
  const emailBody = [
    `Hi ${firstName},`,
    '',
    `Your website audit for ${enquiry.website_name} is complete and has been reviewed and approved by Inspectra Technologies.`,
    '',
    `The attached PDF report (${pdfFilename}) contains your measured findings and prioritised recommendations.`,
    '',
    `You can also view your report in your Inspectra portal: ${reportLink}`,
    '',
    'Regards,',
    'Inspectra Technologies',
  ].join('\n')
  const emailDetails = `To: ${enquiry.email}\nSubject: ${emailSubject}\n\n${emailBody}`
  const mailto = `mailto:${encodeURIComponent(enquiry.email)}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(emailBody)}`

  return (
    <div>
      <Link to="/admin/enquiries" className="mb-4 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-ink-500 hover:text-ink-900">
        <ArrowLeft size={14} /> Audit enquiries
      </Link>

      <PageHeader eyebrow={`Report for ${enquiry.website_name}`} title={prettyHost(report.url)}
        subtitle={`${enquiry.customer} · ${enquiry.email} · measured ${formatDate(report.audited_at || report.fetched_at, true)}`}
        actions={<>
          {canOperate && (
            <button className="btn-ghost" onClick={generate} disabled={busy === 'pdf'}>
              {busy === 'pdf' ? <><Spinner size={13} /> Generating…</> : <><Wand2 size={14} /> Generate PDF</>}
            </button>
          )}
          <button className="btn-ghost" onClick={download} disabled={busy === 'download'}><Download size={14} /> Download</button>
          <button className="btn-ghost" onClick={() => preview()} disabled={busy === 'preview'}><FileText size={14} /> Preview</button>
        </>} />

      <div className="grid gap-4 lg:grid-cols-[1.45fr_.55fr]">
        <div className="space-y-4">
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center gap-4 border-b border-ink-900/[.07] px-5 py-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-ink-500">Overall</p>
                <p className="font-display text-[40px] font-semibold leading-none" style={{ color: scoreTone(report.overall).ring }}>{report.overall ?? '—'}</p>
              </div>
              {([
                { label: 'Mobile', val: report.mobile_overall ?? null, Icon: Smartphone },
                { label: 'Desktop', val: report.desktop_overall ?? null, Icon: Monitor },
              ]).map(({ label, val, Icon }) => (
                <div key={label} className="rounded-xl bg-surface2 px-4 py-2.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-500"><Icon size={11} /> {label}</p>
                  <p className="mt-0.5 text-[22px] font-bold" style={{ color: scoreTone(val).ring }}>{val ?? '—'}</p>
                </div>
              ))}
              {report.executive_summary && (
                <p className="min-w-[220px] flex-1 text-[12px] leading-relaxed text-ink-600">{report.executive_summary}</p>
              )}
            </div>
            <table className="w-full">
              <thead><tr className="border-b border-ink-900/[.07]">
                <th className="table-head">Category</th><th className="table-head">Mobile</th><th className="table-head">Desktop</th>
              </tr></thead>
              <tbody className="divide-y divide-ink-900/[.05]">
                {CATS.map(([key, label]) => (
                  <tr key={key}>
                    <td className="table-cell font-medium text-ink-800">{label}</td>
                    <td className="table-cell"><span className={`chip ${scoreTone(mobile[key]).bg} ${scoreTone(mobile[key]).text}`}>{mobile[key] ?? '—'}</span></td>
                    <td className="table-cell"><span className={`chip ${scoreTone(desktop?.[key]).bg} ${scoreTone(desktop?.[key]).text}`}>{desktop?.[key] ?? '—'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {recs.length > 0 && (
            <div className="card">
              <div className="border-b border-ink-900/[.07] px-5 py-4"><h2 className="text-[14.5px] font-semibold text-ink-900">Priority fixes</h2></div>
              <ol className="divide-y divide-ink-900/[.05]">
                {recs.map((r, i) => (
                  <li key={i} className="px-5 py-3">
                    <p className="text-[13px] font-semibold text-ink-900">{i + 1}. {r.title}</p>
                    <p className="mt-0.5 text-[11.5px] text-ink-500">
                      {r.priority || r.impact} {r.strategy ? `· ${r.strategy}` : ''} {categoryLabel[r.category] ? `· ${categoryLabel[r.category]}` : ''}
                    </p>
                    <p className="mt-1 line-clamp-2 text-[12px] text-ink-600">{Array.isArray(r.action_steps) ? r.action_steps.join(' ') : r.detail}</p>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-ink-900/[.07] px-5 py-4">
              <h2 className="text-[14.5px] font-semibold text-ink-900">Structured findings</h2>
              <span className="text-[11.5px] text-ink-500">{findings.length} below 90</span>
            </div>
            <div className="max-h-[420px] overflow-y-auto scrollbar-thin">
              <table className="w-full min-w-[600px]">
                <thead className="sticky top-0 bg-white"><tr className="border-b border-ink-900/[.07]">
                  <th className="table-head">Finding</th><th className="table-head">Severity</th>
                  <th className="table-head">Category</th><th className="table-head">Device</th><th className="table-head">Value</th>
                </tr></thead>
                <tbody className="divide-y divide-ink-900/[.05]">
                  {findings.length === 0 && <tr><td className="table-cell text-ink-500" colSpan={5}>Lighthouse reported no failing audits.</td></tr>}
                  {findings.map((f: Finding) => (
                    <tr key={f.id}>
                      <td className="table-cell"><p className="font-medium text-ink-900">{f.title}</p>
                        <p className="line-clamp-1 text-[11px] text-ink-500">{f.description}</p></td>
                      <td className="table-cell"><span className={`chip ${severityTone[f.severity || 'Medium'] || ''}`}>{f.severity || 'Medium'}</span></td>
                      <td className="table-cell text-ink-600">{categoryLabel[f.category] || f.category}</td>
                      <td className="table-cell capitalize text-ink-600">{f.strategy || '—'}</td>
                      <td className="table-cell text-ink-600">{f.display_value || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          {/* Report approval */}
          <div className="card card-pad">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink-900">
                <ShieldCheck size={15} className="text-ink-500" /> Customer visibility
              </h2>
              <ApprovalStatusPill status={report.approval_status} />
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-500">
              Customers can only view or download reports after explicit admin approval.
            </p>
            {(report.reviewer_name || report.approved_at || report.rejected_at) && (
              <div className="mt-3 rounded-lg border border-ink-900/10 bg-surface2 px-3 py-2 text-[11.5px] text-ink-600">
                <p>Reviewed by <strong className="text-ink-900">{report.reviewer_name || 'Admin'}</strong></p>
                <p className="mt-0.5 text-[11px] text-ink-500">
                  {formatDate(report.approved_at || report.rejected_at || report.fetched_at, true)}
                </p>
                {report.approval_status === 'rejected' && report.rejection_reason && (
                  <p className="mt-1.5 text-red-700">Reason: {report.rejection_reason}</p>
                )}
              </div>
            )}

            {canOperate && (
              <div className="mt-3 space-y-2">
                {confirmAction === 'approve' ? (
                  <div className="rounded-lg border border-primary-200 bg-primary-50 p-3 text-[12px]">
                    <p className="font-semibold text-primary-900">Confirm approval?</p>
                    <p className="mt-0.5 text-primary-800">This will make the report and PDF visible to the customer.</p>
                    <div className="mt-2.5 flex gap-2">
                      <button className="btn-primary flex-1 py-1.5 text-[12px]" onClick={approve} disabled={busy === 'approve'}>
                        {busy === 'approve' ? <><Spinner size={12} /> Approving…</> : 'Confirm Approve'}
                      </button>
                      <button className="btn-ghost py-1.5 text-[12px]" onClick={() => setConfirmAction(null)} disabled={busy === 'approve'}>Cancel</button>
                    </div>
                  </div>
                ) : confirmAction === 'reject' ? (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-[12px]">
                    <p className="font-semibold text-red-900">Confirm rejection</p>
                    <textarea
                      className="input mt-2 min-h-[70px] text-[12px]"
                      placeholder="Explain why this report is rejected (internal record)..."
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                    />
                    <div className="mt-2.5 flex gap-2">
                      <button className="btn-primary flex-1 bg-red-600 py-1.5 text-[12px] hover:bg-red-700" onClick={reject} disabled={busy === 'reject'}>
                        {busy === 'reject' ? <><Spinner size={12} /> Rejecting…</> : 'Confirm Reject'}
                      </button>
                      <button className="btn-ghost py-1.5 text-[12px]" onClick={() => setConfirmAction(null)} disabled={busy === 'reject'}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <button
                      className="btn-primary flex-1 py-2 text-[12.5px]"
                      onClick={() => setConfirmAction('approve')}
                      disabled={report.approval_status === 'approved' || !!busy}
                    >
                      <CheckCircle2 size={14} /> Approve Report
                    </button>
                    <button
                      className="btn-ghost flex-1 border-red-200 py-2 text-[12.5px] text-red-700 hover:bg-red-50"
                      onClick={() => setConfirmAction('reject')}
                      disabled={!!busy}
                    >
                      <XCircle size={14} /> Reject Report
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Manual report delivery */}
          <div className="card card-pad">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink-900"><Mail size={15} className="text-ink-500" /> Share report with customer</h2>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-500">
              Prepare a message in your own email app. Inspectra will not send it through an email provider.
            </p>
            {canOperate && report.approval_status === 'approved' ? (
              <button className="btn-primary mt-3 w-full" onClick={openShareModal}>
                <Send size={14} /> Send Report
              </button>
            ) : report.approval_status !== 'approved' ? (
              <p className="mt-2 text-[11px] text-amber-700">Approve this report before emailing it to the customer.</p>
            ) : (
              <p className="mt-2 text-[11px] text-ink-500">Administrator access required to share this report.</p>
            )}
          </div>

          {/* Delivery log */}
          <div className="card">
            <div className="flex items-center justify-between border-b border-ink-900/[.07] px-5 py-3.5">
              <h2 className="text-[14px] font-semibold text-ink-900">Delivery log</h2>
              <button className="btn-quiet px-2 py-1" onClick={() => load(true)} aria-label="Refresh"><RefreshCw size={13} /></button>
            </div>
            {emails.length === 0 ? <p className="px-5 py-5 text-[12.5px] text-ink-500">No delivery attempts for this report yet.</p> : (
              <ul className="divide-y divide-ink-900/[.05]">
                {emails.map((e) => (
                  <li key={e.id} className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className={`chip ${e.status === 'sent' ? 'bg-primary-50 text-primary-700' : e.status === 'queued' ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-700'}`}>{e.status}</span>
                      <span className="ml-auto text-[11px] text-ink-500">{timeAgo(e.created_at)}</span>
                    </div>
                    <p className="mt-1 truncate text-[11.5px] text-ink-600">{e.recipient_email || e.to_email}</p>
                    {(e.retry_count ?? 0) > 0 && <p className="text-[11px] text-ink-500">Retries: {e.retry_count}</p>}
                    {e.provider_message_id && <p className="truncate text-[10.5px] text-ink-400">ID {e.provider_message_id}</p>}
                    {e.error_message && <p className="mt-1 break-words text-[11px] text-red-600">{e.error_message}</p>}
                    {e.status !== 'sent' && canOperate && (
                      <button className="btn-quiet mt-2 px-2 py-1 text-[11.5px]" onClick={() => retry(e.id)} disabled={busy === e.id}>
                        {busy === e.id ? <><Spinner size={11} /> Retrying…</> : <><RotateCw size={11} /> Retry failed email</>}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card card-pad">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink-900"><StickyNote size={15} className="text-ink-500" /> Internal notes</h2>
            <p className="mt-1 text-[11.5px] text-ink-500">Staff only. Never returned by any customer API response.</p>
            <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-700">{enquiry.internal_admin_notes || 'No internal notes saved on this enquiry.'}</p>
            <Link to={`/admin/enquiries/${enquiry.id}`} className="btn-ghost mt-3 w-full text-[12.5px]">Edit on the enquiry <ExternalLink size={12} /></Link>
            <Link to={`/admin/customers/${enquiry.customer_id}`} className="btn-quiet mt-2 w-full text-[12.5px]">Customer profile</Link>
          </div>
        </div>
      </div>
      <Modal
        open={shareOpen && canOperate && report.approval_status === 'approved'}
        onClose={() => setShareOpen(false)}
        title="Send Report"
        description="Manual email sharing only — review the message and send it from your own email app."
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12px] font-medium text-amber-900">
            <span>{draftStatus}</span>
            <span className="font-mono text-[11px] uppercase tracking-wider text-amber-800">
              {pdfStatus === 'preparing' ? 'Preparing PDF...' : pdfStatus === 'ready' ? 'PDF ready' : 'PDF unavailable'}
            </span>
          </div>

          <dl className="divide-y divide-ink-900/[.06] rounded-xl border border-line bg-surface2 px-4">
            <div className="py-2.5">
              <dt className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">Customer email</dt>
              <dd className="mt-0.5 flex items-center justify-between gap-2">
                <span className="break-all text-[13px] font-medium text-ink-900">{enquiry.email}</span>
                <button
                  type="button"
                  className="btn-quiet shrink-0 px-2 py-1 text-[11.5px]"
                  onClick={() => copyToClipboard(enquiry.email, 'Customer email copied', 'email')}
                  disabled={!!copyBusy}
                >
                  {copyBusy === 'email' ? <><Spinner size={11} /> Copying…</> : <><Copy size={12} /> Copy Email</>}
                </button>
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3 py-2.5">
              <dt className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">Approval status</dt>
              <dd><ApprovalStatusPill status={report.approval_status} /></dd>
            </div>
            <div className="py-2.5">
              <dt className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">PDF filename</dt>
              <dd className="mt-0.5 break-all font-mono text-[12px] text-ink-800">{pdfFilename}</dd>
            </div>
          </dl>

          {canShareFile ? (
            <button
              type="button"
              className="btn-primary w-full justify-center"
              onClick={shareWithAttachment}
              disabled={!preparedPdf || busy === 'share'}
            >
              {busy === 'share' ? <><Spinner size={13} /> Opening share sheet…</> : <><Send size={14} /> Share with attachment</>}
            </button>
          ) : (
            <p className="rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink-600">
              {pdfStatus === 'preparing'
                ? 'Checking whether this browser supports attaching PDFs directly…'
                : 'Direct file sharing is not supported in this browser. Download the PDF below and attach it manually in your email app.'}
            </p>
          )}

          <div className="grid gap-2 sm:grid-cols-3">
            <button
              type="button"
              className="btn-ghost justify-center text-[12.5px]"
              onClick={downloadPreparedPdf}
              disabled={pdfStatus === 'preparing' || busy === 'download'}
            >
              {busy === 'download' ? <><Spinner size={13} /> Downloading…</> : <><Download size={14} /> Download PDF</>}
            </button>
            <button
              type="button"
              className="btn-ghost justify-center text-[12.5px]"
              onClick={() => copyToClipboard(emailDetails, 'Email details copied', 'details')}
              disabled={!!copyBusy}
            >
              {copyBusy === 'details' ? <><Spinner size={13} /> Copying…</> : <><Copy size={14} /> Copy Email Details</>}
            </button>
            <a className={`${canShareFile ? 'btn-ghost' : 'btn-primary'} justify-center text-[12.5px]`} href={mailto}>
              <Mail size={14} /> Open Email App <ExternalLink size={12} />
            </a>
          </div>
          <p className="text-[11px] leading-relaxed text-ink-500">
            Inspectra does not send report emails automatically. Review the draft and make sure the PDF is attached before sending.
          </p>
        </div>
      </Modal>
    </div>
  )
}
