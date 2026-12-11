/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const protocol = fileURLToPath(new URL('../bridge-rs/crates/protocol/bindings', import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@protocol': protocol } },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Vitest 5's on-disk module cache goes stale after a type-check run; the suite is small.
    fsModuleCache: false,
  },
})
