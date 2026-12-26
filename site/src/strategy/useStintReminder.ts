// Tells the next driver, on their own PC, that their stint is coming.
import { useEffect, useRef } from 'react'
import { strategyInputs } from '../engine/inputs'
import { hhmm, intoLapSeconds } from '../engine/stintTimes'
import { calculateStrategy, type Stint } from '../engine/strategyEngine'
import type { LiveStore } from '../live/store'
import { useSampled } from '../live/useLive'
import type { RacePlan } from './plan'
import { useStrategy } from './useStrategy'

/** Minutes before the stint. */
const REMIND_MIN = [30, 10]
/** Pushed back this much further than the last reminder, it is told again. */
const AGAIN_MIN = 5

/** The first stint to come that I take over from someone else. */
export const myTurn = (stints: Stint[], me: string): Stint | undefined =>
  stints.find((s, i) => !s.isDone && !s.isCurrent && s.driverId === me && stints[i - 1]?.driverId !== me)

/** `told`: the last reminder given, in minutes. Which one is due, and what to remember. */
export function reminder(leftMin: number, told: number | null): { due: number | null; told: number | null } {
  if (told !== null && leftMin > told + AGAIN_MIN) told = null
  const due = REMIND_MIN.filter((m) => leftMin <= m).at(-1) ?? null
  return due !== null && (told === null || due < told) ? { due, told: due } : { due: null, told }
}

export function useStintReminder({ store, send, members, me, notify }: {
  store: LiveStore
  send: (baseVersion: number, plan: RacePlan) => void
  members: string[]
  me: string
  notify: (title: string, text: string) => void
}) {
  const state = useSampled(store, 1000)
  const { plan } = useStrategy(store, send)
  const told = useRef<number | null>(null)
  useEffect(() => {
    const input = strategyInputs(state, plan, { members })
    if (!input || input.sessionMode !== 'RACE') return
    const data = calculateStrategy(input)
    const mine = myTurn(data.stints, me)
    if (!mine || data.activeLapTime <= 0) return
    const leftS = (mine.startLap - input.currentLap) * data.activeLapTime - intoLapSeconds(state.car?.lap_distance_m, state.field?.session.track_length_m, data.activeLapTime)
    const now = reminder(leftS / 60, told.current)
    told.current = now.told
    if (now.due !== null) notify('Ton relais approche', `Tu prends le volant vers ${hhmm(Date.now() + leftS * 1000)}, dans ${Math.max(1, Math.round(leftS / 60))} min (relais ${mine.stopNum}).`)
  }, [state, plan, members, me, notify])
}
