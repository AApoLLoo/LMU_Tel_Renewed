/** @type {import('tailwindcss').Config} */
// The team's look (Chakra Petch, slate panels, tricolour). The short names (ink, fg, line, pos…) used by
// the pit wall point at the same palette, so new screens and old ones read as one site.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        fbt: {
          DEFAULT: '#2563eb',
          bg: '#04070f',
          surface: 'rgba(9, 14, 26, 0.82)',
          border: 'rgba(148, 163, 184, 0.22)',
          text: '#e2e8f0',
          blue: '#2563eb',
          white: '#f8fafc',
          red: '#dc2626',
          amber: '#f59e0b',
        },
        ink: { deep: '#02040a', bg: '#04070f', card: '#0d1322', raised: '#1e293b' },
        line: 'rgba(148, 163, 184, 0.22)',
        fg: { 1: '#f8fafc', 2: '#cbd5e1', 3: '#94a3b8' },
        flag: '#fbbf24',
        pos: '#34d399',
        neg: '#f87171',
        best: '#c084fc',
        rain: '#38bdf8',
      },
      fontFamily: {
        sans: ['"Chakra Petch"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      opacity: { 45: '0.45', 55: '0.55' },
    },
  },
  plugins: [],
}
