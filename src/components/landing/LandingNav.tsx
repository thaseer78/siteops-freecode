import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, Menu, X } from 'lucide-react'
import { Logo } from '../Brand'
import { useAuth } from '../../lib/auth'
import { useScrolledPast } from './motion'

const LINKS = [
  { label: 'Services', href: '#services' },
  { label: 'Features', href: '#features' },
  { label: 'How it works', href: '#how' },
  { label: 'Pricing', href: '#pricing' },
  { label: 'FAQ', href: '#faq' },
]

export default function LandingNav() {
  const { user } = useAuth()
  const location = useLocation()
  const scrolled = useScrolledPast(40)
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  useEffect(() => {
    setOpen(false)
  }, [location.pathname, location.hash])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
        return
      }
      if (e.key !== 'Tab') return
      const panel = panelRef.current
      if (!panel) return
      const focusables = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
      if (!focusables.length) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const t = window.setTimeout(() => {
      panelRef.current?.querySelector<HTMLElement>('a[href], button')?.focus()
    }, 60)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.clearTimeout(t)
    }
  }, [open, close])

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  const dashboardHref = user ? (user.role === 'customer' ? '/dashboard' : '/admin') : null

  return (
    <>
      <header
        className={`sticky top-0 z-50 border-b border-white/[.08] bg-[#060D1A]/95 text-[#F8FAFC] transition-all duration-300 ${
          scrolled ? 'nav-scrolled' : ''
        }`}
      >
        <div className="shell flex h-16 items-center gap-6 lg:h-[72px]">
          <Link to="/" aria-label="Inspectra Technologies home" className="shrink-0">
            <Logo light />
          </Link>

          <nav aria-label="Sections" className="ml-4 hidden items-center gap-7 lg:flex">
            {LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                className="py-2 text-[13.5px] font-medium text-[#CBD5E1] transition-colors hover:text-[#38BDF8]"
              >
                {l.label}
              </a>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2.5 sm:gap-3">
            {dashboardHref ? (
              <Link
                to={dashboardHref}
                className="inline-flex items-center gap-2 rounded-lg bg-[#38BDF8] px-4 py-2 text-[13.5px] font-semibold text-[#060D1A] transition hover:bg-[#7DD3FC]"
              >
                Open dashboard <ArrowRight size={15} />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="hidden rounded-lg px-3 py-2 text-[13.5px] font-medium text-[#CBD5E1] transition-colors hover:text-white sm:inline-flex"
                >
                  Sign in
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#38BDF8] px-4 py-2 text-[13.5px] font-semibold text-[#060D1A] transition hover:bg-[#7DD3FC] sm:px-5"
                >
                  Start free <ArrowRight size={15} />
                </Link>
                <button
                  ref={triggerRef}
                  type="button"
                  onClick={() => setOpen(true)}
                  aria-expanded={open}
                  aria-controls="landing-mobile-drawer"
                  aria-label="Open menu"
                  className="grid h-10 w-10 place-items-center rounded-lg border border-[#38BDF8]/25 bg-[#0C172B] text-[#F8FAFC] transition-colors hover:border-[#38BDF8] lg:hidden"
                >
                  <Menu size={18} />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {open && (
        <div className="fixed inset-0 z-[55] lg:hidden" role="presentation">
          <div
            className="drawer-scrim absolute inset-0 bg-black/70 backdrop-blur-sm"
            data-open={open}
            onClick={close}
            aria-hidden="true"
          />
          <div
            id="landing-mobile-drawer"
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Site navigation"
            data-open={open}
            className="drawer-panel absolute inset-y-0 right-0 flex w-[86%] max-w-[340px] flex-col border-l border-[#38BDF8]/20 bg-[#060D1A] px-5 pb-6 pt-4 text-[#F8FAFC]"
          >
            <div className="flex items-center justify-between border-b border-white/[.08] pb-4">
              <Logo light />
              <button
                type="button"
                onClick={close}
                aria-label="Close menu"
                className="grid h-10 w-10 place-items-center rounded-lg border border-[#38BDF8]/25 bg-[#0C172B] text-[#F8FAFC] transition-colors hover:border-[#38BDF8]"
              >
                <X size={18} />
              </button>
            </div>

            <nav aria-label="Sections" className="mt-6 flex flex-col">
              {LINKS.map((l) => (
                <a
                  key={l.href}
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="border-b border-white/[.07] px-2 py-3.5 text-[15.5px] font-medium text-[#E2E8F0] transition-colors hover:text-[#38BDF8]"
                >
                  {l.label}
                </a>
              ))}
            </nav>

            <div className="mt-6 pt-2">
              {dashboardHref ? (
                <Link
                  to={dashboardHref}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#38BDF8] px-4 py-3 text-[14.5px] font-semibold text-[#060D1A] transition hover:bg-[#7DD3FC]"
                  onClick={() => setOpen(false)}
                >
                  Open dashboard <ArrowRight size={15} />
                </Link>
              ) : (
                <div className="flex flex-col gap-2.5">
                  <Link
                    to="/login"
                    onClick={() => setOpen(false)}
                    className="inline-flex w-full items-center justify-center rounded-lg border border-[#38BDF8]/25 bg-[#0C172B] px-4 py-3 text-[14.5px] font-semibold text-[#F8FAFC] transition hover:border-[#38BDF8]"
                  >
                    Sign in
                  </Link>
                  <Link
                    to="/register"
                    onClick={() => setOpen(false)}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#38BDF8] px-4 py-3 text-[14.5px] font-semibold text-[#060D1A] transition hover:bg-[#7DD3FC]"
                  >
                    Start free <ArrowRight size={15} />
                  </Link>
                </div>
              )}
            </div>

            <p className="mt-auto pt-6 font-mono text-[11.5px] leading-relaxed text-[#94A3B8]">
              Audits use Google PageSpeed Insights. No security certification is claimed.
            </p>
          </div>
        </div>
      )}
    </>
  )
}
