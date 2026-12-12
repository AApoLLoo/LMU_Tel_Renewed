import { trackLimits } from './trackLimits'

test('track_limits_levels', () => {
  expect(trackLimits(2, 2, 8)).toEqual({ points: 1, threshold: 4, level: 'none' })
  expect(trackLimits(4, 2, 8)!.level).toBe('warn')
  expect(trackLimits(6, 2, 8)!.level).toBe('urgent')
  expect(trackLimits(6, 0, 8)).toBeNull()
  expect(trackLimits(6, 2, 0)).toBeNull()
  expect(trackLimits(null, 2, 8)).toBeNull()
})
