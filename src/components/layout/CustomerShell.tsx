import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell, ChevronDown, FileBarChart2, Globe2, LayoutDashboard, ListChecks, LogOut, Menu,
  Settings, ShieldCheck, UserRound, X, Plus,
} from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { api } from '../../lib/api'
import { Logo } from '../Brand'
import { initials } from '../../lib/format'

const nav = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/dashboard/websites', label: 'My websites', icon: Globe2 },
  { to: '/dashboard/requests', label: 'Audit requests', icon: ListChecks },
  { to: '/dashboard/reports', label: 'Reports', icon: FileBarChart2 },
  { to: '/dashboard/notifications', label: 'Notifications', icon: Bell },
  { to: '/dashboard/settings', label: 'Profile & settings', icon: Settings },
]

export default function CustomerShell() {
  const { user, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const [unread, setUnread] = useState(0)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => { setOpen(false); setMenu(false) }, [location.pathname])
  useEffect(() => {
    let alive = true
    const load = () => api.get<{ unread: number }>('/notifications')
      .then((r) => { if (alive) setUnread(r.unread) }).catch(() => {})
    void load()
    const t = setInterval(load, 60_000)
    return () => { alive = false; clearInterval(t) }
  }, [location.pathname])

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  const SidebarBody = (
    <>
      <div className="flex h-[70px] items-center justify-between border-b border-[#38BDF8]/15 px-5">
        <Link to="/dashboard" aria-label="Inspectra Technologies home"><Logo light /></Link>
        <button className="rounded-lg p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-[#F8FAFC] lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
          <X size={18} />
        </button>
      </div>
      <div className="px-4 pt-4 pb-2">
        <Link to="/dashboard/websites?add=1" className="btn w-full rounded-lg bg-[#38BDF8] text-[#060D1A] shadow-sm hover:bg-[#7DD3FC]">
          <Plus size={15} /> Add website
        </Link>
      </div>
      <nav className="mt-3 flex-1 space-y-1 px-3" aria-label="Main">
        {nav.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end}
            className={({ isActive }) => `nav-link ${isActive ? 'nav-link-active' : ''}`}>
            <item.icon size={17} strokeWidth={1.9} />
            <span className="flex-1">{item.label}</span>
            {item.label === 'Notifications' && unread > 0 && (
              <span className="rounded-md bg-[#38BDF8] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#060D1A]">{unread > 9 ? '9+' : unread}</span>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="mx-3 mb-3 rounded-xl border border-[#38BDF8]/20 bg-gradient-to-br from-[#2563EB]/15 to-transparent p-3.5">
        <div className="flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[.1em] text-[#38BDF8]">
          <ShieldCheck size={13} /> Inspectra Ops
        </div>
        <p className="mt-1.5 text-[11.5px] leading-relaxed text-[#CBD5E1]">
          Need repairs, AI automation, or ongoing maintenance? Write to inspectratechnologies@gmail.com.
        </p>
      </div>
      <div className="border-t border-[#38BDF8]/15 p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/15 font-mono text-[12px] font-bold text-[#38BDF8]">
            {initials(user?.full_name || 'Inspectra')}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12.5px] font-semibold text-[#F8FAFC]">{user?.full_name}</p>
            <p className="truncate font-mono text-[10.5px] text-[#94A3B8]">{user?.email}</p>
          </div>
          <button onClick={async () => { await logout(); navigate('/') }}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-medium text-[#94A3B8] transition hover:bg-white/10 hover:text-[#F8FAFC]">
            <LogOut size={14} /> Logout
          </button>
        </div>
      </div>
    </>
  )

  return (
    <div data-theme="dark" className="relative min-h-screen bg-[#060D1A] text-[#CBD5E1]">
      <div className="pointer-events-none fixed inset-0 z-0 spatial-grid-dark opacity-50" aria-hidden="true" />
      <div className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[360px] bg-[radial-gradient(60%_70%_at_70%_0%,rgba(56,189,248,0.10),transparent_70%)]" aria-hidden="true" />

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[252px] flex-col border-r border-[#38BDF8]/15 bg-[#0C172B]/95 backdrop-blur-xl lg:flex">{SidebarBody}</aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <aside className="relative flex h-full w-[272px] flex-col border-r border-[#38BDF8]/15 bg-[#0C172B] shadow-lift">{SidebarBody}</aside>
        </div>
      )}

      <div className="relative z-10 min-w-0 lg:pl-[252px]">
        <header className="sticky top-0 z-30 flex h-[70px] items-center gap-3 border-b border-[#38BDF8]/14 bg-[#060D1A]/85 px-4 backdrop-blur-xl sm:px-6">
          <button className="rounded-lg p-2 text-[#CBD5E1] hover:bg-white/[.06] hover:text-[#F8FAFC] lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={19} />
          </button>
          <div className="hidden min-w-0 flex-1 sm:block">
            <p className="truncate text-[13px] text-[#94A3B8]">
              {greeting}, <span className="font-semibold text-[#F8FAFC]">{user?.full_name?.split(' ')[0]}</span>
              {user?.company ? <span className="font-mono text-[11.5px] text-[#7E90AA]"> · {user.company}</span> : ''}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/dashboard/notifications" className="relative rounded-lg border border-transparent p-2 text-[#CBD5E1] transition hover:border-[#38BDF8]/25 hover:bg-white/[.04] hover:text-[#F8FAFC]" aria-label="Notifications">
              <Bell size={18} />
              {unread > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#38BDF8] ring-2 ring-[#060D1A]" />}
            </Link>
            <div className="relative">
              <button onClick={() => setMenu((v) => !v)} className="flex items-center gap-2 rounded-lg border border-[#38BDF8]/20 bg-[#0C172B] py-1 pl-1.5 pr-2.5 transition hover:border-[#38BDF8]/45" aria-haspopup="menu" aria-expanded={menu}>
                <span className="grid h-7 w-7 place-items-center rounded-md bg-gradient-to-br from-[#38BDF8] to-[#2563EB] font-mono text-[11px] font-bold text-[#060D1A]">
                  {initials(user?.full_name || 'I')}
                </span>
                <ChevronDown size={14} className="text-[#94A3B8]" />
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div className="absolute right-0 z-20 mt-2 w-60 animate-rise overflow-hidden rounded-xl border border-[#38BDF8]/20 bg-[#0C172B] shadow-lift" role="menu">
                    <div className="border-b border-white/[.08] px-4 py-3">
                      <p className="truncate text-[13px] font-semibold text-[#F8FAFC]">{user?.full_name}</p>
                      <p className="truncate font-mono text-[11px] text-[#94A3B8]">{user?.email}</p>
                    </div>
                    <Link to="/dashboard/settings" className="flex items-center gap-2.5 px-4 py-2.5 text-[13px] text-[#E2E8F0] hover:bg-white/[.05] hover:text-white" role="menuitem">
                      <UserRound size={15} /> Profile & settings
                    </Link>
                    {user?.role !== 'customer' && (
                      <Link to="/admin" className="flex items-center gap-2.5 px-4 py-2.5 text-[13px] text-[#E2E8F0] hover:bg-white/[.05] hover:text-white" role="menuitem">
                        <ShieldCheck size={15} /> Operations console
                      </Link>
                    )}
                    <button onClick={async () => { await logout(); navigate('/') }}
                      className="flex w-full items-center gap-2.5 border-t border-white/[.08] px-4 py-2.5 text-left text-[13px] text-[#E2E8F0] hover:bg-white/[.05] hover:text-white" role="menuitem">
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
