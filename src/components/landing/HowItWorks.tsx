import { Reveal, useInView, usePrefersReducedMotion, useSectionProgress } from './motion'
import { stepHighlights, steps } from './data'

export default function HowItWorks() {
  const { ref, progress } = useSectionProgress<HTMLDivElement>()
  const reduced = usePrefersReducedMotion()

  const litCount = reduced ? steps.length : Math.min(steps.length, Math.ceil(progress * steps.length + 0.15))

  return (
    <section id="how" className="relative scroll-mt-24 overflow-hidden border-y border-[#38BDF8]/15 bg-[#060D1A]/80 text-[#F8FAFC]">
      <div className="pointer-events-none absolute inset-0 spatial-grid-dark opacity-45" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-0 wave-accent" aria-hidden="true" />

      <div className="shell relative py-16 lg:py-24">
        <div className="max-w-2xl">
          <p className="mb-3 inline-flex items-center gap-2 rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[.12em] text-[#38BDF8]">
            Workflow
          </p>
          <h2 className="font-display text-[32px] font-bold leading-[1.06] tracking-[-0.03em] text-[#F8FAFC] sm:text-[42px] lg:text-[46px]">
            Four steps, no jargon.
          </h2>
          <p className="mt-4 max-w-[54ch] text-[16px] leading-[1.65] text-[#CBD5E1]">
            You don't need to understand Core Web Vitals to get value out of Inspectra Technologies. We translate
            measurements into decisions you can hand to any developer.
          </p>
        </div>

        <div ref={ref} style={{ '--step-progress': progress } as React.CSSProperties} className="mt-12 lg:mt-16">
          {/* Desktop horizontal flow */}
          <div className="relative hidden lg:block">
            <div className="step-track left-[22px] right-[calc(25%_-_22px)] top-[22px] h-[2px]">
              <div className="step-track-fill" />
            </div>
            <ol className="relative grid grid-cols-4 gap-6">
              {steps.map((s, i) => (
                <li key={s.n}>
                  <Reveal delay={i}>
                    <div>
                      <span
                        data-lit={i < litCount ? 'true' : 'false'}
                        className="step-dot grid h-11 w-11 place-items-center rounded-lg border font-mono text-[15px] font-bold tabular-nums"
                        style={{
                          borderColor: i < litCount ? '#38BDF8' : 'rgba(224,242,254,0.18)',
                          color: i < litCount ? '#060D1A' : '#94A3B8',
                          background: i < litCount ? '#38BDF8' : '#0C172B',
                        }}
                      >
                        {s.n}
                      </span>
                      <h3 className="mt-4 font-display text-[17px] font-bold text-[#F8FAFC]">{s.title}</h3>
                      <p className="mt-2 max-w-[30ch] text-[14px] leading-relaxed text-[#CBD5E1]">{s.body}</p>
                    </div>
                  </Reveal>
                </li>
              ))}
            </ol>
          </div>

          {/* Mobile/tablet vertical timeline */}
          <div className="relative lg:hidden">
            <div className="step-track-v step-track left-[21px] top-2 bottom-2 w-[2px]">
              <div className="step-track-fill h-full w-full" />
            </div>
            <ol className="relative space-y-8">
              {steps.map((s, i) => (
                <li key={s.n} className="flex gap-4">
                  <span
                    data-lit={i < litCount ? 'true' : 'false'}
                    className="step-dot z-10 grid h-11 w-11 shrink-0 place-items-center rounded-lg border font-mono text-[15px] font-bold tabular-nums"
                    style={{
                      borderColor: i < litCount ? '#38BDF8' : 'rgba(224,242,254,0.18)',
                      background: i < litCount ? '#38BDF8' : '#0C172B',
                      color: i < litCount ? '#060D1A' : '#94A3B8',
                    }}
                  >
                    {s.n}
                  </span>
                  <div className="min-w-0 pt-1">
                    <h3 className="font-display text-[16.5px] font-bold text-[#F8FAFC]">{s.title}</h3>
                    <p className="mt-1.5 text-[14px] leading-relaxed text-[#CBD5E1]">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="mt-12 grid gap-4 lg:mt-16 lg:grid-cols-3">
          {stepHighlights.map((f, i) => (
            <Reveal key={f.title} delay={i}>
              <div className="h-full rounded-xl border border-white/[.09] bg-[#0C172B]/90 p-6 backdrop-blur-sm">
                <p className="font-display text-[15.5px] font-bold leading-snug text-[#F8FAFC]">{f.title}</p>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#CBD5E1]">{f.body}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

export function DrawnTick({ delay = 0 }: { delay?: number }) {
  const { ref, inView } = useInView<HTMLSpanElement>({ threshold: 0.6 })
  return (
    <span ref={ref} data-revealed={inView ? 'true' : 'false'} className="mt-0.5 shrink-0">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="tick">
        <circle cx="8" cy="8" r="7.25" stroke="var(--ok)" strokeOpacity=".4" />
        <path
          d="M4.6 8.3l2.2 2.2 4.6-4.6"
          stroke="var(--ok)"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ '--d': delay } as React.CSSProperties}
        />
      </svg>
    </span>
  )
}
