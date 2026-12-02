import { ScrollProgress } from '../components/landing/motion'
import LandingNav from '../components/landing/LandingNav'
import Hero from '../components/landing/Hero'
import StatsStrip from '../components/landing/StatsStrip'
import Advantage from '../components/landing/Advantage'
import HowItWorks from '../components/landing/HowItWorks'
import SocialProof from '../components/landing/SocialProof'
import Pricing from '../components/landing/Pricing'
import FaqSection from '../components/landing/FaqSection'
import { FooterLinks } from '../components/Brand'

/**
 * Landing page.
 *
 * Section order: nav → hero → stats → advantage/features → how it works →
 * sample report → pricing → FAQ + CTA → footer.
 * All motion is CSS + IntersectionObserver (see components/landing/motion.tsx)
 * and collapses to a static page under `prefers-reduced-motion`.
 */
export default function Landing() {
  return (
    <div className="landing-page min-h-screen overflow-x-hidden bg-page text-ink-900">
      <ScrollProgress />
      <a
        href="#main"
        className="sr-only rounded-md bg-[#38BDF8] px-4 py-2 text-[14px] font-semibold text-[#060D1A] focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-[70]"
      >
        Skip to content
      </a>
      <LandingNav />
      <main id="main">
        <Hero />
        <StatsStrip />
        <Advantage />
        <HowItWorks />
        <SocialProof />
        <Pricing />
        <FaqSection />
      </main>
      <FooterLinks />
    </div>
  )
}
