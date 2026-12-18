// Editing the shared plan from one screen. Each edit is sent against the version on screen; the
// server echoes accepted edits to everyone, the author included. Undo holds only this screen's
// gestures and is emptied when someone else's version arrives (or ours was refused).
import { useMemo, useSyncExternalStore } from 'react'
import type { StrategyDoc } from '../protocol'
import type { LiveStore } from '../live/store'
import { parsePlan, stableJson, type RacePlan } from './plan'

const UNDO_DEPTH = 20

export interface StrategyView {
  plan: RacePlan
  version: number
  editedBy: string | null
  canUndo: boolean
}

type Gesture = { fn: (p: RacePlan) => RacePlan; record: boolean }

export function createStrategyEditor(store: LiveStore, send: (baseVersion: number, plan: RacePlan) => void) {
  let seen: StrategyDoc = store.getState().strategy
  let undoStack: RacePlan[] = []
  /** The plan sent and not yet echoed: further gestures wait for it, or they would conflict with it. */
  let inFlight: string | null = null
  let queued: Gesture[] = []
  const listeners = new Set<() => void>()
  const makeView = (): StrategyView => ({
    plan: parsePlan(seen.plan),
    version: seen.version,
    editedBy: seen.edited_by,
    canUndo: undoStack.length > 0,
  })
  let view = makeView()
  const changed = () => {
    view = makeView()
    listeners.forEach((l) => l())
  }

  const submit = (g: Gesture) => {
    if (inFlight !== null) {
      queued.push(g)
      return
    }
    const next = g.fn(view.plan)
    // Nothing changed (a queued write someone already made): no new version.
    if (stableJson(next) === stableJson(view.plan)) return
    if (g.record) undoStack = [...undoStack, view.plan].slice(-UNDO_DEPTH)
    inFlight = stableJson(next)
    changed()
    send(view.version, next)
  }

  const onStrategy = (doc: StrategyDoc) => {
    seen = doc
    const mine = inFlight !== null && stableJson(parsePlan(doc.plan)) === inFlight
    inFlight = null
    const waiting = queued
    queued = []
    if (!mine) undoStack = []
    changed()
    if (mine && waiting.length) {
      const fns = waiting.map((g) => g.fn)
      submit({ fn: (p) => fns.reduce((acc, f) => f(acc), p), record: waiting.some((g) => g.record) })
    }
  }

  const check = () => {
    const doc = store.getState().strategy
    if (doc !== seen) onStrategy(doc)
  }

  return {
    getState: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener)
      const unsubscribe = store.subscribe(check)
      check()
      return () => {
        unsubscribe()
        listeners.delete(listener)
      }
    },
    edit: (fn: (p: RacePlan) => RacePlan) => submit({ fn, record: true }),
    /** A write for the team rather than a gesture of this screen: undo does not hold it. */
    apply: (fn: (p: RacePlan) => RacePlan) => submit({ fn, record: false }),
    undo() {
      const previous = undoStack[undoStack.length - 1]
      if (!previous) return
      undoStack = undoStack.slice(0, -1)
      submit({ fn: () => previous, record: false })
    },
  }
}

/** `send` must be stable (it is the connection's or the demo's editStrategy). */
export function useStrategy(store: LiveStore, send: (baseVersion: number, plan: RacePlan) => void) {
  const editor = useMemo(() => createStrategyEditor(store, send), [store, send])
  const view = useSyncExternalStore(editor.subscribe, editor.getState)
  return { ...view, edit: editor.edit, undo: editor.undo, apply: editor.apply }
}
