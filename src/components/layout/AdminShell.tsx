import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Activity, ArrowUpRight, Bell, ChevronDown, FileBarChart2, LayoutDashboard, ListChecks,
  LogOut, Mail, Menu, ShieldCheck, Users, X, Globe2,
} from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { api } from '../../lib/api'
import { Logo } from '../Brand'
import { initials, timeAgo } from '../../lib/format'

const nav = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true, min: 'support' as const },
  { to: '/admin/enquiries', label: 'Audit requests', icon: ListChecks, min: 'support' as const },
  { to: '/admin/customers', label: 'Customers', icon: Users, min: 'support' as const },
  { to: '/admin/reports', label: 'Reports', icon: FileBarChart2, min: 'support' as const },
  { to: '/admin/emails', label: 'Email logs', icon: Mail, min: 'support' as const },
  { to: '/admin/logs', label: 'Activity logs', icon: Activity, min: 'support' as const },
  { to: '/admin/staff', label: 'Team & roles', icon: ShieldCheck, min: 'super_admin' as const },
]
const rank = { support: 1, admin: 2, super_admin: 3 } as const
const roleLabel = { support: 'Support staff', admin: 'Administrator', super_admin: 'Super admin', customer: 'Customer' }

export default function AdminShell() {
  const { user, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [pending, setPending] = useState(0)
  const [alerts, setAlerts] = useState<Array<{ id: string; title: string; body: string; link: string | null; is_read: number; created_at: string }>>([])
  const [unreadAlerts, setUnreadAlerts] = useState(0)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => { setOpen(false); setMenu(false); setAlertsOpen(false) }, [location.pathname])
  useEffect(() => {
    let alive = true
    const load = () => {
      api.get<{ audits: { pending: number; failed: number } }>('/admin/stats')
        .then((r) => { if (alive) setPending((r.audits?.pending || 0)) }).catch(() => {})
      api.get<{ notifications: Array<{ id: string; title: string; body: string; link: string | null; is_read: number; created_at: string }>; unread: number }>('/admin/notifications')
        .then((r) => { if (alive) { setAlerts(r.notifications || []); setUnreadAlerts(r.unread || 0) } }).catch(() => {})
    }
    void load()
    const t = setInterval(load, 45_000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const markAlertsRead = async () => {
    try {
      await api.post('/admin/notifications/read', {})
      setUnreadAlerts(0)
      setAlerts((prev) => prev.map((a) => ({ ...a, is_read: 1 })))
    } catch { /* ignore */ }
  }

  if (!user) return null
  const visible = nav.filter((n) => rank[user.role as keyof typeof rank] >= rank[n.min])

  const body = (
    <>
      <div className="flex h-[70px] items-center justify-between border-b border-line px-5">
        <Link to="/admin" className="flex items-center gap-2.5" aria-label="Inspectra Technologies operations">
          <Logo />
          <span className="rounded-md border border-primary-200 bg-primary-50 px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase tracking-[.08em] text-primary-700">Ops</span>
        </Link>
        <button className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-900/5 lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button>
      </div>
      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Operations navigation">
        {visible.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end}
            className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}>
            <item.icon size={17} strokeWidth={1.9} />
            <span className="flex-1">{item.label}</span>
            {item.label === 'Audit requests' && pending > 0 && (
              <span className="rounded-md border border-amber-500/25 bg-[#FFFBEB] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#B45309]">{pending}</span>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="mx-3 mb-3 rounded-xl border border-line bg-surface2 p-3.5">
        <p className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[.1em] text-primary-700">
          <Globe2 size={12} /> Shared backend
        </p>
        <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-600">
          One account and shared audit history across the customer and operations portals.
        </p>
        <Link to="/dashboard" className="mt-2.5 inline-flex items-center gap-1 text-[11.5px] font-semibold text-primary-700 hover:text-primary-600">
          Open customer view <ArrowUpRight size={12} />
        </Link>
      </div>
      <div className="border-t border-line p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[#060D1A] font-mono text-[12px] font-bold text-[#38BDF8]">
            {initials(user.full_name)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12.5px] font-semibold text-ink-900">{user.full_name}</p>
            <p className="truncate font-mono text-[10.5px] text-primary-700">{roleLabel[user.role]}</p>
          </div>
          <button onClick={async () => { await logout(); navigate('/admin/login') }}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-medium text-ink-500 transition hover:bg-ink-900/5 hover:text-ink-900">
            <LogOut size={14} /> Logout
          </button>
        </div>
      </div>
    </>
  )

  return (
    <div data-theme="light" className="relative min-h-screen bg-page text-ink-600">
      <div className="pointer-events-none fixed inset-0 z-0 spatial-grid opacity-55" aria-hidden="true" />
      <div className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(60%_50%_at_100%_0%,rgba(37,99,235,0.09),transparent_60%)]" aria-hidden="true" />
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[252px] flex-col border-r border-line bg-surface lg:flex">{body}</aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-[#060D1A]/40 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <aside className="relative flex h-full w-[272px] flex-col border-r border-line bg-surface shadow-lift">{body}</aside>
        </div>
      )}
      <div className="relative z-10 min-w-0 lg:pl-[252px]">
        <header className="sticky top-0 z-30 flex h-[70px] items-center gap-3 border-b border-line bg-white/85 px-4 backdrop-blur-xl sm:px-6">
          <button className="rounded-lg p-2 text-ink-600 hover:bg-ink-900/5 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={19} /></button>
          <span className="inline-flex items-center gap-2 rounded-md border border-line bg-surface2 px-2.5 py-1 font-mono text-[11px] font-semibold text-ink-700">
            <span className="h-1.5 w-1.5 rounded-full bg-[#0F766E]" /> Operations console
          </span>
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <button
                type="button"
                onClick={() => setAlertsOpen((v) => !v)}
                className="relative rounded-lg p-2 text-ink-600 transition hover:bg-ink-900/5"
                aria-label="Audit enquiries and alerts"
                aria-expanded={alertsOpen}
              >
                <Bell size={18} />
                {(unreadAlerts > 0 || pending > 0) && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#D97706] ring-2 ring-surface" />
                )}
              </button>
              {alertsOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setAlertsOpen(false)} />
                  <div className="absolute right-0 z-20 mt-2 w-80 animate-rise overflow-hidden rounded-xl border border-line bg-surface shadow-lift">
                    <div className="flex items-center justify-between border-b border-line px-4 py-3">
                      <span className="font-display text-[13.5px] font-bold text-ink-900">
                        Operations alerts {unreadAlerts > 0 ? `(${unreadAlerts})` : ''}
                      </span>
                      {unreadAlerts > 0 && (
                        <button type="button" onClick={markAlertsRead} className="font-mono text-[11px] font-semibold text-primary-700 hover:underline">
                          Mark read
                        </button>
                      )}
                    </div>
                    <div className="max-h-72 divide-y divide-line overflow-y-auto scrollbar-thin">
                      {alerts.length === 0 ? (
                        <p className="px-4 py-6 text-center text-[12.5px] text-ink-500">
                          {pending > 0 ? `${pending} audit${pending === 1 ? '' : 's'} currently in flight.` : 'No recent alerts.'}
                        </p>
                      ) : (
                        alerts.slice(0, 8).map((a) => (
                          <Link
                            key={a.id}
                            to={a.link || '/admin/enquiries'}
                            onClick={() => setAlertsOpen(false)}
                            className={`block px-4 py-3 transition hover:bg-surface2 ${a.is_read === 0 ? 'bg-primary-50/40' : ''}`}
                          >
                            <p className="text-[12.5px] font-semibold text-ink-900">{a.title}</p>
                            <p className="mt-0.5 line-clamp-2 text-[11.5px] text-ink-600">{a.body}</p>
                            <p className="mt-1 font-mono text-[10.5px] text-ink-400">{timeAgo(a.created_at)}</p>
                          </Link>
                        ))
                      )}
                    </div>
                    <Link
                      to="/admin/enquiries"
                      onClick={() => setAlertsOpen(false)}
                      className="block border-t border-line bg-surface2 px-4 py-2.5 text-center font-mono text-[11.5px] font-semibold text-primary-700 hover:underline"
                    >
                      Open audit queue →
                    </Link>
                  </div>
                </>
              )}
            </div>
            <div className="relative">
              <button onClick={() => setMenu((v) => !v)} className="flex items-center gap-2 rounded-lg py-1 pl-1 pr-2 transition hover:bg-ink-900/5" aria-haspopup="menu" aria-expanded={menu}>
                <span className="inline-flex items-center gap-2 rounded-lg border border-line bg-[#060D1A] px-2.5 py-1.5">
                  <span className="grid h-5 w-5 place-items-center rounded bg-[#38BDF8] font-mono text-[10px] font-bold text-[#060D1A]">{initials(user.full_name)}</span>
                  <span className="font-mono text-[11px] font-semibold text-[#F8FAFC]">{roleLabel[user.role]}</span>
                </span>
                <ChevronDown size={14} className="text-ink-500" />
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div className="absolute right-0 z-20 mt-2 w-60 animate-rise overflow-hidden rounded-xl border border-line bg-surface shadow-lift" role="menu">
                    <div className="border-b border-line px-4 py-3">
                      <p className="truncate text-[13px] font-semibold text-ink-900">{user.full_name}</p>
                      <p className="truncate font-mono text-[11px] text-ink-500">{roleLabel[user.role]} · {user.email}</p>
                    </div>
                    <Link to="/dashboard" className="flex items-center gap-2.5 px-4 py-2.5 text-[13px] text-ink-700 hover:bg-surface2" role="menuitem">
                      <Globe2 size={15} /> Customer portal
                    </Link>
                    <button onClick={async () => { await logout(); navigate('/admin/login') }}
                      className="flex w-full items-center gap-2.5 border-t border-line px-4 py-2.5 text-left text-[13px] text-ink-700 hover:bg-surface2" role="menuitem">
                      <LogOut size={15} /> Sign out
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6 sm:py-8"><Outlet /></main>
      </div>
    </div>
  )
}
