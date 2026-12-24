import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: "ui",
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { outDir: "../dist", emptyOutDir: true },
  // Same as the site: Vitest 5's on-disk module cache goes stale and drops the mocks.
  test: { environment: "jsdom", root: "ui", setupFiles: ["./src/test-utils.ts"], fsModuleCache: false },
});
