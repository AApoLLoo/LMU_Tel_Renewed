import { SITE_PROTOCOL_VERSION, type SiteEvent, type SiteRequest } from './protocol'

test('site_event_types_compile', () => {
  const hello: SiteRequest = { t: 'hello', protocol_version: SITE_PROTOCOL_VERSION, token: 'x', team_id: 'nmfs', light: false }
  const events: SiteEvent[] = [
    { t: 'welcome', role: 'leader' },
    { t: 'active_driver', name: null },
    { t: 'strategy', version: 3, plan: {}, edited_by: 'lea' },
    { t: 'stints', stints: [] },
  ]
  expect(hello.protocol_version).toBe(1)
  expect(events.map((e) => e.t)).toEqual(['welcome', 'active_driver', 'strategy', 'stints'])
})
