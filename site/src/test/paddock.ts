// What the app answers of the Paddock, for the tests of its pages.
import type { Garage, GarageLive, MyGarage, PaddockInfo, PaddockState, Seal } from '../protocol'

export const live = (l: Partial<GarageLive> = {}): GarageLive => ({
  track: 'Le Mans', kind: 'race', driver: 'Max', class: 'LMGT3', class_position: 5, class_cars: 14, remaining_s: 22320,
  in_pits: false, yellow: false, best_lap_s: null, last_lap_s: null, ahead: null, behind: null, finished: false, ...l,
})
export const garage = (g: Partial<Garage> = {}): Garage => ({ id: 'v', name: 'Vortex', here: true, no_direct: false, relayed: false, seen_ms: Date.now(), level: 'open', live: null, setup: false, setups: 0, visit: { token: 'visite', team_id: 'equipe', engineer: false }, seal: null, engineer: null, pcs: [{ id: 'pc-v', name: 'Vortex' }], ...g })
export const seal = (s: Partial<Seal> = {}): Seal => ({ session_id: 'course', track: 'Le Mans', at_ms: 0, lap: 3, opened: false, over: false, plan: null, stops: [], laps: 3, class_position: null, ...s })
export const mine = (m: Partial<MyGarage> = {}): MyGarage => ({ team_id: 'seul', name: 'Antoine', level: 'open', show_setup: false, offered: [], engineer: null, ...m })
export const info = (p: Partial<PaddockInfo> = {}): PaddockInfo => ({ name: 'Les potes', code: 'PADDOCK-abc', seen_by: 2, mine: mine(), garages: [], people: [], removed: false, ...p })
export const state = (paddock: PaddockInfo | null, s: Partial<PaddockState> = {}): PaddockState => ({ me: 'Antoine', paddock, problem: null, ...s })
