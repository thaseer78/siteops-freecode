import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, ShieldCheck } from 'lucide-react'
import { Logo } from '../Brand'

export function AuthLayout({ children, mode = 'customer', title, subtitle }: {
  children: ReactNode
  mode?: 'customer' | 'admin'
  title: string
  subtitle: string
}) {
  const isAdmin = mode === 'admin'
  const points = isAdmin
    ? ['Database-controlled roles', 'Every action written to the activity log', 'Customers can never self-promote']
    : ['Free initial audit for your first website', 'Branded PDF diagnostic reports', 'Unified web & mobile operations account']
  return (
    <div data-theme="light" className="relative grid min-h-screen bg-page lg:grid-cols-[1.02fr_1fr]">
      {/* Left atmospheric spatial deep-navy panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[#060D1A]/75 p-10 text-[#F8FAFC] lg:flex">
        <div className="pointer-events-none absolute inset-0 spatial-perspective opacity-60" aria-hidden="true" />
        <div className="pointer-events-none absolute left-1/3 top-0 h-[380px] w-[480px] -translate-x-1/2 rounded-full bg-[#2563EB]/20 blur-[120px]" aria-hidden="true" />

        <div className="relative flex items-center gap-3">
          <Link to={isAdmin ? '/admin/login' : '/'} aria-label="Inspectra Technologies"><Logo light /></Link>
          {isAdmin && (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[.1em] text-[#38BDF8]">
              <ShieldCheck size={11} /> Operations
            </span>
          )}
        </div>

        <div className="relative max-w-sm">
          <p className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-[.14em] text-[#38BDF8]">
            {isAdmin ? 'Operations command' : 'Beyond Logic. Into Possibility.'}
          </p>
          <h2 className="font-display text-[34px] font-bold leading-[1.08] tracking-[-.03em] text-[#F8FAFC]">
            {isAdmin ? 'Run website operations without cutting corners.' : 'Intelligent digital products and website operations.'}
          </h2>
          <p className="mt-4 text-[14px] leading-relaxed text-[#CBD5E1]">
            {isAdmin
              ? 'Review customer requests, run real PageSpeed audits, deliver branded PDFs and keep a full audit trail of who did what.'
              : 'Inspectra Technologies keeps business websites fast, searchable and maintained — with measurements you can trust and fixes ranked by impact.'}
          </p>
          <ul className="mt-7 space-y-3">
            {points.map((p) => (
              <li key={p} className="flex items-start gap-2.5 text-[13px] text-[#E2E8F0]">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#38BDF8]" /> {p}
              </li>
            ))}
          </ul>
        </div>

        <p className="relative font-mono text-[11px] leading-relaxed text-[#94A3B8]">
          Audits are produced by Google Lighthouse via the PageSpeed Insights API. Inspectra Technologies does not claim
          security certification or penetration testing.
        </p>
      </div>

      {/* Right crisp ice-white form surface */}
      <div className="relative flex flex-col bg-page">
        <div className="pointer-events-none absolute inset-0 spatial-grid opacity-55" aria-hidden="true" />
        <div className="relative flex h-16 items-center justify-between px-5 lg:hidden">
          <Link to={isAdmin ? '/admin/login' : '/'} aria-label="Inspectra Technologies"><Logo /></Link>
        </div>
        <div className="relative flex flex-1 items-center justify-center px-5 py-10 sm:px-10">
          <div className="w-full max-w-[420px]">
            <div className="rounded-xl border border-line bg-surface p-6 shadow-lift sm:p-8">
              <div className="mb-6 flex items-center justify-between border-b border-line pb-4">
                <span className="hidden lg:block"><Logo /></span>
                <span className="ml-auto font-mono text-[11.5px] text-ink-500">
                  {isAdmin ? (
                    <Link to="/login" className="font-semibold text-primary-700 transition hover:text-primary-600">Customer sign in →</Link>
                  ) : (
                    <Link to="/admin/login" className="font-semibold text-primary-700 transition hover:text-primary-600">Operations console →</Link>
                  )}
                </span>
              </div>
              <h1 className="font-display text-[25px] font-bold tracking-[-.025em] text-ink-900">{title}</h1>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-500">{subtitle}</p>
              <div className="mt-6">{children}</div>
            </div>
          </div>
        </div>
        <div className="relative px-5 py-5 text-center font-mono text-[11.5px] text-ink-500 lg:px-8">
          © {new Date().getFullYear()} Inspectra Technologies · <a href="mailto:inspectratechnologies@gmail.com" className="transition hover:text-ink-900">inspectratechnologies@gmail.com</a>
        </div>
      </div>
    </div>
  )
}
