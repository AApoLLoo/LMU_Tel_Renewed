// The race's picture, 1200 × 675: what Discord shows whole in a message.
import type { Poster, Relay } from '../../engine/poster'

export const SIZE = { w: 1200, h: 675 }
const M = 56
const RIGHT = SIZE.w - M
const INK = { bg: '#0a101d', line: '#22304d', 1: '#f8fafc', 2: '#b9c4d6', 3: '#8492a9', dark: '#04070f' }
const sans = (px: number, weight = 500, style = '') => `${style} ${weight} ${px}px "Chakra Petch", sans-serif`
const mono = (px: number, weight = 400) => `${weight} ${px}px "JetBrains Mono", monospace`
const FONTS = [sans(20), sans(20, 700), sans(20, 700, 'italic'), mono(20), mono(20, 700)]
/** Where the stint lines start, after their name. */
const BAR = { x: 170, h: 46, gap: 3 }

type Ctx = CanvasRenderingContext2D

function text(c: Ctx, s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left') {
  Object.assign(c, { font, fillStyle: color, textAlign: align })
  c.fillText(s, x, y)
}

/** The largest size, from `px` down, at which `s` holds in `width`. */
function fit(c: Ctx, s: string, width: number, px: number, font: (px: number) => string): string {
  c.font = font(px)
  const wide = c.measureText(s).width
  return font(wide > width ? Math.floor((px * width) / wide) : px)
}

/** Black or white, whichever reads better on `hex`. */
function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 0.5 ? INK.dark : INK[1]
}

function stints(c: Ctx, name: string, relays: Relay[], y: number, perLap: number) {
  text(c, name, M, y + BAR.h / 2 + 7, sans(20, 600), INK[2])
  let x = BAR.x
  relays.forEach((r) => {
    const w = r.laps * perLap
    c.fillStyle = r.color
    c.beginPath()
    c.roundRect(x, y, Math.max(2, w - BAR.gap), BAR.h, 4)
    c.fill()
    c.font = mono(18, 700)
    if (c.measureText(String(r.laps)).width + 8 < w - BAR.gap) text(c, String(r.laps), x + (w - BAR.gap) / 2, y + BAR.h / 2 + 7, mono(18, 700), onColor(r.color), 'center')
    x += w
  })
}

const loaded = (src: string) => new Promise<HTMLImageElement | null>((done) => {
  const img = new Image()
  img.onload = () => done(img)
  img.onerror = () => done(null)
  img.src = src
})

export async function drawPoster(canvas: HTMLCanvasElement, p: Poster) {
  const c = canvas.getContext('2d')!
  paint(c, p, null)
  // Drawn again once the page's own letters and the logo are there.
  const [logo] = await Promise.all([loaded('/logo.png'), ...(document.fonts ? FONTS.map((f) => document.fonts.load(f)) : [])])
  paint(c, p, logo)
}

function paint(c: Ctx, p: Poster, logo: HTMLImageElement | null) {
  c.fillStyle = INK.bg
  c.fillRect(0, 0, SIZE.w, SIZE.h)
  // The chequered flag.
  for (let x = 0; x < SIZE.w; x += 12) for (let y = 0; y < 24; y += 12) {
    c.fillStyle = (x + y) % 24 ? INK.dark : INK[1]
    c.fillRect(x, y, 12, 12)
  }

  const dateW = 200
  text(c, p.track, M, 98, fit(c, p.track, RIGHT - M - dateW, 44, (px) => sans(px, 700)), INK[1])
  text(c, p.date, RIGHT, 98, mono(24), INK[2], 'right')

  const placeW = 470
  text(c, p.place, M - 6, 296, fit(c, p.place, placeW, 200, (px) => sans(px, 700, 'italic')), INK[1])
  let x = M
  if (p.class) {
    c.font = sans(24, 700)
    const w = c.measureText(p.class.label).width + 20
    c.fillStyle = p.class.color
    c.beginPath()
    c.roundRect(x, 326, w, 34, 5)
    c.fill()
    text(c, p.class.label, x + 10, 352, sans(24, 700), INK.dark)
    x += w + 14
  }
  text(c, p.where, x, 351, fit(c, p.where, RIGHT - x, 24, (px) => sans(px)), INK[2])

  const stats = [['Tours', p.laps, ''], ['Arrêts', p.stops, ''], ...(p.best ? [['Meilleur tour', p.best.time, p.best.driver]] : [])] as [string, string, string][]
  let at = 590
  for (const [label, value, by] of stats) {
    text(c, label, at, 188, sans(22), INK[3])
    text(c, value, at, 240, mono(44, 700), INK[1])
    if (by) text(c, by, at, 276, fit(c, by, RIGHT - at, 22, (px) => sans(px)), INK[2])
    c.font = mono(44, 700)
    at += Math.max(110, c.measureText(value).width) + 44
  }

  c.fillStyle = INK.line
  c.fillRect(M, 392, RIGHT - M, 1)
  const sum = (r: Relay[]) => r.reduce((n, s) => n + s.laps, 0)
  const perLap = (RIGHT - BAR.x) / Math.max(1, sum(p.done), sum(p.planned ?? []))
  if (p.planned) stints(c, 'Prévu', p.planned, 424, perLap)
  stints(c, p.planned ? 'Fait' : 'Relais', p.done, p.planned ? 486 : 454, perLap)

  // Whose colour is whose, as long as they hold on the line.
  const drivers = new Map([...p.done, ...(p.planned ?? [])].map((r) => [r.driver ?? 'Pilote non précisé', r.color]))
  let left = BAR.x
  for (const [name, color] of drivers) {
    c.font = sans(22)
    const w = c.measureText(name).width
    if (left + w + 26 > RIGHT) break
    c.fillStyle = color
    c.beginPath()
    c.roundRect(left, 562, 16, 16, 4)
    c.fill()
    text(c, name, left + 26, 577, sans(22), INK[2])
    left += w + 60
  }
  text(c, 'tours par relais', BAR.x, 632, sans(18), INK[3])

  if (logo) c.drawImage(logo, RIGHT - 44, 602, 44, 44)
  text(c, 'NMFS', RIGHT - (logo ? 56 : 0), 632, sans(24, 700, 'italic'), INK[2], 'right')
}
