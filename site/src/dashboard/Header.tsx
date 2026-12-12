import type { ReactNode } from 'react'
import { clock } from '../format'
import { useLive } from '../live/useLive'
import type { SessionKind } from '../protocol'
import { ConnectionIndicator } from './ConnectionIndicator'
import { useDashboard } from './context'

const KIND: Record<SessionKind, string> = { race: 'Course', qualify: 'Qualifications', practice: 'Essais', warmup: 'Warm-up', test: 'Test' }

export function Header({ actions }: { actions?: ReactNode }) {
  const { store, team } = useDashboard()
  const session = useLive(store, (s) => s.field?.session ?? null)
  const sessionSummary = useLive(store, (s) => s.session)
  const activeDriver = useLive(store, (s) => s.activeDriver)
  const remaining = session?.remaining_s ?? null
  const track = session?.track ?? sessionSummary?.track
  const kind = session?.kind ?? sessionSummary?.kind
  return (
    <header className="fbt-panel sticky top-0 z-40 border-b border-white/10">
      <div className="fbt-band" />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 lg:px-6">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-bold uppercase italic tracking-tight text-white lg:text-xl">{team.id}</h1>
          <div className="text-xs font-bold uppercase tracking-widest text-slate-300">
            {track ? `${track} · ${kind ? KIND[kind] : ''}` : 'Aucune session en cours'}
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs font-bold uppercase tracking-widest text-slate-400">Temps restant</div>
          <div className={`font-mono text-2xl font-bold leading-none ${remaining !== null && remaining < 3600 ? 'text-red-400' : 'text-white'}`}>{clock(remaining)}</div>
        </div>
        <div>
          <div className="text-xs font-bold uppercase tracking-widest text-slate-400">Pilote actif</div>
          <div className="font-bold text-white">{activeDriver ?? 'en attente du bridge'}</div>
        </div>
        <ConnectionIndicator />
        <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>
      </div>
    </header>
  )
}
