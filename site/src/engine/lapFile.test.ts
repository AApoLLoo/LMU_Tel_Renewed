import { demoLapTrace } from '../live/demo'
import type { LapUpload } from '../protocol'
import { fileName, lapCsv, lapMotec } from './lapFile'

const lap: LapUpload = { session_id: 's', lap: 12, driver_name: 'Léa', lap_time: 212.345, invalidated: false, avg_speed_kmh: 230, samples: demoLapTrace(12, 'lea') }
const place = { track: 'Circuit de la Sarthe', vehicle: 'NMFS #59', at_ms: new Date('2026-12-05T21:07:09').getTime() }

test('a_table_with_every_channel', () => {
  const text = lapCsv(lap)
  expect(text.startsWith('\ufeffDistance (m);Temps (s);')).toBe(true)
  const [head, ...lines] = text.slice(1).trimEnd().split('\r\n').map((l) => l.split(';'))
  expect(lines).toHaveLength(lap.samples.length)
  expect(new Set(lines.map((l) => l.length))).toEqual(new Set([head!.length]))
  const column = (name: string) => lines.map((l) => Number(l[head!.indexOf(name)]!.replace(',', '.')))
  expect(column('Pilotage : Vitesse (km/h)')[40]).toBeCloseTo(lap.samples[40]!.speed_kmh, 3)
  expect(column('Pneus : Carcasse avant droit (°C)')[40]).toBeCloseTo(lap.samples[40]!.tyre_carcass_c[1], 3)
  expect(column('Temps (s)').at(-1)).toBeCloseTo(212.345, 3)
  // What the game never gave stays empty.
  expect(lapCsv({ ...lap, samples: lap.samples.map((s) => ({ ...s, ve_fraction: null })) })).not.toMatch(/null|NaN/)
})

/** Reads the file back by its own pointers, as another program does. */
function open(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer)
  const text = (o: number, n: number) => String.fromCharCode(...bytes.slice(o, o + n)).replace(/\0.*$/s, '')
  const channels: { name: string; unit: string; hz: number; data: number[] }[] = []
  let before = 0
  for (let o = v.getUint32(8, true); o; o = v.getUint32(o + 4, true)) {
    expect(v.getUint32(o, true)).toBe(before)
    expect([v.getUint16(o + 18, true), v.getUint16(o + 20, true), v.getInt16(o + 24, true), v.getInt16(o + 26, true), v.getInt16(o + 28, true), v.getInt16(o + 30, true)]).toEqual([7, 4, 0, 1, 1, 0])
    const [from, n] = [v.getUint32(o + 8, true), v.getUint32(o + 12, true)]
    channels.push({ name: text(o + 32, 32), unit: text(o + 72, 12), hz: v.getUint16(o + 22, true), data: Array.from({ length: n }, (_, i) => v.getFloat32(from + 4 * i, true)) })
    before = o
  }
  const event = v.getUint32(36, true)
  const venue = v.getUint16(event + 1152, true)
  return { count: v.getUint32(86, true), date: text(94, 16), time: text(126, 16), driver: text(158, 64), venue: text(venue, 64), vehicle: text(v.getUint16(venue + 1098, true), 64), channels, end: v.getUint32(12, true) }
}

test('a_log_another_program_can_read', () => {
  const file = open(lapMotec(lap, place))
  expect(file).toMatchObject({ count: file.channels.length, date: '05/12/2026', time: '21:07:09', driver: 'Lea', venue: 'Circuit de la Sarthe', vehicle: 'NMFS #59' })
  const of = (name: string) => file.channels.find((c) => c.name === name)!
  // 212.345 s at 50 a second.
  expect(new Set(file.channels.map((c) => c.data.length))).toEqual(new Set([10618]))
  expect([of('Ground Speed').unit, of('Ground Speed').hz, of('Engine RPM').unit, of('Pneus Carcasse FR').unit]).toEqual(['km/h', 50, 'rpm', 'C'])
  expect(of('Distance').data[0]).toBeCloseTo(lap.samples[0]!.distance_m, 1)
  expect(of('Distance').data.at(-1)).toBeCloseTo(lap.samples.at(-1)!.distance_m, -1)
  expect(Math.max(...of('Ground Speed').data)).toBeCloseTo(Math.max(...lap.samples.map((s) => s.speed_kmh)), 0)
  expect(new Set(file.channels.map((c) => c.name)).size).toBe(file.channels.length)
  expect(file.channels.every((c) => /^[ -~]{1,31}$/.test(c.name))).toBe(true)
})

test('a_channel_the_game_never_filled_is_left_out', () => {
  const file = open(lapMotec({ ...lap, samples: lap.samples.map((s) => ({ ...s, ve_fraction: null, clutch_raw: 0 })) }, place))
  expect(file.channels.map((c) => c.name).filter((n) => /Energie|Embrayage/.test(n))).toEqual([])
})

test('a_name_windows_takes', () => expect(fileName('Spa: 24h', 'tour 12', '2:18.4')).toBe('Spa- 24h tour 12 2-18.4'))
