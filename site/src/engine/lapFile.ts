// A recorded lap as a file for another program: a table (CSV), or the log MoTeC i2 opens (.ld).
import type { LapUpload } from '../protocol'
import { CHANNELS, resample, WHEELS, type Channel } from './channels'
import { readAt, timeline } from './traces'

const wheelsOf = (c: Channel) => (c.wheels ? WHEELS.map((_, w) => w) : [0])

/** One line per recorded point. Written as Excel reads it in French: semicolons and decimal commas. */
export function lapCsv(lap: LapUpload): string {
  const time = timeline(lap.samples, lap.lap_time)
  const columns = CHANNELS.flatMap((c) => wheelsOf(c).map((w) => ({
    title: `${c.family} : ${c.label}${c.wheels ? ` ${WHEELS[w]!.toLowerCase()}` : ''}${c.unit ? ` (${c.unit})` : ''}`,
    of: (i: number) => c.read(lap.samples[i]!, w),
  })))
  const number = (v: number | null) => (v === null || !Number.isFinite(v) ? '' : String(Number(v.toFixed(4))).replace('.', ','))
  const lines = lap.samples.map((s, i) => [s.distance_m, time[i]!, s.x, s.z, ...columns.map((c) => c.of(i))].map(number).join(';'))
  // Excel needs the mark at the start to read the accents.
  return ['\ufeffDistance (m);Temps (s);Position x (m);Position z (m);' + columns.map((c) => c.title).join(';'), ...lines, ''].join('\r\n')
}

const HZ = 50
/** The names and units i2 knows; the others keep theirs, without accents. */
const KNOWN: Record<string, string> = { speed_kmh: 'Ground Speed', throttle: 'Throttle Pos', brake: 'Brake Pos', steering: 'Steering Pos', gear: 'Gear', rpm: 'Engine RPM', fuel_l: 'Fuel Level' }
const UNITS: Record<string, string> = { 'tr/min': 'rpm', '°C': 'C', L: 'l' }
const CORNERS = ['FL', 'FR', 'RL', 'RR']
const ascii = (s: string) => s.normalize('NFD').replace(/[^ -~]/g, '')

// Sizes of the blocks of the format, in the order they are written here.
const HEAD = 1762
const EVENT = 1154
const VENUE = 1100
const VEHICLE = 260
const CHANNEL = 124

export interface LapPlace { track: string; vehicle: string; at_ms: number }

/** The format was never published: this follows the reader of the ldparser project. */
export function lapMotec(lap: LapUpload, place: LapPlace): Uint8Array<ArrayBuffer> {
  const time = timeline(lap.samples, lap.lap_time)
  const total = time[time.length - 1] ?? 0
  const at = readAt(time, lap.samples.map((s) => s.distance_m), Array.from({ length: Math.floor(total * HZ) + 1 }, (_, i) => i / HZ))
  const channels = [{ name: 'Distance', unit: 'm', data: at }, ...CHANNELS.flatMap((c) => wheelsOf(c).flatMap((w) => {
    const data = resample(lap.samples, at, c, w)
    const name = KNOWN[c.id] ?? `${c.family} ${c.label}${c.wheels ? ` ${CORNERS[w]!}` : ''}`
    return data ? [{ name, unit: UNITS[c.unit] ?? c.unit, data }] : []
  }))]

  const event = HEAD
  const venue = event + EVENT
  const vehicle = venue + VENUE
  const meta = vehicle + VEHICLE
  const data = meta + channels.length * CHANNEL
  const bytes = new Uint8Array(data + channels.length * at.length * 4)
  const view = new DataView(bytes.buffer)
  const u16 = (o: number, ...v: number[]) => v.forEach((x, i) => view.setUint16(o + 2 * i, x, true))
  const u32 = (o: number, ...v: number[]) => v.forEach((x, i) => view.setUint32(o + 4 * i, x, true))
  // Always ended by a zero.
  const text = (o: number, max: number, s: string) => [...ascii(s).slice(0, max - 1)].forEach((ch, i) => { bytes[o + i] = ch.charCodeAt(0) })
  const day = new Date(place.at_ms)
  const two = (n: number) => String(n).padStart(2, '0')

  u32(0, 0x40)
  u32(8, meta, data)
  u32(36, event)
  u16(64, 1, 0x4240, 0xf)
  u32(70, 0x1f44)
  text(74, 8, 'ADL')
  u16(82, 420, 0xadb0)
  u32(86, channels.length)
  text(94, 16, `${two(day.getDate())}/${two(day.getMonth() + 1)}/${day.getFullYear()}`)
  text(126, 16, `${two(day.getHours())}:${two(day.getMinutes())}:${two(day.getSeconds())}`)
  text(158, 64, lap.driver_name)
  text(222, 64, place.vehicle)
  text(350, 64, place.track)
  u32(1502, 0xc81a4)
  text(1572, 64, `Lap ${lap.lap}`)
  text(event, 64, 'Le Mans Ultimate')
  text(event + 64, 64, `Lap ${lap.lap}`)
  u16(event + EVENT - 2, venue)
  text(venue, 64, place.track)
  u16(venue + VENUE - 2, vehicle)
  text(vehicle, 64, place.vehicle)
  channels.forEach((c, i) => {
    const own = meta + i * CHANNEL
    const values = data + i * at.length * 4
    u32(own, i ? own - CHANNEL : 0, i < channels.length - 1 ? own + CHANNEL : 0, values, at.length)
    // A counter, then: floating point, of 4 bytes, so many a second; kept as it is (shift, multiplier, scale, decimals).
    u16(own + 16, 0x2ee1 + i, 7, 4, HZ, 0, 1, 1, 0)
    text(own + 32, 32, c.name)
    text(own + 64, 8, c.name)
    text(own + 72, 12, c.unit)
    c.data.forEach((v, k) => view.setFloat32(values + 4 * k, v, true))
  })
  return bytes
}

/** A name Windows takes. */
export const fileName = (...parts: string[]) => parts.join(' ').replace(/[<>:"/\\|?*]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100)
