/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    // Vitest 5's on-disk module cache goes stale after `tsc -b` and every suite then fails with
    // "Cannot read properties of undefined (reading 'config')". The suite is small; skip the cache.
    fsModuleCache: false,
  },
})
