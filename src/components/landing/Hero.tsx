import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, TrendingUp } from 'lucide-react'
import { CountUp, Reveal, useInView, useMagnetic, usePrefersReducedMotion, useTilt } from './motion'
import { sampleScores } from './data'

function WordRise({ text, startIndex = 0, className = '' }: { text: string; startIndex?: number; className?: string }) {
  return (
    <>
      {text.split(' ').map((word, i, all) => (
        <span key={`${word}-${i}`}>
          <span className={`word-rise ${className}`} style={{ '--i': startIndex + i } as React.CSSProperties}>
            {word}
          </span>
          {i < all.length - 1 ? ' ' : ''}
        </span>
      ))}
    </>
  )
}

function ScoreRing({ score }: { score: number }) {
  const { ref, inView } = useInView<HTMLDivElement>({ threshold: 0.4 })
  const reduced = usePrefersReducedMotion()
  const [sweep, setSweep] = useState(0)

  useEffect(() => {
    if (!inView) return
    if (reduced) {
      setSweep(score)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / 1200)
      const eased = 1 - Math.pow(1 - p, 3)
      setSweep(score * eased)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [inView, reduced, score])

  return (
    <div
      ref={ref}
      data-revealed={inView ? 'true' : 'false'}
      className="score-ring float-soft relative grid h-28 w-28 shrink-0 place-items-center rounded-full p-2.5"
      style={{ '--sweep': sweep } as React.CSSProperties}
      role="img"
      aria-label={`Sample overall score ${score} out of 100`}
    >
      <div className="grid h-full w-full place-items-center rounded-full border border-white/[.08] bg-[#081121]">
        <div className="text-center">
          <span className="block font-mono text-[28px] font-bold leading-none text-[#F8FAFC] tabular-nums">
            <CountUp value={score} />
          </span>
          <span className="mt-1 block font-mono text-[10px] uppercase tracking-[.14em] text-[#94A3B8]">Score</span>
        </div>
      </div>
    </div>
  )
}

function HealthPreview() {
  const tilt = useTilt(5)
  const { ref: viewRef, inView } = useInView<HTMLDivElement>({ threshold: 0.25 })

  return (
    <div className="relative w-full min-w-0">
      <div
        ref={(node) => {
          viewRef.current = node
          tilt.ref.current = node
        }}
        onPointerMove={tilt.onPointerMove}
        onPointerLeave={tilt.onPointerLeave}
        data-revealed={inView ? 'true' : 'false'}
        className="tilt glass-panel relative w-full overflow-hidden rounded-xl"
      >
        <div className="scan-line" aria-hidden="true" />

        {/* Header: domain + Mobile/Desktop segmented control */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[.08] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#10B981]" />
            <span className="font-mono text-[12.5px] font-medium text-[#E2E8F0] tabular-nums">sample-preview.example</span>
          </div>
          <div className="inline-flex rounded-md border border-white/[.1] bg-[#060D1A]/75 p-0.5">
            <span className="rounded px-2.5 py-1 font-mono text-[11px] font-semibold bg-[#38BDF8] text-[#060D1A]">Mobile</span>
            <span className="rounded px-2.5 py-1 font-mono text-[11px] font-medium text-[#94A3B8]">Desktop</span>
          </div>
        </div>

        {/* Score ring + category scores with bar-fill */}
        <div className="flex items-center gap-5 px-5 py-5 sm:gap-6">
          <ScoreRing score={94} />
          <div className="min-w-0 flex-1 space-y-2.5">
            {sampleScores.map(([label, value], i) => (
              <div key={label} style={{ '--d': i } as React.CSSProperties}>
                <div className="flex items-baseline justify-between gap-2 text-[12px]">
                  <span className="text-[#CBD5E1]">{label}</span>
                  <span className="font-mono font-semibold text-[#F8FAFC] tabular-nums">{value}</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[.08]">
                  <div
                    className="bar-fill h-full rounded-full"
                    style={{
                      '--v': value / 100,
                      background: value >= 90 ? '#10B981' : '#38BDF8',
                    } as React.CSSProperties}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Fix log */}
        <div className="border-t border-white/[.08] bg-[#060D1A]/45">
          {[
            ['Hero image 2.4 MB → 180 KB', true],
            ['Render-blocking font CSS deferred', true],
            ['Missing meta description', true],
            ['Tap targets under 44px', false],
          ].map(([lbl, done]) => (
            <div key={lbl as string} className="flex items-center justify-between gap-3 border-b border-white/[.05] px-5 py-2.5 last:border-b-0">
              <span className="text-[12.5px] text-[#CBD5E1]">{lbl as string}</span>
              {done ? (
                <span className="rounded border border-emerald-500/30 bg-emerald-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[.08em] text-[#34D399]">
                  Fixed
                </span>
              ) : (
                <span className="rounded border border-[#38BDF8]/35 bg-[#38BDF8]/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[.08em] text-[#38BDF8]">
                  Queued
                </span>
              )}
            </div>
          ))}
        </div>

        {/* Trend strip */}
        <div className="flex items-center justify-between border-t border-[#38BDF8]/20 bg-gradient-to-r from-[#2563EB]/20 via-[#38BDF8]/10 to-transparent px-5 py-3">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[.1em] text-[#BAE6FD]">Illustrative sample</span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[16px] font-bold text-[#38BDF8] tabular-nums">
            <TrendingUp size={14} /> +18 pts
          </span>
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-3 px-1">
        <span className="font-mono text-[11.5px] text-[#94A3B8]">Sample report · mobile &amp; desktop</span>
        <a href="/sample-audit-report.pdf" target="_blank" rel="noreferrer" className="inline-flex min-h-[24px] items-center gap-1 py-1 text-[12.5px] font-semibold text-[#38BDF8] transition hover:text-[#BAE6FD]">
          View sample report <ArrowRight size={12} />
        </a>
      </div>
    </div>
  )
}

export default function Hero() {
  const primary = useMagnetic(4)
  return (
    <section className="relative isolate overflow-hidden border-b border-[#38BDF8]/15 bg-[#060D1A]/75 text-[#F8FAFC]">
      {/* Spatial perspective grid + electric-blue & ice-blue ambient light */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[540px] spatial-perspective opacity-55" aria-hidden="true" />
      <div className="orb -left-24 -top-24 h-[380px] w-[380px] bg-[#38BDF8]/16" style={{ '--orb-duration': '24s' } as React.CSSProperties} aria-hidden="true" />
      <div className="orb -bottom-24 right-0 h-[420px] w-[420px] bg-[#2563EB]/22" style={{ '--orb-duration': '30s' } as React.CSSProperties} aria-hidden="true" />

      <div className="shell relative pb-16 pt-12 sm:pt-16 lg:pb-24 lg:pt-20">
        <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-12">
          <div className="min-w-0 lg:col-span-7">
            <div className="mb-5 inline-flex items-center gap-2 rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-[#BAE6FD]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]" />
              Free First Website Audit · PageSpeed &amp; Lighthouse
            </div>

            <h1 className="font-display text-[42px] font-extrabold leading-[1.02] tracking-[-0.03em] text-[#F8FAFC] sm:text-[56px] lg:text-[64px]">
              <WordRise text="Uncover site issues." />
              <br />
              <WordRise text="Built to perform." startIndex={3} className="text-shimmer" />
            </h1>

            <p className="mt-6 max-w-[52ch] text-[16.5px] leading-[1.65] text-[#CBD5E1] sm:text-[17.5px]">
              Start with a free first website audit from Inspectra Technologies. We measure your mobile and desktop
              performance, SEO, usability, and technical health, then deliver a reviewed diagnostic report with
              prioritised improvements.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <Link
                ref={primary.ref}
                to="/register"
                onPointerMove={primary.onPointerMove}
                onPointerLeave={primary.onPointerLeave}
                className="cta-pulse magnetic group/cta inline-flex items-center gap-2 rounded-lg bg-[#38BDF8] px-6 py-3.5 text-[14.5px] font-bold text-[#060D1A] shadow-sm transition hover:bg-[#7DD3FC]"
              >
                Get Your Free Website Audit
                <ArrowRight size={16} className="cta-arrow" />
              </Link>
              <a
                href="#services"
                className="group/cta inline-flex items-center gap-2 rounded-lg border border-white/[.16] bg-white/[.04] px-6 py-3.5 text-[14.5px] font-semibold text-[#F8FAFC] backdrop-blur-sm transition hover:border-[#38BDF8]/50 hover:bg-white/[.08]"
              >
                Explore services
                <ArrowRight size={16} className="cta-arrow" />
              </a>
            </div>

            <ul className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2.5 text-[13.5px] text-[#CBD5E1]">
              {[
                'Free first audit',
                'Mobile & desktop Lighthouse',
                'No card required',
              ].map((text) => (
                <li key={text} className="inline-flex items-center gap-2">
                  <CheckCircle2 size={15} className="shrink-0 text-[#10B981]" aria-hidden="true" /> {text}
                </li>
              ))}
            </ul>
          </div>

          <div className="min-w-0 lg:col-span-5">
            <Reveal variant="scale" delay={2}>
              <HealthPreview />
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  )
}
