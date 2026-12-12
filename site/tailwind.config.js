/** @type {import('tailwindcss').Config} */
// Tokens: docs/superpowers/specs/2026-12-12-refonte-ui-design.md §5 (same names in the bridge's theme.css).
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { deep: '#07080d', bg: '#0b0d14', card: '#11141c', raised: '#1a1e28' },
        line: 'rgba(238,240,245,0.08)',
        fg: { 1: '#eef0f5', 2: '#a3a9b8', 3: '#7a8296' },
        fbt: '#3b7bf6',
        flag: '#f2c94c',
        pos: '#4cc38a',
        neg: '#e5484d',
        best: '#b48cf2',
        rain: '#8fb0ff',
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'Consolas', 'monospace'],
      },
      opacity: { 45: '0.45', 55: '0.55' },
    },
  },
  plugins: [],
}
