import {
  FileText,
  Layers,
  Lock,
  Mail,
  ScanLine,
  Search,
  Server,
  ShieldCheck,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'

export interface FeatureCard {
  icon: LucideIcon
  title: string
  body: string
  /** Bento emphasis: `wide` cards span two columns on desktop. */
  span?: 'wide'
}

/* Seven cards that fill a 3×3 desktop bento exactly: wide + 1, 1 + wide, 1 + 1 + 1. */
export const featureCards: FeatureCard[] = [
  {
    icon: ScanLine,
    title: 'Website audit & diagnostics',
    body: 'Mobile and desktop Lighthouse runs, with every score traceable to Google PageSpeed Insights.',
    span: 'wide',
  },
  {
    icon: Lock,
    title: 'Security checks',
    body: 'Header, transport and trust-signal checks — reported honestly, without claiming a certification we do not hold.',
  },
  {
    icon: Zap,
    title: 'Performance boost',
    body: 'Fixes ranked by impact, so the first hour of engineering time recovers the most speed.',
  },
  {
    icon: Server,
    title: 'Web apps, AI & custom software',
    body: 'Full-stack web applications, AI-powered automation, SaaS products and ongoing technical operations.',
    span: 'wide',
  },
  {
    icon: Search,
    title: 'SEO diagnostics',
    body: 'Missing meta descriptions, crawl blockers and indexability problems that quietly cost you enquiries.',
  },
  {
    icon: Wrench,
    title: 'Repairs & optimisation',
    body: 'Our engineers fix what the audit finds: image weight, render-blocking assets, layout shift and broken metadata.',
  },
  {
    icon: FileText,
    title: 'Report history',
    body: 'Every audit is archived, so you can compare scores over time and prove the impact of each round of fixes.',
  },
]

export const steps = [
  { n: 1, title: 'Sign up', body: 'Create your Inspectra Technologies account in under a minute. No card and no code access needed.' },
  { n: 2, title: 'Add your website', body: 'Drop in the URL your business runs on. No DNS changes required.' },
  { n: 3, title: 'Get your report', body: 'Mobile and desktop scores, measured metrics and prioritised fixes.' },
  { n: 4, title: 'Fix & scale', body: 'Work through the list, re-audit, or partner with us for ongoing engineering and AI automation.' },
]

export const stepHighlights = [
  {
    icon: Layers,
    title: 'One account, connected operations',
    body: 'Your customer portal and our operations console share the same accounts, websites and reports.',
  },
  {
    icon: Mail,
    title: 'Reports you can forward',
    body: 'Every audit produces a branded PDF you can send to a stakeholder, client or developer.',
  },
  {
    icon: ShieldCheck,
    title: 'Isolated customer workspaces',
    body: 'Each account only ever sees its own websites and reports. Staff access is database-controlled and logged.',
  },
]

export interface CapabilityItem {
  highlight: string
  label: string
}

export const capabilities: CapabilityItem[] = [
  { highlight: 'Mobile + Desktop', label: 'Dual-strategy Google PageSpeed & Lighthouse diagnostics' },
  { highlight: 'Full Stack + AI', label: 'Web apps, AI automation, custom software & SaaS' },
  { highlight: 'Impact Ranked', label: 'Prioritised fixes in plain language for your team' },
  { highlight: 'Remote-First', label: 'Serving startups, SMBs & agencies in India and globally' },
]

export const faqs = [
  [
    'What does Inspectra Technologies do?',
    'Inspectra Technologies is an independent technology venture building intelligent digital products, AI-powered applications, custom software, SaaS platforms, and website auditing & operations services for businesses in India and internationally.',
  ],
  [
    'Where do the website audit scores come from?',
    'Google PageSpeed Insights, which runs Lighthouse. Every number in an Inspectra Technologies audit report is a real measurement from that API for your URL and device strategy. We never estimate or invent scores.',
  ],
  [
    'Do you do penetration testing?',
    'No. We do not claim security certification or vulnerability scanning. Our automated audits cover performance, SEO, accessibility, Lighthouse best practices and HTTP security headers, and say so explicitly.',
  ],
  [
    'How is the report delivered?',
    'It appears in your Inspectra Technologies portal as soon as the run completes. You can download the branded PDF immediately or request email delivery with live delivery status tracking.',
  ],
  [
    'Can I use this for client websites?',
    'Yes. Agencies, startups and freelancers manage multiple websites in one portal and can share branded PDF reports with their clients.',
  ],
  [
    'Do you also build custom software, SaaS or AI solutions?',
    'Yes. Beyond website auditing and maintenance, we partner with businesses on web application development, AI automation, custom software and IT consulting. Write to inspectratechnologies@gmail.com to discuss your project.',
  ],
] as const

export interface Plan {
  name: string
  blurb: string
  /** Monthly price in INR. `null` means "Free" or "Custom". */
  monthly: number | null
  priceLabel: string
  annualPriceLabel?: string
  unit?: string
  cta: string
  ctaHref: string
  features: string[]
  featured?: boolean
  note?: string
}

export const plans: Plan[] = [
  {
    name: 'Free',
    blurb: 'For one site, to evaluate our diagnostic reports.',
    monthly: null,
    priceLabel: 'Free',
    cta: 'Get started',
    ctaHref: '/register',
    features: [
      '1 website',
      'First audit included',
      'Mobile and desktop audits',
      'PDF report download',
      'Portal access',
    ],
    note: 'Includes one initial audit for your first website. Additional audits require an eligible paid plan.',
  },
  {
    name: 'Growth',
    blurb: 'For a growing business or agency managing multiple sites.',
    monthly: 4499,
    priceLabel: '₹4,499',
    annualPriceLabel: '₹44,990',
    unit: '/mo',
    cta: 'Choose plan',
    ctaHref: 'mailto:inspectratechnologies@gmail.com?subject=Inspectra%20Technologies%20Growth%20Plan',
    features: [
      'Up to 5 websites',
      '4 audits per site each month',
      'Score trend tracking',
      'Email report delivery',
      'Priority fix guidance',
      'Direct technical support',
    ],
    featured: true,
    note: 'Annual billing is ₹44,990/yr (10 months billed, 2 months free). Applicable taxes, if any, are confirmed on invoice.',
  },
  {
    name: 'Custom',
    blurb: 'For teams needing end-to-end engineering, AI or managed ops.',
    monthly: null,
    priceLabel: 'Custom',
    cta: 'Talk to us',
    ctaHref: 'mailto:inspectratechnologies@gmail.com?subject=Inspectra%20Technologies%20Custom%20Operations',
    features: [
      'Everything in Growth',
      'We implement the fixes',
      'Custom web, SaaS & AI solutions',
      'Ongoing maintenance & monitoring',
      'Monthly operations review',
      'Agency white-label reporting',
    ],
  },
]

/** Illustrative only — labelled as sample data wherever it is displayed. */
export const sampleScores: Array<[string, number, string]> = [
  ['Performance', 94, '#10B981'],
  ['Accessibility', 88, '#10B981'],
  ['SEO', 97, '#10B981'],
  ['Best Practices', 92, '#10B981'],
]

export const footerColumns = [
  {
    heading: 'Product',
    links: [
      { label: 'Services', href: '/#services' },
      { label: 'How it works', href: '/#how' },
      { label: 'Pricing', href: '/#pricing' },
      { label: 'FAQ', href: '/#faq' },
    ],
  },
  {
    heading: 'Company',
    links: [
      { label: 'About', href: '/about' },
      { label: 'Contact', href: '/contact' },
      { label: 'Customer sign in', href: '/login' },
      { label: 'Create account', href: '/register' },
    ],
  },
  {
    heading: 'Legal',
    links: [
      { label: 'Privacy', href: '/privacy' },
      { label: 'Terms', href: '/terms' },
      { label: 'Refund policy', href: '/refund' },
    ],
  },
]
