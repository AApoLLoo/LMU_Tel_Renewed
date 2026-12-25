import { loadPrefs } from './prefs'

beforeEach(() => localStorage.clear())

test('old_tab_ids_migrate', () => {
  const cases: [string, string][] = [['strategy', 'wall'], ['live', 'standings'], ['telemetry', 'analysis'], ['race', 'control'], ['map', 'wall']]
  for (const [old, now] of cases) {
    localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: old }))
    expect(loadPrefs().tab).toBe(now)
  }
})

test('unknown_tab_falls_back_to_wall', () => {
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'nope' }))
  expect(loadPrefs().tab).toBe('wall')
  localStorage.setItem('nmfs.prefs', JSON.stringify({ tab: 'stints' }))
  expect(loadPrefs().tab).toBe('stints')
})
