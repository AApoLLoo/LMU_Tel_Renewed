// @vitest-environment node
import { readFileSync } from 'node:fs'
import { fillHeaders, socketOrigins } from './postbuild'

const template = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')

test('csp_lists_server_origin', () => {
  const headers = fillHeaders(template, 'https://api.exemple.fr')
  expect(headers).toContain("connect-src 'self' https://api.exemple.fr wss://api.exemple.fr;")
  expect(headers).toContain("frame-ancestors 'none'")
  expect(headers).toContain('X-Content-Type-Options: nosniff')
  expect(headers).toContain('Referrer-Policy: no-referrer')
  expect(headers).not.toContain('__')
})

test('socket origin follows the scheme and drops any path', () => {
  expect(socketOrigins('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080 ws://127.0.0.1:8080')
  expect(socketOrigins('https://api.exemple.fr/v1')).toBe('https://api.exemple.fr wss://api.exemple.fr')
})
