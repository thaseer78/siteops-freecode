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
    body: 'Your free first audit runs mobile and desktop Lighthouse diagnostics via Google PageSpeed Insights so every score is verifiable.',
    span: 'wide',
  },
  {
    icon: Lock,
    title: 'Technical & header checks',
    body: 'HTTPS, security header, and best-practice checks reported accurately — without claiming certifications we do not hold.',
  },
  {
    icon: Zap,
    title: 'Performance optimisation',
    body: 'We turn audit bottlenecks into ranked engineering fixes for page speed, image weight, and render-blocking assets.',
  },
  {
    icon: Server,
    title: 'Web apps, AI & custom software',
    body: 'Need deeper work beyond your audit? We build full-stack web apps, AI-powered automation, SaaS platforms, and custom software.',
    span: 'wide',
  },
  {
    icon: Search,
    title: 'SEO & mobile usability',
    body: 'Surface missing metadata, crawlability gaps, accessibility issues, and mobile layout friction flagged in your audit.',
  },
  {
    icon: Wrench,
    title: 'Repairs & ongoing maintenance',
    body: 'Hand the audit findings to your team, or work with our engineers to implement fixes and monitor future releases.',
  },
  {
    icon: FileText,
    title: 'Reviewed PDF report history',
    body: 'Every approved audit is archived in your portal as a branded PDF so you can compare progress across iterations.',
  },
]

export const steps = [
  { n: 1, title: 'Create your account', body: 'Register in under a minute with no card required to claim your free initial website audit.' },
  { n: 2, title: 'Submit your website', body: 'Add your website URL in the customer portal and submit an audit request — no DNS or code access needed.' },
  { n: 3, title: 'Review & approval', body: 'Our team reviews your request, runs mobile and desktop diagnostics, and approves the report for your portal.' },
  { n: 4, title: 'Fix & improve', body: 'Use the prioritised PDF findings with your developers, or partner with us for engineering and AI automation.' },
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
  { highlight: 'Performance', label: 'Mobile & desktop Core Web Vitals and load speed diagnostics' },
  { highlight: 'Technical Issues', label: 'Best-practice checks, render blockers & HTTP security headers' },
  { highlight: 'SEO & Usability', label: 'Metadata, crawlability, accessibility & mobile usability checks' },
  { highlight: 'Action Plan', label: 'Prioritised improvement opportunities in plain language' },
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
