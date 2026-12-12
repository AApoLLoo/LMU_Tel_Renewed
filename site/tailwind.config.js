/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        fbt: {
          bg: '#04070f',
          surface: 'rgba(9, 14, 26, 0.82)',
          border: 'rgba(148, 163, 184, 0.22)',
          text: '#e2e8f0',
          blue: '#2563eb',
          white: '#f8fafc',
          red: '#dc2626',
          amber: '#f59e0b',
        },
      },
      fontFamily: {
        sans: ['"Chakra Petch"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
    },
  },
  plugins: [],
}
