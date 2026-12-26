/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const protocol = fileURLToPath(new URL('../bridge-rs/crates/protocol/bindings', import.meta.url))

// `--mode app`: the site inside the desktop app, served by the app's own server.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // Nothing inside the CSS: the page's security rules refuse fonts that are not files.
  build: { assetsInlineLimit: 0, ...(mode === 'app' && { outDir: 'dist-app' }) },
  ...(mode === 'app' && { define: { 'import.meta.env.VITE_SERVER_URL': '"same-origin"' } }),
  resolve: { alias: { '@protocol': protocol } },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    // Vitest 5's on-disk module cache went stale after a type-check run; the suite is small.
    fsModuleCache: false,
  },
}))
