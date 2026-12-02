import { useInView } from './motion'
import { capabilities } from './data'

function CapabilityCell({ item, index }: { item: (typeof capabilities)[number]; index: number }) {
  const { ref, inView } = useInView<HTMLDivElement>({ threshold: 0.3 })

  return (
    <div
      ref={ref}
      data-revealed={inView ? 'true' : 'false'}
      style={{ '--d': index } as React.CSSProperties}
      className={[
        'reveal flex min-h-[92px] flex-col justify-center border-line px-5 py-6 sm:px-6',
        index % 2 === 0 ? 'border-r' : '',
        index < 2 ? 'border-b lg:border-b-0' : '',
        'lg:border-b-0',
        index < 3 ? 'lg:border-r' : 'lg:border-r-0',
      ].join(' ')}
    >
      <p className="font-mono text-[18px] font-bold leading-tight tracking-[-0.02em] text-primary-700 sm:text-[20px]">
        {item.highlight}
      </p>
      <p className="mt-2 text-[13.5px] leading-snug text-ink-600">{item.label}</p>
    </div>
  )
}

export default function StatsStrip() {
  return (
    <section aria-labelledby="stats-heading" className="relative border-b border-line bg-surface">
      <h2 id="stats-heading" className="sr-only">
        Inspectra Technologies capabilities
      </h2>
      <div className="shell">
        <div className="grid grid-cols-2 border-b border-line lg:grid-cols-4">
          {capabilities.map((item, i) => (
            <CapabilityCell key={item.highlight} item={item} index={i} />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <p className="inline-flex items-center gap-2.5 text-[13.5px] text-ink-600">
            <span className="relative h-2 w-2 rounded-full bg-[#0F766E]">
              <span className="live-dot absolute inset-0 rounded-full bg-[#0F766E]" aria-hidden="true" />
            </span>
            Scores are measured live with Google PageSpeed Insights
          </p>
          <p className="font-mono text-[12px] text-ink-500">
            Inspectra Technologies · Beyond Logic. Into Possibility.
          </p>
        </div>
      </div>
    </section>
  )
}
