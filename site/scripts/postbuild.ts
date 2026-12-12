// Runs after `vite build`: puts the server's address into dist/_headers (Cloudflare Pages).
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadEnv } from 'vite'

const DEFAULT_SERVER = 'http://127.0.0.1:8080'

/** The server's origin for REST and its WebSocket twin, as the site derives it (http→ws, https→wss). */
export function socketOrigins(serverUrl: string): string {
  const origin = new URL(serverUrl).origin
  return `${origin} ${origin.replace(/^http/, 'ws')}`
}

export function fillHeaders(template: string, serverUrl: string): string {
  return template.replace('__SERVER_ORIGINS__', socketOrigins(serverUrl))
}

if (import.meta.filename === resolve(process.argv[1] ?? '')) {
  const server = loadEnv('production', process.cwd(), 'VITE_').VITE_SERVER_URL
  if (!server) console.warn(`postbuild: VITE_SERVER_URL absent, le site visera ${DEFAULT_SERVER}`)
  const file = 'dist/_headers'
  writeFileSync(file, fillHeaders(readFileSync(file, 'utf8'), server ?? DEFAULT_SERVER))
}
