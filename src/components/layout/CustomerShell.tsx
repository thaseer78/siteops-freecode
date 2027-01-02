import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell, ChevronDown, FileBarChart2, Globe2, LayoutDashboard, ListChecks, LogOut, Menu,
  Moon, Plus, Settings, ShieldCheck, Sun, UserRound, X,
} from 'lucide-react'
import { useAuth } from '../../lib/auth'
import { api } from '../../lib/api'
import { useCustomerTheme } from '../../lib/customerTheme'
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
  const { theme, setTheme } = useCustomerTheme()
  const isDark = theme === 'dark'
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
      <div className={`flex h-[70px] items-center justify-between border-b px-5 ${isDark ? 'border-[#38BDF8]/15' : 'border-line'}`}>
        <Link to="/dashboard" aria-label="Inspectra Technologies home"><Logo light={isDark} /></Link>
        <button className={`rounded-lg p-1.5 lg:hidden ${isDark ? 'text-[#94A3B8] hover:bg-white/10 hover:text-[#F8FAFC]' : 'text-ink-500 hover:bg-ink-900/5 hover:text-ink-900'}`} onClick={() => setOpen(false)} aria-label="Close menu">
          <X size={18} />
        </button>
      </div>
      <div className="px-4 pt-4 pb-2">
        <Link to="/dashboard/websites?add=1" className={isDark ? 'btn w-full rounded-lg bg-[#38BDF8] text-[#060D1A] shadow-sm hover:bg-[#7DD3FC]' : 'btn-primary w-full'}>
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
              <span className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${isDark ? 'bg-[#38BDF8] text-[#060D1A]' : 'bg-[#B91C1C] text-white'}`}>{unread > 9 ? '9+' : unread}</span>
            )}
          </NavLink>
        ))}
      </nav>
      <div className={`mx-3 mb-3 rounded-xl border p-3.5 ${isDark ? 'border-[#38BDF8]/20 bg-gradient-to-br from-[#2563EB]/15 to-transparent' : 'border-amber-200 bg-amber-50/70'}`}>
        <div className={`flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[.1em] ${isDark ? 'text-[#38BDF8]' : 'text-amber-800'}`}>
          <ShieldCheck size={13} /> Inspectra Ops
        </div>
        <p className={`mt-1.5 text-[11.5px] leading-relaxed ${isDark ? 'text-[#CBD5E1]' : 'text-ink-600'}`}>
          Need repairs, AI automation, or ongoing maintenance? Write to inspectratechnologies@gmail.com.
        </p>
      </div>
      <div className={`border-t p-3 ${isDark ? 'border-[#38BDF8]/15' : 'border-line'}`}>
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border font-mono text-[12px] font-bold ${isDark ? 'border-[#38BDF8]/30 bg-[#38BDF8]/15 text-[#38BDF8]' : 'border-[#B91C1C]/25 bg-[#FEF2F2] text-[#B91C1C]'}`}>
            {initials(user?.full_name || 'Inspectra')}
          </span>
          <div className="min-w-0 flex-1">
            <p className={`truncate text-[12.5px] font-semibold ${isDark ? 'text-[#F8FAFC]' : 'text-ink-900'}`}>{user?.full_name}</p>
            <p className={`truncate font-mono text-[10.5px] ${isDark ? 'text-[#94A3B8]' : 'text-ink-500'}`}>{user?.email}</p>
          </div>
          <button onClick={async () => { await logout(); navigate('/') }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-medium transition ${isDark ? 'text-[#94A3B8] hover:bg-white/10 hover:text-[#F8FAFC]' : 'text-ink-600 hover:bg-ink-900/5 hover:text-ink-900'}`}>
            <LogOut size={14} /> Logout
          </button>
        </div>
      </div>
    </>
  )

  return (
    <div data-theme={theme} className={`customer-shell relative min-h-screen ${isDark ? 'bg-[#060D1A] text-[#CBD5E1]' : 'bg-page text-ink-700'}`}>
      {isDark ? (
        <>
          <div className="pointer-events-none fixed inset-0 z-0 spatial-grid-dark opacity-50" aria-hidden="true" />
          <div className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[360px] bg-[radial-gradient(60%_70%_at_70%_0%,rgba(56,189,248,0.10),transparent_70%)]" aria-hidden="true" />
        </>
      ) : (
        <div className="pointer-events-none fixed inset-0 z-0 spatial-grid opacity-35" aria-hidden="true" />
      )}

      <aside className={`fixed inset-y-0 left-0 z-40 hidden w-[252px] flex-col border-r backdrop-blur-xl lg:flex ${isDark ? 'border-[#38BDF8]/15 bg-[#0C172B]/95' : 'border-line bg-surface/95'}`}>{SidebarBody}</aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <aside className={`relative flex h-full w-[272px] flex-col border-r shadow-lift ${isDark ? 'border-[#38BDF8]/15 bg-[#0C172B]' : 'border-line bg-surface'}`}>{SidebarBody}</aside>
        </div>
      )}

      <div className="relative z-10 min-w-0 lg:pl-[252px]">
        <header className={`sticky top-0 z-30 flex h-[70px] items-center gap-3 border-b px-4 backdrop-blur-xl sm:px-6 ${isDark ? 'border-[#38BDF8]/14 bg-[#060D1A]/85' : 'border-line bg-surface/90'}`}>
          <button className={`rounded-lg p-2 lg:hidden ${isDark ? 'text-[#CBD5E1] hover:bg-white/[.06] hover:text-[#F8FAFC]' : 'text-ink-600 hover:bg-ink-900/5 hover:text-ink-900'}`} onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={19} />
          </button>
          <div className="hidden min-w-0 flex-1 sm:block">
            <p className={`truncate text-[13px] ${isDark ? 'text-[#94A3B8]' : 'text-ink-500'}`}>
              {greeting}, <span className={`font-semibold ${isDark ? 'text-[#F8FAFC]' : 'text-ink-900'}`}>{user?.full_name?.split(' ')[0]}</span>
              {user?.company ? <span className={`font-mono text-[11.5px] ${isDark ? 'text-[#7E90AA]' : 'text-ink-500'}`}> · {user.company}</span> : ''}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div
              role="group"
              aria-label="Dashboard theme"
              className={`inline-flex items-center rounded-lg border p-0.5 ${isDark ? 'border-[#38BDF8]/20 bg-[#0C172B]' : 'border-line bg-surface2'}`}
            >
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                aria-label="Light mode"
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition ${
                  theme === 'light'
                    ? 'bg-surface text-ink-900 shadow-sm'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                <Sun size={14} className={theme === 'light' ? 'text-amber-600' : ''} />
                <span className="hidden sm:inline">Light</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                aria-label="Dark mode"
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition ${
                  theme === 'dark'
                    ? 'bg-[#38BDF8] text-[#060D1A] font-semibold shadow-sm'
                    : 'text-ink-600 hover:text-ink-900'
                }`}
              >
                <Moon size={14} />
                <span className="hidden sm:inline">Dark</span>
              </button>
            </div>
            <Link to="/dashboard/notifications" className={`relative rounded-lg border border-transparent p-2 transition ${isDark ? 'text-[#CBD5E1] hover:border-[#38BDF8]/25 hover:bg-white/[.04] hover:text-[#F8FAFC]' : 'text-ink-600 hover:border-line hover:bg-surface2 hover:text-ink-900'}`} aria-label="Notifications">
              <Bell size={18} />
              {unread > 0 && <span className={`absolute right-1.5 top-1.5 h-2 w-2 rounded-full ring-2 ${isDark ? 'bg-[#38BDF8] ring-[#060D1A]' : 'bg-[#B91C1C] ring-white'}`} />}
            </Link>
            <div className="relative">
              <button onClick={() => setMenu((v) => !v)} className={`flex items-center gap-2 rounded-lg border py-1 pl-1.5 pr-2.5 transition ${isDark ? 'border-[#38BDF8]/20 bg-[#0C172B] hover:border-[#38BDF8]/45' : 'border-line bg-surface hover:border-ink-400'}`} aria-haspopup="menu" aria-expanded={menu}>
                <span className={`grid h-7 w-7 place-items-center rounded-md font-mono text-[11px] font-bold ${isDark ? 'bg-gradient-to-br from-[#38BDF8] to-[#2563EB] text-[#060D1A]' : 'bg-gradient-to-br from-[#B91C1C] to-[#D97706] text-white'}`}>
                  {initials(user?.full_name || 'I')}
                </span>
                <ChevronDown size={14} className={isDark ? 'text-[#94A3B8]' : 'text-ink-500'} />
              </button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                  <div className={`absolute right-0 z-20 mt-2 w-60 animate-rise overflow-hidden rounded-xl border shadow-lift ${isDark ? 'border-[#38BDF8]/20 bg-[#0C172B]' : 'border-line bg-surface'}`} role="menu">
                    <div className={`border-b px-4 py-3 ${isDark ? 'border-white/[.08]' : 'border-line'}`}>
                      <p className={`truncate text-[13px] font-semibold ${isDark ? 'text-[#F8FAFC]' : 'text-ink-900'}`}>{user?.full_name}</p>
                      <p className={`truncate font-mono text-[11px] ${isDark ? 'text-[#94A3B8]' : 'text-ink-500'}`}>{user?.email}</p>
                    </div>
                    <Link to="/dashboard/settings" className={`flex items-center gap-2.5 px-4 py-2.5 text-[13px] ${isDark ? 'text-[#E2E8F0] hover:bg-white/[.05] hover:text-white' : 'text-ink-700 hover:bg-surface2 hover:text-ink-900'}`} role="menuitem">
                      <UserRound size={15} /> Profile & settings
                    </Link>
                    {user?.role !== 'customer' && (
                      <Link to="/admin" className={`flex items-center gap-2.5 px-4 py-2.5 text-[13px] ${isDark ? 'text-[#E2E8F0] hover:bg-white/[.05] hover:text-white' : 'text-ink-700 hover:bg-surface2 hover:text-ink-900'}`} role="menuitem">
                        <ShieldCheck size={15} /> Operations console
                      </Link>
                    )}
                    <button onClick={async () => { await logout(); navigate('/') }}
                      className={`flex w-full items-center gap-2.5 border-t px-4 py-2.5 text-left text-[13px] ${isDark ? 'border-white/[.08] text-[#E2E8F0] hover:bg-white/[.05] hover:text-white' : 'border-line text-ink-700 hover:bg-surface2 hover:text-ink-900'}`} role="menuitem">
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
