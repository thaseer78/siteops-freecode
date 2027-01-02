import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, ArrowUpRight, Bell, CalendarClock, CheckCircle2, Clock3, FileBarChart2,
  Globe2, ListChecks, Plus, TrendingDown, TrendingUp, Zap,
} from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import type { DashboardData } from '../../lib/types'
import { ErrorState, PageHeader, ScorePill, ScoreRing, SkeletonRows, Stat } from '../../components/ui'
import { formatDate, initials, prettyHost, scoreTone, timeAgo } from '../../lib/format'

/* Health trend built only from real reported scores, oldest → newest. */
function HealthTrend({ points }: { points: Array<{ overall: number | null }> }) {
  const values = points.map((p) => p.overall).filter((v): v is number => v != null).slice(0, 8).reverse()
  if (values.length < 2) return null
  const w = 520, h = 150, pad = 8
  const step = (w - pad * 2) / (values.length - 1)
  const y = (v: number) => pad + (1 - v / 100) * (h - pad * 2)
  const line = values.map((v, i) => `${i === 0 ? 'M' : 'L'}${pad + i * step},${y(v)}`).join(' ')
  const area = `${line} L${pad + (values.length - 1) * step},${h - pad} L${pad},${h - pad} Z`
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-5 h-[150px] w-full" role="img" aria-label="Website health trend">
      <defs>
        <linearGradient id="healthFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="healthLine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      {[0, 25, 50, 75, 100].map((g) => (
        <line key={g} x1={pad} x2={w - pad} y1={y(g)} y2={y(g)} stroke="rgba(56,189,248,0.12)" strokeWidth="1" strokeDasharray="3 5" />
      ))}
      <path d={area} fill="url(#healthFill)" />
      <path d={line} fill="none" stroke="url(#healthLine)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {values.map((v, i) => (
        <circle key={i} cx={pad + i * step} cy={y(v)} r="3.5" fill="#060D1A" stroke="#38BDF8" strokeWidth="2" />
      ))}
    </svg>
  )
}

