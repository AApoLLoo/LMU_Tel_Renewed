/** @type {import('tailwindcss').Config} */
// The team's look (Chakra Petch, night blue, tricolour): docs/superpowers/specs/2026-12-24-appli-course-design.md.
// The bridge's theme.css holds the same names and values.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        fbt: {
          DEFAULT: '#2563eb',
          bg: '#04070f',
          surface: '#0a101d',
          border: 'rgba(148, 163, 184, 0.22)',
          text: '#e2e8f0',
          blue: '#2563eb',
          white: '#f8fafc',
          red: '#dc2626',
          amber: '#f59e0b',
        },
        ink: { deep: '#02040a', bg: '#04070f', card: '#0a101d', raised: '#141d30', hover: '#1c2841' },
        line: 'rgba(148, 163, 184, 0.16)',
        fg: { 1: '#f8fafc', 2: '#b9c4d6', 3: '#8492a9' },
        us: '#4f86ff',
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
