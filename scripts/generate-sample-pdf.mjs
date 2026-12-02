import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildReportPdf } from '../server/pdf.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const outFile = path.resolve(__dirname, '..', 'public', 'sample-audit-report.pdf')

const sampleReport = {
  id: 'sample-report',
  url: 'https://sample-preview.example',
  overall: 92,
  mobile_scores: JSON.stringify({
    performance: 89,
    accessibility: 92,
    best_practices: 93,
    seo: 96,
  }),
  desktop_scores: JSON.stringify({
    performance: 95,
    accessibility: 92,
    best_practices: 93,
    seo: 97,
  }),
  core_metrics: JSON.stringify({
    first_contentful_paint: { label: 'First Contentful Paint (FCP)', mobile: { display: '1.4 s' }, desktop: { display: '0.7 s' } },
    largest_contentful_paint: { label: 'Largest Contentful Paint (LCP)', mobile: { display: '2.2 s' }, desktop: { display: '1.1 s' } },
    total_blocking_time: { label: 'Total Blocking Time (TBT)', mobile: { display: '140 ms' }, desktop: { display: '40 ms' } },
    cumulative_layout_shift: { label: 'Cumulative Layout Shift (CLS)', mobile: { display: '0.02' }, desktop: { display: '0.01' } },
    speed_index: { label: 'Speed Index', mobile: { display: '2.1 s' }, desktop: { display: '1.0 s' } },
  }),
  recommendations: JSON.stringify([
    {
      title: 'Serve hero media in next-gen WebP/AVIF format',
      priority: 'High',
      strategy: 'Mobile + Desktop',
      estimated_impact: '~1.2 s LCP savings',
      action_steps: [
        'Convert oversized PNG/JPEG hero images to WebP or AVIF and provide responsive srcset sizes.',
      ],
    },
    {
      title: 'Defer non-critical third-party scripts',
      priority: 'Medium',
      strategy: 'Mobile',
      estimated_impact: '~95 ms TBT reduction',
      action_steps: [
        'Load analytics and chat widgets after hydration or with defer/async attributes.',
      ],
    },
    {
      title: 'Ensure interactive tap targets meet 44x44 px minimum',
      priority: 'Low',
      strategy: 'Mobile',
      estimated_impact: 'Accessibility + SEO UX',
      action_steps: [
        'Increase padding on compact footer links and mobile icon buttons.',
      ],
    },
  ]),
  findings: JSON.stringify([
    {
      title: 'Properly size images',
      severity: 'medium',
      category: 'performance',
      strategy: 'mobile',
      display_value: 'Potential savings of 410 KiB',
      description: 'Serve images that are appropriately sized to save cellular data and improve load time.',
    },
    {
      title: 'Eliminate render-blocking resources',
      severity: 'medium',
      category: 'performance',
      strategy: 'mobile',
      display_value: 'Potential savings of 280 ms',
      description: 'Resources are blocking the first paint of your page. Consider delivering critical CSS inline.',
    },
    {
      title: 'Links do not have a descriptive name',
      severity: 'low',
      category: 'seo',
      strategy: 'mobile',
      display_value: '1 element found',
      description: 'Descriptive link text helps search engines understand your content.',
    },
  ]),
}

const sampleWebsite = {
  display_name: 'SAMPLE REPORT — ILLUSTRATIVE DATA (sample-preview.example)',
  name: 'Sample Preview',
  url: 'https://sample-preview.example',
}

const sampleUser = {
  email: 'inspectratechnologies@gmail.com',
  full_name: 'Sample Reader',
}

const buf = await buildReportPdf(sampleReport, {}, sampleWebsite, sampleUser)
fs.writeFileSync(outFile, buf)
console.log(`Generated ${outFile} (${buf.length} bytes)`)
