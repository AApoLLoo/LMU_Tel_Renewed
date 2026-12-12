import { trackLimits } from './trackLimits'

test('track_limits_levels', () => {
  expect(trackLimits(2, 2, 8)).toEqual({ points: 1, threshold: 4, level: 'none' })
  expect(trackLimits(4, 2, 8)!.level).toBe('warn')
  expect(trackLimits(6, 2, 8)!.level).toBe('urgent')
  expect(trackLimits(6, 0, 8)).toBeNull()
  expect(trackLimits(6, 2, 0)).toBeNull()
  expect(trackLimits(null, 2, 8)).toBeNull()
  expect(trackLimits(8, 2, 8)!.level).toBe('penalty')
  // One point is a penalty: no alert before the first point.
  expect(trackLimits(0, 8, 8)!.level).toBe('none')
})
