import { Link } from 'react-router-dom'
import { footerColumns } from './landing/data'

/**
 * Inspectra Technologies emblem:
 * Sharp angular vision prism intersected by an orbital electric-blue ribbon
 * on a deep-navy foundation.
 */
export function InspectraSymbol({ size = 20, light = true }: { size?: number; light?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="inspectra-ribbon" x1="4" y1="24" x2="28" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#E0F2FE" />
        </linearGradient>
      </defs>
      {/* Sharp angular diamond/prism */}
      <polygon
        points="16,4 27,16 16,28 5,16"
        stroke={light ? '#7DD3FC' : '#2563EB'}
        strokeWidth="1.9"
        strokeLinejoin="round"
        fill={light ? 'rgba(37, 99, 235, 0.16)' : 'rgba(37, 99, 235, 0.08)'}
      />
      {/* Orbital ribbon arc */}
      <path
        d="M5.5 19.5C9.5 11.5 22.5 11.5 26.5 12.5"
        stroke="url(#inspectra-ribbon)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Focal intelligence node */}
      <circle cx="16" cy="16" r="2.6" fill={light ? '#E0F2FE' : '#1D4ED8'} />
    </svg>
  )
}

export function Logo({ light = false, compact = false }: { light?: boolean; compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[#38BDF8]/35 bg-[#060D1A] shadow-sm">
        <InspectraSymbol size={20} light />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span
            className={`font-display text-[16.5px] font-bold tracking-[-0.03em] ${
              light ? 'text-[#F8FAFC]' : 'text-ink-900'
            }`}
          >
            Inspectra
          </span>
          <span
            className={`font-mono text-[8.5px] font-semibold uppercase tracking-[.22em] ${
              light ? 'text-[#7DD3FC]/85' : 'text-primary-700'
            }`}
          >
            Technologies
          </span>
        </span>
      )}
    </span>
  )
}

export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <span
      className={`grid h-10 w-10 place-items-center rounded-lg border border-[#38BDF8]/35 bg-gradient-to-br from-[#1D4ED8] to-[#060D1A] shadow-sm ${className}`}
    >
      <InspectraSymbol size={22} light />
    </span>
  )
}

/**
 * Spatial deep-navy footer with electric-blue hairline rules.
 * The operator console is deliberately not linked from the public site.
 */
export function FooterLinks() {
  return (
    <footer className="relative overflow-hidden border-t border-[#38BDF8]/15 bg-[#060D1A]/80 text-[#F8FAFC]">
      <div className="pointer-events-none absolute inset-0 spatial-grid-dark opacity-45" aria-hidden="true" />
      <div className="shell relative py-14 lg:py-16">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-12 lg:gap-8">
          <div className="sm:col-span-2 lg:col-span-5">
            <Logo light />
            <p className="mt-4 max-w-[42ch] text-[14px] leading-relaxed text-[#CBD5E1]">
              Inspectra Technologies builds intelligent digital products, AI-powered applications, custom software, and
              website operations for businesses in India and worldwide.
            </p>
            <p className="mt-4 max-w-[42ch] font-mono text-[11.5px] leading-relaxed text-[#7DD3FC]/80">
              Beyond Logic. Into Possibility. · Remote-first · India &amp; International
            </p>
          </div>

          {footerColumns.map((col) => (
            <nav key={col.heading} aria-label={col.heading} className="lg:col-span-2">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-[#38BDF8]/85">{col.heading}</p>
              <ul className="mt-4 space-y-2">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <Link
                      to={l.href}
                      className="inline-flex min-h-[28px] items-center py-1 text-[13.5px] text-[#CBD5E1] transition-colors hover:text-white"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div className="lg:col-span-3">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-[#38BDF8]/85">Contact</p>
            <ul className="mt-4 space-y-2">
              <li>
                <a
                  href="mailto:inspectratechnologies@gmail.com"
                  className="inline-flex min-h-[28px] items-center break-all py-1 text-[13.5px] text-[#CBD5E1] transition-colors hover:text-white"
                >
                  inspectratechnologies@gmail.com
                </a>
              </li>
              <li>
                <Link
                  to="/contact"
                  className="inline-flex min-h-[28px] items-center py-1 text-[13.5px] text-[#94A3B8] transition-colors hover:text-white"
                >
                  Contact &amp; enquiries →
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-white/[.08] pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-mono text-[12px] text-[#94A3B8]">
            © {new Date().getFullYear()} Inspectra Technologies · Beyond Logic. Into Possibility.
          </p>
          <p className="max-w-[52ch] text-[12.5px] leading-relaxed text-[#7E90AA]">
            Website audits use Google PageSpeed Insights. No security certification is claimed.
          </p>
        </div>
      </div>
    </footer>
  )
}
