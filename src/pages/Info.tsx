import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Logo, FooterLinks } from '../components/Brand'

interface InfoPageProps {
  eyebrow: string
  title: string
  intro: string
  sections: Array<{ heading: string; body: string }>
}

function InfoPage({ eyebrow, title, intro, sections }: InfoPageProps) {
  return (
    <div data-theme="light" className="min-h-screen bg-page text-ink-600">
      <header className="sticky top-0 z-40 border-b border-white/[.08] bg-[#060D1A]/95 text-[#F8FAFC] backdrop-blur-xl">
        <div className="shell flex h-16 items-center justify-between">
          <Link to="/" aria-label="Inspectra Technologies home"><Logo light /></Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[.14] bg-white/[.04] px-3.5 py-2 text-[13.5px] font-medium text-[#E2E8F0] transition hover:border-[#38BDF8]/45 hover:text-white"
          >
            <ArrowLeft size={15} /> Back to site
          </Link>
        </div>
      </header>

      <main className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 spatial-grid opacity-55" aria-hidden="true" />
        <div className="shell relative max-w-3xl py-14 lg:py-20">
          <span className="inline-flex items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[.1em] text-primary-700">
            {eyebrow}
          </span>
          <h1 className="mt-5 font-display text-[34px] font-bold leading-[1.08] tracking-[-.03em] text-ink-900 sm:text-[44px]">
            {title}
          </h1>
          <p className="mt-4 text-[16.5px] leading-relaxed text-ink-600">{intro}</p>

          <div className="mt-10 divide-y divide-line rounded-xl border border-line bg-surface shadow-card">
            {sections.map((s, i) => (
              <section key={s.heading} className="p-6 sm:p-7">
                <div className="flex items-baseline gap-3">
                  <span className="font-mono text-[12px] font-bold text-primary-700">0{i + 1}</span>
                  <h2 className="font-display text-[19px] font-bold text-ink-900">{s.heading}</h2>
                </div>
                <p className="mt-2.5 text-[15px] leading-relaxed text-ink-600">{s.body}</p>
              </section>
            ))}
          </div>

          <p className="mt-10 text-[14px] leading-relaxed text-ink-500">
            Questions about this page?{' '}
            <a href="mailto:inspectratechnologies@gmail.com" className="font-semibold text-primary-700 underline underline-offset-4 hover:text-primary-600">
              inspectratechnologies@gmail.com
            </a>
          </p>
        </div>
      </main>

      <FooterLinks />
    </div>
  )
}

export function PrivacyPage() {
  return (
    <InfoPage
      eyebrow="Legal"
      title="Privacy policy"
      intro="What Inspectra Technologies collects, why we collect it, and how you can request access or deletion."
      sections={[
        {
          heading: 'Information we collect',
          body: 'We collect the account details you provide during registration (name, email address, optional company and phone), the website URLs you submit for auditing, diagnostic reports generated for those URLs, and transactional email delivery logs.',
        },
        {
          heading: 'How we use your data',
          body: 'Your information is used strictly to authenticate your account, execute requested website audits, store your historical reports, generate PDF exports, and deliver report or account emails you trigger.',
        },
        {
          heading: 'Access & isolation',
          body: 'Customer accounts only have access to their own registered websites, audit requests, and reports. Internal operations staff access is role-gated and recorded in our activity log. We do not sell customer data to third parties.',
        },
        {
          heading: 'Retention & your rights',
          body: 'You may request an export or permanent deletion of your account and associated audit history at any time by writing to inspectratechnologies@gmail.com from your registered email address.',
        },
      ]}
    />
  )
}

export function TermsPage() {
  return (
    <InfoPage
      eyebrow="Legal"
      title="Terms and conditions"
      intro="The terms governing your use of Inspectra Technologies websites, portals, and diagnostic services."
      sections={[
        {
          heading: 'Scope of service',
          body: 'Inspectra Technologies provides website auditing, technical operations, custom software, AI automation, and consulting services. Automated website audit scores are measured via Google PageSpeed Insights (Lighthouse) and reflect a point-in-time measurement rather than a guarantee of search ranking or commercial outcome.',
        },
        {
          heading: 'Authorised submissions',
          body: 'By submitting a website URL for auditing or maintenance, you confirm that you own the website or hold explicit authorisation from the website owner to run diagnostic checks on it.',
        },
        {
          heading: 'What we do not warrant',
          body: 'Automated website audits and HTTP security header checks do not constitute penetration testing, vulnerability scanning, or formal security certification. Inspectra Technologies does not claim or issue security certifications.',
        },
        {
          heading: 'Plans, billing & taxes',
          body: 'The Free tier includes one initial audit for a single website. Paid plans (such as Growth at ₹4,499/month or ₹44,990/year) and custom engineering engagements are confirmed by written agreement or invoice, including any applicable taxes.',
        },
      ]}
    />
  )
}

export function RefundPage() {
  return (
    <InfoPage
      eyebrow="Legal"
      title="Refund policy"
      intro="How cancellations and refund requests are handled at Inspectra Technologies."
      sections={[
        {
          heading: 'Free tier',
          body: 'The Free tier includes one initial audit for one website at no charge. Because no payment is collected, refunds do not apply to Free-tier accounts.',
        },
        {
          heading: 'Paid subscriptions & services',
          body: 'If an automated audit on a paid plan fails to complete due to a platform error on our side and cannot be re-run, we will credit or refund the affected cycle upon review. Custom engineering, AI, and consulting milestones are governed by the terms agreed in your project proposal.',
        },
        {
          heading: 'How to request a cancellation or refund',
          body: 'Email inspectratechnologies@gmail.com with your account email and request reference. We review all billing and refund enquiries promptly and respond by email.',
        },
      ]}
    />
  )
}

export function AboutPage() {
  return (
    <InfoPage
      eyebrow="Company"
      title="About Inspectra Technologies"
      intro="Beyond Logic. Into Possibility. Building intelligent digital products and high-reliability website operations."
      sections={[
        {
          heading: 'Who we are',
          body: 'Inspectra Technologies is an independent technology venture focused on building intelligent digital products, software solutions, AI-powered applications and next-generation technology services for businesses.',
        },
        {
          heading: 'What we build & operate',
          body: 'Our work spans website and web application development, AI solutions and intelligent automation, custom software development, website auditing and optimization, ongoing maintenance and technical support, SaaS product development, and IT consulting.',
        },
        {
          heading: 'Who we serve',
          body: 'We operate remote-first, partnering with startups, small and medium-sized businesses, entrepreneurs, agencies, and growing companies across India and international markets.',
        },
      ]}
    />
  )
}

export function ContactPage() {
  return (
    <InfoPage
      eyebrow="Support"
      title="Contact Inspectra Technologies"
      intro="Questions about a website audit, paid plan, custom software project, or AI solution."
      sections={[
        {
          heading: 'Official email',
          body: 'Reach us directly at inspectratechnologies@gmail.com for product support, Growth or Custom plan enquiries, custom software development, and partnership requests.',
        },
        {
          heading: 'Operating model',
          body: 'Inspectra Technologies operates remote-first, serving clients across India and international time zones. Existing customers can also track audit requests and report delivery directly inside the portal.',
        },
      ]}
    />
  )
}
