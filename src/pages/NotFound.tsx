import { Link } from 'react-router-dom'
import { Logo } from '../components/Brand'

export default function NotFound() {
  return (
    <div data-theme="light" className="relative grid min-h-screen place-items-center bg-page px-5">
      <div className="pointer-events-none absolute inset-0 spatial-grid opacity-55" aria-hidden="true" />
      <div className="relative rounded-xl border border-line bg-surface p-8 text-center shadow-card sm:p-10">
        <div className="mb-6 flex justify-center"><Logo /></div>
        <p className="font-mono text-[64px] font-bold leading-none tracking-tight text-ink-900">404</p>
        <h1 className="mt-3 font-display text-[20px] font-bold text-ink-900">This page doesn’t exist</h1>
        <p className="mt-2 max-w-sm text-[13.5px] leading-relaxed text-ink-500">
          The link may be outdated, or the page may have moved. Your websites and reports are safe.
        </p>
        <div className="mt-6 flex justify-center gap-2.5">
          <Link to="/" className="btn-ghost">Back to site</Link>
          <Link to="/dashboard" className="btn-primary">Open dashboard</Link>
        </div>
      </div>
    </div>
  )
}
