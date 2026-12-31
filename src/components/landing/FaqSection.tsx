import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, Mail, Plus } from 'lucide-react'
import { BrandMark } from '../Brand'
import { Reveal } from './motion'
import { faqs } from './data'

function FaqItem({
  question,
  answer,
  open,
  onToggle,
  index,
}: {
  question: string
  answer: string
  open: boolean
  onToggle: () => void
  index: number
}) {
  const baseId = useId()
  const buttonId = `${baseId}-button`
  const panelId = `${baseId}-panel`

  return (
    <div
      className="faq-item border-b border-line last:border-b-0"
      data-open={open ? 'true' : 'false'}
    >
      <h3>
        <button
          id={buttonId}
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex w-full items-start justify-between gap-4 px-5 py-4 text-left text-[15px] font-semibold leading-snug text-ink-900 transition-colors hover:bg-surface2/60"
        >
          <span className="min-w-0">{question}</span>
          <span className="faq-icon mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md border border-line bg-surface2 text-ink-700" aria-hidden="true">
            <Plus size={14} />
          </span>
        </button>
      </h3>
      <div id={panelId} role="region" aria-labelledby={buttonId} className="faq-body">
        <div>
          <p
            className="faq-answer px-5 pb-4 pr-10 text-[14px] leading-relaxed text-ink-600"
            style={{ '--i': index } as React.CSSProperties}
          >
            {answer}
          </p>
        </div>
      </div>
    </div>
  )
}

export default function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0)

  return (
    <section id="faq" className="relative scroll-mt-24 overflow-hidden border-t border-line bg-page">
      <div className="shell relative grid gap-10 py-16 lg:grid-cols-12 lg:gap-14 lg:py-24">
        <div className="min-w-0 lg:col-span-7">
          <p className="mb-3 inline-flex items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[.1em] text-primary-700">
            Questions
          </p>
          <h2 className="font-display text-[32px] font-bold leading-[1.06] tracking-[-0.03em] text-ink-900 sm:text-[42px]">
            Got questions? We've got answers.
          </h2>
          <p className="mt-3 text-[15.5px] leading-relaxed text-ink-600">
            The honest version — including what we do not do.
          </p>

          <Reveal className="mt-7 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
            {faqs.map(([q, a], i) => (
              <FaqItem
                key={q}
                question={q}
                answer={a}
                index={i}
                open={openIndex === i}
                onToggle={() => setOpenIndex(openIndex === i ? null : i)}
              />
            ))}
          </Reveal>

          <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-ink-600">
            Still unsure?
            <a
              href="mailto:inspectratechnologies@gmail.com"
              className="inline-flex min-h-[28px] items-center gap-1.5 py-1 font-semibold text-primary-700 underline underline-offset-4 hover:text-primary-600"
            >
              <Mail size={14} aria-hidden="true" /> Email us
            </a>
            <span>— a real person replies.</span>
          </p>
        </div>

        <div className="relative min-w-0 lg:col-span-5">
          <Reveal delay={1} variant="scale">
            <div className="relative overflow-hidden rounded-xl border border-[#38BDF8]/25 bg-[#060D1A] p-7 text-[#F8FAFC] shadow-lift lg:sticky lg:top-24">
              <div className="pointer-events-none absolute inset-0 spatial-grid-dark opacity-45" aria-hidden="true" />
              <div className="relative">
                <BrandMark className="h-11 w-11" />
                <h3 className="mt-5 font-display text-[25px] font-bold leading-tight tracking-[-0.03em] text-[#F8FAFC]">
                  Claim your free first website audit.
                </h3>
                <p className="mt-3 text-[14.5px] leading-relaxed text-[#CBD5E1]">
                  Create your account, submit your website URL, and receive a reviewed mobile and desktop diagnostic
                  report — or contact us for custom software, SaaS and AI engineering.
                </p>
                <Link
                  to="/register"
                  className="cta-pulse group/cta mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#38BDF8] px-5 py-3.5 text-[14.5px] font-bold text-[#060D1A] transition hover:bg-[#7DD3FC]"
                >
                  Get Your Free Website Audit <ArrowRight size={16} className="cta-arrow" />
                </Link>
                <p className="mt-3.5 flex items-center justify-center gap-1.5 text-[13px] text-[#94A3B8]">
                  <CheckCircle2 size={14} className="text-[#10B981]" aria-hidden="true" /> No card required · Free initial audit · Reviewed before delivery
                </p>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
