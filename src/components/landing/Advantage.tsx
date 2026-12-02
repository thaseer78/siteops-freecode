import { ArrowRight, CheckCircle2, TrendingUp } from 'lucide-react'
import { Reveal, useInView, useSpotlight } from './motion'
import { featureCards, type FeatureCard } from './data'

function TrendChart({ inView }: { inView: boolean }) {
  const before = [31, 44, 38, 52, 46, 58]
  const after = [42, 58, 63, 71, 80, 92]
  const w = 260
  const h = 84
  const toPoints = (values: number[]) =>
    values
      .map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / 100) * h}`)
      .join(' ')

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-[84px] w-full"
      role="img"
      aria-label="Sample score trend rising from 31 to 92 across six audits"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="afterFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity=".38" />
          <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((p) => (
        <line key={p} x1="0" x2={w} y1={h * p} y2={h * p} stroke="rgba(224,242,254,.08)" strokeWidth="1" />
      ))}
      <polyline
        points={toPoints(before)}
        fill="none"
        stroke="rgba(224,242,254,.28)"
        strokeWidth="2"
        strokeDasharray="4 4"
        strokeLinecap="round"
      />
      <polygon points={`0,${h} ${toPoints(after)} ${w},${h}`} fill="url(#afterFill)" opacity={inView ? 1 : 0} className="transition-opacity duration-700" />
      <polyline
        points={toPoints(after)}
        fill="none"
        stroke="#38BDF8"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{
          strokeDasharray: 900,
          strokeDashoffset: inView ? 0 : 900,
          transition: 'stroke-dashoffset 1200ms cubic-bezier(.2,.7,.2,1)',
        }}
      />
      <circle cx={w} cy={h - (92 / 100) * h} r="3.5" fill="#38BDF8" opacity={inView ? 1 : 0} className="transition-opacity delay-700 duration-500" />
    </svg>
  )
}

function DashboardMock() {
  const { ref, inView } = useInView<HTMLDivElement>({ threshold: 0.25 })
  return (
    <div ref={ref} data-revealed={inView ? 'true' : 'false'} className="relative">
      <div className="relative overflow-hidden rounded-xl border border-[#38BDF8]/25 bg-[#060D1A] shadow-lift">
        <div className="relative overflow-hidden p-5 sm:p-6">
          <div className="scan-line" aria-hidden="true" />

          <div className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#EF4444]/70" />
            <span className="h-2 w-2 rounded-full bg-[#F59E0B]/70" />
            <span className="h-2 w-2 rounded-full bg-[#10B981]/70" />
            <span className="ml-3 font-mono text-[11.5px] uppercase tracking-[.12em] text-[#94A3B8]">sample-preview.example</span>
            <span className="ml-auto rounded border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-[.08em] text-[#38BDF8]">
              Sample
            </span>
          </div>

          <div className="mt-5 flex items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-[#94A3B8]">Health trend · 6 audits</p>
              <p className="mt-1.5 flex items-baseline gap-2.5">
                <span className="font-mono text-[32px] font-bold leading-none text-[#F8FAFC] tabular-nums">92</span>
                <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-[#34D399]">
                  <TrendingUp size={12} /> +61 pts
                </span>
              </p>
            </div>
            <p className="text-right font-mono text-[12px] leading-snug text-[#94A3B8]">
              Baseline <span className="font-semibold text-[#F8FAFC] tabular-nums">31</span>
              <br />
              now <span className="font-semibold text-[#38BDF8] tabular-nums">92</span>
            </p>
          </div>

          <div className="mt-4">
            <TrendChart inView={inView} />
          </div>

          <ul className="mt-4 space-y-2">
            {[
              ['Hero image 2.4 MB → 180 KB', true],
              ['Render-blocking font CSS deferred', true],
              ['Missing meta description on 3 pages', true],
              ['Tap targets under 44px', false],
            ].map(([label, done], i) => (
              <li
                key={label as string}
                className="flex items-center gap-2.5 rounded-lg border border-white/[.07] bg-white/[.03] px-3 py-2"
                style={{
                  opacity: inView ? 1 : 0,
                  transform: inView ? 'none' : 'translate3d(0,8px,0)',
                  transition: `opacity 500ms cubic-bezier(.2,.7,.2,1) ${300 + i * 90}ms, transform 500ms cubic-bezier(.2,.7,.2,1) ${300 + i * 90}ms`,
                }}
              >
                <CheckCircle2
                  size={14}
                  className={`shrink-0 ${done ? 'text-[#10B981]' : 'text-[#94A3B8]'}`}
                  aria-hidden="true"
                />
                <span className={`flex-1 text-[13px] leading-snug ${done ? 'text-[#E2E8F0]' : 'text-[#94A3B8]'}`}>
                  {label as string}
                </span>
                {done ? (
                  <span className="rounded border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[.08em] text-[#34D399]">
                    Fixed
                  </span>
                ) : (
                  <span className="rounded border border-[#38BDF8]/30 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[.08em] text-[#38BDF8]">
                    Queued
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}

function FeatureTile({ card, index }: { card: FeatureCard; index: number }) {
  const spot = useSpotlight<HTMLDivElement>()
  const wide = card.span === 'wide'
  const Icon = card.icon
  return (
    <Reveal delay={index} className={wide ? 'sm:col-span-2 lg:col-span-2' : ''}>
      <div
        ref={spot.ref}
        onPointerMove={spot.onPointerMove}
        className="spot-card group flex h-full flex-col rounded-xl border border-line bg-surface p-6"
      >
        <span className="mb-4 grid h-10 w-10 place-items-center rounded-lg border border-primary-200 bg-primary-50 text-primary-700" aria-hidden="true">
          <Icon size={18} strokeWidth={1.8} />
        </span>
        <h3 className="font-display text-[17px] font-bold text-ink-900">{card.title}</h3>
        <p className="mt-2 text-[14px] leading-relaxed text-ink-600">{card.body}</p>
      </div>
    </Reveal>
  )
}

export default function Advantage() {
  return (
    <section id="features" className="relative scroll-mt-24 overflow-hidden bg-page">
      <div className="pointer-events-none absolute inset-0 spatial-grid opacity-55" aria-hidden="true" />
      <div className="shell relative py-16 lg:py-24">
        <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-14">
          <div className="min-w-0 lg:col-span-6">
            <p className="mb-3 inline-flex items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[.1em] text-primary-700">
              Operations architecture
            </p>
            <h2 className="font-display text-[32px] font-bold leading-[1.06] tracking-[-0.03em] text-ink-900 sm:text-[42px] lg:text-[46px]">
              Building the website was the easy part.
            </h2>
            <p className="mt-5 max-w-[52ch] text-[16px] leading-[1.65] text-ink-600">
              AI builders and freelancers get you online in a weekend. Six months later the homepage takes
              five seconds to load, images are unoptimised, meta tags are missing, and nobody on the team
              knows what to fix — or in what order. Meanwhile every slow page quietly costs enquiries.
            </p>
            <p className="mt-4 max-w-[52ch] text-[16px] leading-[1.65] text-ink-600">
              Inspectra Technologies fills that gap with a repeatable technical operations process, custom
              engineering and intelligent automation — not a one-time PDF.
            </p>
            <a
              href="#services"
              className="group/cta mt-7 inline-flex min-h-[28px] items-center gap-2 py-1 text-[14.5px] font-bold text-primary-700 transition hover:text-primary-600"
            >
              Explore all services <ArrowRight size={16} className="cta-arrow" />
            </a>
          </div>
          <div className="min-w-0 lg:col-span-6">
            <Reveal variant="scale" delay={1}>
              <DashboardMock />
            </Reveal>
          </div>
        </div>

        <div id="services" className="mt-16 grid scroll-mt-24 grid-cols-1 gap-4 sm:grid-cols-2 lg:mt-20 lg:grid-cols-3">
          {featureCards.map((card, i) => (
            <FeatureTile key={card.title} card={card} index={i} />
          ))}
        </div>

        <Reveal delay={2} className="mt-8">
          <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-line bg-surface px-6 py-5 shadow-card sm:flex-row sm:items-center">
            <p className="text-[14.5px] leading-relaxed text-ink-600">
              Want to see what an actual audit report looks like before you register?
            </p>
            <a
              href="#sample-report"
              className="group/cta inline-flex shrink-0 items-center gap-2 rounded-lg border border-line bg-surface2 px-4 py-2.5 text-[13.5px] font-semibold text-ink-900 transition hover:border-ink-400"
            >
              See sample report <ArrowRight size={15} className="cta-arrow" />
            </a>
          </div>
        </Reveal>
      </div>
    </section>
  )
}