export default function CustomerDashboard() {
  const { user } = useAuth()
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = () => {
    setError(null)
    api.get<DashboardData>('/dashboard').then(setData).catch((e) => setError(e.message))
  }
  useEffect(load, [])

  if (error) return <ErrorState message={error} onRetry={load} />
  if (!data) return (
    <div>
      <PageHeader title="Overview" subtitle="Loading your website health…" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="card h-[128px]" />)}</div>
      <div className="card mt-4"><SkeletonRows /></div>
    </div>
  )

  const { counts, websites, recentReports, notifications, health } = data
  const latest = [...recentReports]
  const trend = latest.length >= 2 && latest[0].overall != null && latest[1].overall != null
    ? latest[0].overall - latest[1].overall : null

  return (
    <div className="animate-rise">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-primary-600">Overview</p>
          <h1 className="mt-1.5 font-display text-[26px] font-bold leading-tight tracking-[-.025em] text-ink-900 sm:text-[30px]">
            Welcome back, {user?.full_name?.split(' ')[0]}!
          </h1>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-600">
            {websites.length
              ? 'Here’s where your websites stand today and what needs attention next.'
              : 'Add your first website to start measuring performance, SEO and accessibility.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/dashboard/websites?add=1" className="btn-primary"><Plus size={15} /> Add website</Link>
          {websites.length > 0 && <Link to="/dashboard/websites" className="btn-ghost">Request audit <ArrowRight size={15} /></Link>}
          <span className="ml-1 grid h-10 w-10 place-items-center rounded-lg bg-gradient-to-br from-[#38BDF8] to-[#2563EB] font-mono text-[13px] font-bold text-[#060D1A] ring-1 ring-[#38BDF8]/40">
            {initials(user?.full_name || 'I')}
          </span>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Total websites" value={counts.websites} hint={websites.length ? `Across ${new Set(websites.map((w) => prettyHost(w.url))).size} domains` : 'None yet'} icon={<Globe2 size={16} />} accent="sky" />
        <Stat label="Audit requests" value={counts.total} hint={`${counts.completed} completed`} icon={<ListChecks size={16} />} accent="ink" />
        <Stat label="Reports ready" value={recentReports.length} hint={counts.pending ? `${counts.pending} audit in flight` : 'Nothing queued'} icon={<FileBarChart2 size={16} />} accent={counts.pending ? 'amber' : 'ink'} />
        <Stat label="Avg score" value={health == null ? '—' : health} hint={health == null ? 'No completed audit yet' : `${scoreTone(health).label} across scored sites`} icon={<Zap size={16} />} accent="mint" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {/* Health overview chart */}
        <div className="card card-pad lg:col-span-2">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-ink-900">Website Health Overview</h2>
              <p className="mt-0.5 text-[12px] text-ink-500">Overall score per report, oldest to newest</p>
            </div>
            <Link to="/dashboard/reports" className="text-[12px] font-semibold text-primary-700 hover:underline">View all →</Link>
          </div>

          {recentReports.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed border-line bg-surface2/40 px-5 py-10 text-center">
              <Globe2 className="mx-auto text-ink-400" size={22} />
              <p className="mt-2.5 text-[13.5px] font-semibold text-ink-900">No measurements yet</p>
              <p className="mx-auto mt-1 max-w-xs text-[12.5px] leading-relaxed text-ink-500">
                Add a website and request your first audit. Real PageSpeed data appears here once it completes.
              </p>
              <Link to="/dashboard/websites?add=1" className="btn-primary mt-4"><Plus size={14} /> Add your first website</Link>
            </div>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap items-end gap-6">
                <div>
                  <p className="text-[10.5px] font-semibold uppercase tracking-[.09em] text-ink-500">Latest overall</p>
                  <p className="mt-1 font-display text-[34px] font-bold leading-none tabular-nums text-ink-900">{recentReports[0].overall ?? '—'}</p>
                </div>
                {trend != null && (
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${trend >= 0 ? 'bg-[#10B981]/15 text-[#059669]' : 'bg-[#EF4444]/15 text-[#DC2626]'}`}>
                    {trend >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />} {trend > 0 ? '+' : ''}{trend} vs previous
                  </span>
                )}
                <span className="ml-auto text-[11.5px] text-ink-500">{formatDate(recentReports[0].fetched_at)}</span>
              </div>
              <HealthTrend points={recentReports} />
              <ul className="mt-4 divide-y divide-line">
                {websites.slice(0, 4).map((w) => {
                  const tone = scoreTone(w.latest_score)
                  return (
                    <li key={w.id} className="flex items-center gap-3.5 py-3">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-primary-200 bg-primary-50 font-mono text-[13px] font-bold text-primary-700 tabular-nums">
                        {w.latest_score ?? '—'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-semibold text-ink-900">{w.name}</p>
                        <p className="truncate text-[11.5px] text-ink-500">{prettyHost(w.url)} · {w.latest_at ? `audited ${timeAgo(w.latest_at)}` : 'never audited'}</p>
                      </div>
                      <span className={`chip ${tone.bg} ${tone.text}`}>{tone.label}</span>
                      <Link to="/dashboard/websites" className="rounded-lg p-1.5 text-ink-500 transition hover:bg-surface2 hover:text-ink-900" aria-label={`Open ${w.name}`}>
                        <ArrowUpRight size={14} />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </div>

        {/* Latest report */}
        <div className="card card-pad">
          <h2 className="text-[15px] font-semibold text-ink-900">Latest report</h2>
          {recentReports[0] ? (
            <div className="mt-4">
              <div className="flex flex-col items-center gap-3 text-center">
                <ScoreRing score={recentReports[0].overall} size={104} stroke={9} />
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-ink-900">{recentReports[0].website_name}</p>
                  <p className="truncate text-[11.5px] text-ink-500">{prettyHost(recentReports[0].url)}</p>
                  <p className="mt-0.5 text-[11.5px] text-ink-500">{formatDate(recentReports[0].fetched_at)}</p>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <ScorePill score={recentReports[0].performance} label="Performance" />
                <ScorePill score={recentReports[0].accessibility} label="Accessibility" />
                <ScorePill score={recentReports[0].seo} label="SEO" />
                <ScorePill score={recentReports[0].best_practices} label="Best practices" />
              </div>
              <Link to={`/dashboard/reports/${recentReports[0].id}`} className="btn-primary mt-4 w-full">View full report <ArrowRight size={14} /></Link>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-dashed border-line bg-surface2/40 px-4 py-9 text-center">
              <FileBarChart2 className="mx-auto text-ink-400" size={20} />
              <p className="mt-2 text-[13px] font-semibold text-ink-900">No reports yet</p>
              <p className="mt-1 text-[12px] leading-relaxed text-ink-500">Completed audits appear here with full findings.</p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {/* Recent reports */}
        <div className="card lg:col-span-2">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="font-display text-[15.5px] font-bold text-ink-900">Recent reports</h2>
            <Link to="/dashboard/reports" className="text-[12px] font-semibold text-primary-700 hover:underline">All reports →</Link>
          </div>
          {recentReports.length === 0 ? (
            <div className="px-5 py-10 text-center text-[13px] text-ink-500">Reports will appear here once an audit completes.</div>
          ) : (
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full min-w-[520px]">
                <thead><tr className="border-b border-line">
                  <th className="table-head">Website</th><th className="table-head">Overall</th>
                  <th className="table-head">Perf</th><th className="table-head">SEO</th><th className="table-head">Date</th><th className="table-head" />
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {recentReports.map((r) => (
                    <tr key={r.id} className="transition hover:bg-surface2/60">
                      <td className="table-cell">
                        <p className="font-medium text-ink-900">{r.website_name}</p>
                        <p className="font-mono text-[11px] text-ink-500">{prettyHost(r.url)} · {r.strategy}</p>
                      </td>
                      <td className="table-cell"><span className={`chip ${scoreTone(r.overall).bg} ${scoreTone(r.overall).text}`}>{r.overall ?? '—'}</span></td>
                      <td className="table-cell font-mono tabular-nums text-ink-700">{r.performance ?? '—'}</td>
                      <td className="table-cell font-mono tabular-nums text-ink-700">{r.seo ?? '—'}</td>
                      <td className="table-cell whitespace-nowrap text-ink-500">{formatDate(r.fetched_at)}</td>
                      <td className="table-cell text-right"><Link to={`/dashboard/reports/${r.id}`} className="text-[12.5px] font-semibold text-primary-700 hover:underline">Open</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Activity timeline */}
        <div className="card">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="font-display text-[15.5px] font-bold text-ink-900">Recent Activity</h2>
            <Link to="/dashboard/notifications" className="text-ink-500 transition hover:text-ink-900" aria-label="All notifications"><Bell size={15} /></Link>
          </div>
          {notifications.length === 0 ? (
            <p className="px-5 py-10 text-center text-[13px] text-ink-500">No activity yet.</p>
          ) : (
            <ul className="relative px-5 py-4">
              <span className="absolute bottom-6 left-[27px] top-6 w-px bg-line" aria-hidden />
              {notifications.slice(0, 5).map((n, i) => (
                <li key={n.id} className="relative pb-4 pl-6 last:pb-0">
                  <span className="absolute left-0 top-1.5 h-2 w-2 rounded-full ring-4 ring-surface"
                    style={{ background: ['#10B981', '#38BDF8', '#F59E0B', '#2563EB', '#10B981'][i % 5] }} />
                  <Link to={n.link || '/dashboard/notifications'} className="block">
                    <p className="text-[12.5px] font-semibold leading-snug text-ink-900">{n.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-ink-600">{n.body}</p>
                    <p className="mt-1 font-mono text-[10.5px] tabular-nums text-ink-500">{timeAgo(n.created_at)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Quick actions */}
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[
          { to: '/dashboard/websites', label: 'Request an audit', body: 'Mobile or desktop, real Lighthouse data.', icon: Zap },
          { to: '/dashboard/reports', label: 'Download a PDF', body: 'Branded reports ready to forward.', icon: FileBarChart2 },
          { to: '/dashboard/settings', label: 'Notification settings', body: 'Control audit and report emails.', icon: CalendarClock },
        ].map((a) => (
          <Link key={a.label} to={a.to}
            className="card group flex items-center gap-3.5 p-4 transition hover:border-ink-400">
            <span className="grid h-10 w-10 place-items-center rounded-lg border border-primary-200 bg-primary-50 text-primary-700 transition group-hover:bg-primary-600 group-hover:text-white"><a.icon size={17} /></span>
            <span className="flex-1">
              <span className="block text-[13px] font-semibold text-ink-900">{a.label}</span>
              <span className="block text-[11.5px] text-ink-600">{a.body}</span>
            </span>
            <ArrowUpRight size={15} className="text-ink-500 transition group-hover:text-primary-700" />
          </Link>
        ))}
      </div>

      {counts.failed > 0 && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
          <CheckCircle2 size={17} className="mt-0.5 shrink-0 text-[#D97706]" />
          <div className="text-[12.5px] leading-relaxed text-[#D97706]">
            <p className="font-semibold">{counts.failed} audit{counts.failed > 1 ? 's' : ''} couldn’t complete</p>
            <p className="mt-0.5">PageSpeed Insights may have been unavailable or the site unreachable. Open the audit to see the provider’s exact message and retry.</p>
            <Link to="/dashboard/requests" className="mt-1.5 inline-block font-semibold underline">View audit requests</Link>
          </div>
        </div>
      )}

      {/* Keep the clock icon referenced for the in-flight hint above. */}
      <span className="sr-only"><Clock3 /></span>
    </div>
  )
}
