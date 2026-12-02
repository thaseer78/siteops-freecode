import { ArrowUpRight, Cpu, FileText, Globe2, ShieldCheck } from 'lucide-react'
import { Reveal } from './motion'

export default function SocialProof() {
  return (
    <section id="sample-report" className="relative scroll-mt-24 overflow-hidden bg-page">
      <div className="pointer-events-none absolute inset-0 spatial-grid opacity-45" aria-hidden="true" />
      <div className="shell relative py-16 lg:py-24">
        <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-14">
          <Reveal className="min-w-0 lg:col-span-7">
            <p className="mb-3 inline-flex items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[.1em] text-primary-700">
              Deliverable
            </p>
            <h2 className="font-display text-[32px] font-bold leading-[1.06] tracking-[-0.03em] text-ink-900 sm:text-[42px]">
              See the report before you sign up.
            </h2>
            <p className="mt-4 max-w-[56ch] text-[16px] leading-[1.65] text-ink-600">
              Every Inspectra Technologies audit report follows a clear, repeatable structure: overall score,
              four Lighthouse category scores, a prioritised issue list, and plain-language engineering steps.
              Our sample PDF uses clearly labelled illustrative data so you can evaluate the format upfront.
            </p>

            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-line bg-surface p-5 shadow-card">
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-primary-200 bg-primary-50 text-primary-700">
                  <Cpu size={17} />
                </span>
                <h3 className="mt-3.5 font-display text-[16px] font-bold text-ink-900">AI &amp; custom engineering</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-600">
                  Beyond diagnostics, we build web apps, AI-powered automation, custom software and SaaS products.
                </p>
              </div>
              <div className="rounded-xl border border-line bg-surface p-5 shadow-card">
                <span className="grid h-9 w-9 place-items-center rounded-lg border border-primary-200 bg-primary-50 text-primary-700">
                  <Globe2 size={17} />
                </span>
                <h3 className="mt-3.5 font-display text-[16px] font-bold text-ink-900">India &amp; global delivery</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-600">
                  Remote-first technical operations for startups, SMBs, entrepreneurs and digital agencies.
                </p>
              </div>
            </div>

            <p className="mt-5 flex items-center gap-2 text-[13.5px] leading-relaxed text-ink-500">
              <ShieldCheck size={15} className="shrink-0 text-primary-700" aria-hidden="true" />
              We only publish verified measurements and never invent testimonials or client results.
            </p>
          </Reveal>

          <Reveal delay={1} variant="scale" className="min-w-0 lg:col-span-5">
            <div className="rounded-xl border border-line bg-surface p-6 shadow-card">
              <div className="flex items-center justify-between gap-3 border-b border-line pb-4">
                <div className="inline-flex items-center gap-2">
                  <FileText size={16} className="text-primary-700" aria-hidden="true" />
                  <span className="font-display text-[15px] font-bold text-ink-900">Inspectra audit report · sample</span>
                </div>
                <span className="rounded-md border border-line bg-surface2 px-2.5 py-1 font-mono text-[11.5px] font-semibold text-ink-600 tabular-nums">
                  PDF
                </span>
              </div>

              <div className="mt-3 divide-y divide-line">
                {[
                  ['Overall score card', 'Mobile and desktop, side by side'],
                  ['Four category scores', 'Performance, accessibility, SEO, best practices'],
                  ['Prioritised findings', 'Severity, affected metric, plain-language fix'],
                ].map(([t, d], i) => (
                  <div key={t} className="flex gap-3.5 py-3.5">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md border border-primary-200 bg-primary-50 font-mono text-[12px] font-bold text-primary-700 tabular-nums">
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold text-ink-900">{t}</p>
                      <p className="mt-0.5 text-[13px] leading-snug text-ink-500">{d}</p>
                    </div>
                  </div>
                ))}
              </div>

              <a
                href="/sample-audit-report.pdf"
                target="_blank"
                rel="noreferrer"
                className="btn-primary group/cta mt-5 w-full py-3 text-[14.5px]"
                aria-describedby="sample-report-note"
              >
                View sample report <ArrowUpRight size={16} className="cta-arrow" />
              </a>
              <p id="sample-report-note" className="mt-2.5 text-center font-mono text-[11.5px] leading-relaxed text-ink-500">
                SAMPLE REPORT — ILLUSTRATIVE DATA ONLY
              </p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  )
}
