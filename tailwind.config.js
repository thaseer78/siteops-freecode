/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: 'rgb(var(--ink-950) / <alpha-value>)',
          900: 'rgb(var(--ink-900) / <alpha-value>)',
          800: 'rgb(var(--ink-800) / <alpha-value>)',
          700: 'rgb(var(--ink-700) / <alpha-value>)',
          600: 'rgb(var(--ink-600) / <alpha-value>)',
          500: 'rgb(var(--ink-500) / <alpha-value>)',
          400: 'rgb(var(--ink-400) / <alpha-value>)',
        },
        /* Electric Blue & Ice Blue primary action system */
        primary: {
          50: '#EFF6FF',
          100: '#DBEAFE',
          200: '#BFDBFE',
          300: '#93C5FD',
          400: '#38BDF8',
          500: '#3B82F6',
          600: '#2563EB',
          700: '#1D4ED8',
          800: '#1E40AF',
          900: '#1E3A8A',
        },
        /* Ice Blue accent scale */
        champagne: {
          50: '#F0F9FF',
          100: '#E0F2FE',
          200: '#BAE6FD',
          300: '#7DD3FC',
          400: '#38BDF8',
          500: '#0EA5E9',
        },
        crimson: {
          50: '#FEF2F2',
          100: '#FEE2E2',
          200: '#FECACA',
          500: '#DC2626',
          600: '#B91C1C',
          700: '#991B1B',
        },
        /* Surfaces + hairlines, theme-driven via CSS variables. */
        surface: 'var(--surface)',
        surface2: 'var(--surface-2)',
        surface3: 'var(--surface-3)',
        line: 'var(--line)',
        page: 'var(--page)',
        /* ── Landing design tokens ────────────────────────────────────────── */
        paper: 'var(--paper)',
        card: 'var(--card)',
        'ld-ink': 'var(--ld-ink)',
        'ld-mute': 'var(--ld-mute)',
        signal: 'var(--signal)',
        ok: 'var(--ok)',
        bad: 'var(--bad)',
        /* Deep Navy & Ice White tokens */
        obsidian: '#060D1A',
        plum: { 900: '#060D1A', 800: '#0C172B', 700: '#13223D', 600: '#1B2E4F' },
        alabaster: '#F4F8FD',
        hairline: '#D5E0F0',
        brand: '#2563EB',
      },
      fontFamily: {
        landing: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        sans: ['"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Syne"', '"Plus Jakarta Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        card: '0 2px 12px rgba(6, 13, 26, 0.05)',
        lift: '0 4px 16px rgba(6, 13, 26, 0.10), 0 24px 48px -24px rgba(6, 13, 26, 0.35)',
        glow: '0 14px 36px -16px rgba(37, 99, 235, 0.45)',
      },
      borderRadius: { '4xl': '1.5rem' },
      keyframes: {
        rise: { '0%': { opacity: '0', transform: 'translateY(10px)' }, '100%': { opacity: '1', transform: 'translateY(0)' } },
        pulseSoft: { '0%,100%': { opacity: '1' }, '50%': { opacity: '.45' } },
      },
      animation: { rise: 'rise .5s cubic-bezier(.2,.7,.3,1) both', pulseSoft: 'pulseSoft 1.6s ease-in-out infinite' },
    },
  },
  plugins: [],
}
