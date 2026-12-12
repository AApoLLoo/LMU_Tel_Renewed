import { gapTrend } from './gapTrend'

const closing = [{ lap: 181, gap: 5.4 }, { lap: 182, gap: 5.1 }, { lap: 183, gap: 4.8 }, { lap: 184, gap: 4.5 }, { lap: 185, gap: 4.2 }]

test('closing_gap_gives_contact_laps', () => {
  const t = gapTrend(closing)!
  expect(t.perLap).toBeCloseTo(-0.3)
  expect(t.contactLaps).toBe(14)
})

test('no_trend_under_three_samples', () => {
  expect(gapTrend(closing.slice(0, 2))).toBeNull()
})

test('uses_the_last_five_samples_only', () => {
  const t = gapTrend([{ lap: 170, gap: 30 }, ...closing])!
  expect(t.perLap).toBeCloseTo(-0.3)
})

test('no_contact_when_gap_grows_or_is_stable', () => {
  expect(gapTrend([{ lap: 1, gap: 4 }, { lap: 2, gap: 4.5 }, { lap: 3, gap: 5 }])!.contactLaps).toBeNull()
  expect(gapTrend([{ lap: 1, gap: 4 }, { lap: 2, gap: 4.02 }, { lap: 3, gap: 4 }])!.contactLaps).toBeNull()
})
