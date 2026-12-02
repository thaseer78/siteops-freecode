import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Info, Star } from 'lucide-react'
import { Reveal, useInView, useSpotlight } from './motion'
import { plans, type Plan } from './data'
import { DrawnTick } from './HowItWorks'

function BillingToggle({
  period,
  onChange,
}: {
  period: 'monthly' | 'annual'
  onChange: (p: 'monthly' | 'annual') => void
}) {
  return (
    <div
      role="group"
      aria-label="Billing period"
      className="mt-7 inline-flex items-center gap-1 rounded-lg border border-line bg-surface p-1 shadow-sm"
    >
      {(['monthly', 'annual'] as const).map((p) => {
        const active = period === p
        return (
          <button
            key={p}
            type="button"
            onClick={() => onChange(p)}
            aria-pressed={active}
            className={`rounded-md px-4 py-2 text-[13.5px] font-semibold transition-colors ${
              active ? 'bg-[#060D1A] text-[#F8FAFC]' : 'text-ink-600 hover:text-ink-900'
            }`}
          >
            {p === 'monthly' ? 'Monthly' : 'Annual'}
            {p === 'annual' && (
              <span className={`ml-1.5 font-mono text-[11px] font-semibold ${active ? 'text-[#38BDF8]' : 'text-primary-700'}`}>
                2 months free
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

function PriceLine({ plan, period, featured }: { plan: Plan; period: 'monthly' | 'annual'; featured: boolean }) {
  if (plan.monthly === null) {
    return (
      <p className={`mt-5 font-display text-[34px] font-bold leading-none tabular-nums tracking-[-0.03em] ${featured ? 'text-[#F8FAFC]' : 'text-ink-900'}`}>
        {plan.priceLabel}
      </p>
    )
  }
  if (period === 'annual') {
    return (
      <p className="mt-5 flex flex-wrap items-baseline gap-x-1.5">
        <span className={`font-mono text-[34px] font-bold leading-none tabular-nums tracking-[-0.03em] ${featured ? 'text-[#38BDF8]' : 'text-ink-900'}`}>
          {plan.annualPriceLabel || `₹${(plan.monthly * 10).toLocaleString('en-IN')}`}
        </span>
        <span className={`text-[13.5px] font-medium ${featured ? 'text-[#CBD5E1]' : 'text-ink-500'}`}>/yr</span>
        <span className={`font-mono text-[11.5px] ${featured ? 'text-[#7DD3FC]' : 'text-primary-700'}`}>(10 mo · 2 mo free)</span>
      </p>
    )
  }
  return (
    <p className="mt-5 flex flex-wrap items-baseline gap-x-1.5">
      <span className={`font-mono text-[34px] font-bold leading-none tabular-nums tracking-[-0.03em] ${featured ? 'text-[#38BDF8]' : 'text-ink-900'}`}>
        {plan.priceLabel}
      </span>
      <span className={`text-[13.5px] font-medium ${featured ? 'text-[#CBD5E1]' : 'text-ink-500'}`}>{plan.unit}</span>
    </p>
  )
}

function PlanCard({ plan, period, index }: { plan: Plan; period: 'monthly' | 'annual'; index: number }) {
  const spot = useSpotlight<HTMLDivElement>()
  const { ref, inView } = useInView<HTMLDivElement>({ threshold: 0.2 })

  const featured = !!plan.featured
  return (
    <div ref={ref} data-revealed={inView ? 'true' : 'false'} className="flex h-full">
      <div
        ref={spot.ref}
        onPointerMove={spot.onPointerMove}
        className={`spot-card relative flex h-full w-full flex-col rounded-xl p-6 lg:p-7 ${
          featured
            ? 'conic-border bg-[#060D1A] text-[#F8FAFC] shadow-lift lg:-mt-3'
            : 'border border-line bg-surface text-ink-900 shadow-card'
        }`}
      >
        {featured && (
          <span className="badge-shimmer absolute -top-3 left-1/2 -translate-x-1/2 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8] px-3.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[.08em] text-[#060D1A]">
            Most popular
          </span>
        )}

        <div className="flex items-center justify-between gap-2">
          <h3 className={`font-display text-[19px] font-bold tracking-[-.01em] ${featured ? 'text-[#F8FAFC]' : 'text-ink-900'}`}>
            {plan.name}
          </h3>
          {featured && <Star size={16} className="fill-[#38BDF8] text-[#38BDF8]" aria-hidden="true" />}
        </div>
        <p className={`mt-1.5 min-h-[42px] text-[14px] leading-relaxed ${featured ? 'text-[#CBD5E1]' : 'text-ink-600'}`}>
          {plan.blurb}
        </p>

        <PriceLine plan={plan} period={period} featured={featured} />

        <ul className={`mt-6 flex-1 divide-y ${featured ? 'divide-white/[.08] border-t border-white/[.08]' : 'divide-line border-t border-line'}`}>
          {plan.features.map((f, i) => (
            <li key={f} className={`flex gap-2.5 py-2.5 text-[13.5px] leading-relaxed ${featured ? 'text-[#E2E8F0]' : 'text-ink-700'}`}>
              <DrawnTick delay={index * 2 + i} />
              <span>{f}</span>
            </li>
          ))}
        </ul>

        {plan.note && (
          <p className={`mt-5 flex gap-2 rounded-lg border border-dashed px-3 py-2.5 text-[13px] leading-relaxed ${
            featured ? 'border-[#38BDF8]/30 bg-white/[.03] text-[#CBD5E1]' : 'border-line bg-surface2 text-ink-600'
          }`}>
            <Info size={14} className={`mt-0.5 shrink-0 ${featured ? 'text-[#38BDF8]' : 'text-primary-700'}`} aria-hidden="true" />
            <span>{plan.note}</span>
          </p>
        )}

        {plan.ctaHref.startsWith('/') ? (
          <Link
            to={plan.ctaHref}
            className={`group/cta mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-[14.5px] font-semibold transition ${
              featured
                ? 'bg-[#38BDF8] text-[#060D1A] hover:bg-[#7DD3FC]'
                : 'border border-line bg-surface2 text-ink-900 hover:border-ink-400 hover:bg-surface3'
            }`}
          >
            {plan.cta} <ArrowRight size={16} className="cta-arrow" />
          </Link>
        ) : (
          <a
            href={plan.ctaHref}
            className={`group/cta mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-[14.5px] font-semibold transition ${
              featured
                ? 'bg-[#38BDF8] text-[#060D1A] hover:bg-[#7DD3FC]'
                : 'border border-line bg-surface2 text-ink-900 hover:border-ink-400 hover:bg-surface3'
            }`}
          >
            {plan.cta} <ArrowRight size={16} className="cta-arrow" />
          </a>
        )}
      </div>
    </div>
  )
}

export default function Pricing() {
  const [period, setPeriod] = useState<'monthly' | 'annual'>('monthly')

  return (
    <section id="pricing" className="relative scroll-mt-24 overflow-hidden border-t border-line bg-surface2">
      <div className="shell relative py-16 lg:py-24">
        <div className="mx-auto max-w-2xl text-center">
          <p className="mb-3 inline-flex items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[.1em] text-primary-700">
            Pricing
          </p>
          <h2 className="font-display text-[32px] font-bold leading-[1.06] tracking-[-0.03em] text-ink-900 sm:text-[42px]">
            Simple, transparent pricing.
          </h2>
          <p className="mt-3 text-[16px] leading-[1.6] text-ink-600">
            Start on Free, upgrade when the reports start paying for themselves.
          </p>
          <BillingToggle period={period} onChange={setPeriod} />
        </div>

        <div className="mt-12 grid items-stretch gap-5 lg:mt-14 lg:grid-cols-3">
          {plans.map((plan, i) => (
            <Reveal key={plan.name} delay={i} className="h-full">
              <PlanCard plan={plan} period={period} index={i} />
            </Reveal>
          ))}
        </div>

        <p className="mt-8 text-center text-[13.5px] leading-relaxed text-ink-500">
          All prices in INR, exclusive of GST. Every account keeps unlimited report history. Retainers are
          quoted after the first audit, so scope follows real findings rather than a guess.
        </p>
      </div>
    </section>
  )
}
