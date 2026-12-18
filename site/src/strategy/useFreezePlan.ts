// Keeps, in the shared plan, what was expected of each stint when it started: the Relais tab judges stints against it.
// Any open page of the team writes it; when two write at once the server keeps one and the other has nothing left to do.
import { useEffect } from 'react'
import { strategyInputs } from '../engine/inputs'
import { frozenNow } from '../engine/stintReview'
import { calculateStrategy } from '../engine/strategyEngine'
import type { LiveStore } from '../live/store'
import { useSampled } from '../live/useLive'
import { freezeStint, type FrozenStint, type RacePlan } from './plan'
import { useStrategy } from './useStrategy'

export function useFreezePlan(store: LiveStore, send: (baseVersion: number, plan: RacePlan) => void, members: string[]) {
  const state = useSampled(store, 1000)
  const { plan, version, apply } = useStrategy(store, send)
  const input = strategyInputs(state, plan, { members })
  const session = state.session?.session_id ?? null
  const f = input && frozenNow({ plan, session, data: calculateStrategy(input), input, runs: state.stints, lapKnown: state.averages.lap_time !== null })
  // The version is in the key: a write lost to someone else's edit is tried again on the plan that won.
  const write = f && session ? JSON.stringify({ session, version, index: f.index, stint: f.stint }) : null
  useEffect(() => {
    if (!write) return
    const w = JSON.parse(write) as { session: string; index: number; stint: FrozenStint }
    // Checked again on the plan it lands on: a write queued behind another one may find the stint frozen.
    apply((p) => (p.frozen.session === w.session && p.frozen.stints[w.index] ? p : freezeStint(p, w.session, w.index, w.stint)))
  }, [write, apply])
}
