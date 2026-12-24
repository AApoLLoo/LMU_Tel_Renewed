// Race settings, written in the team's shared plan: every member sees the same. A setting the game
// sends is shown and used instead, and cannot be edited while the game sends it.
import { setDriverColor, setRace, type RacePlan, type RaceSettings as Settings } from '../../strategy/plan'
import type { Driver } from '../../engine/types'
import { Badge } from '../../ui/Badge'
import { Modal } from '../../ui/Modal'

type Edit = (fn: (p: RacePlan) => RacePlan) => void

/** Sent when the field is left, not at each keystroke. `scale` converts the shown unit to the stored one. */
function NumberSetting({ label, value, scale = 1, step, fromGame, onCommit }: { label: string; value: number; scale?: number; step: number; fromGame: boolean; onCommit: (v: number) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span className="flex items-center gap-2 text-slate-200">
        {label}
        {fromGame && <Badge tone="info">jeu</Badge>}
      </span>
      <input
        key={`${value}:${fromGame}`}
        type="number"
        min={0}
        step={step}
        disabled={fromGame}
        defaultValue={fromGame ? +(value / scale).toFixed(2) : value / scale}
        onBlur={(e) => {
          const v = Number(e.target.value)
          if (e.target.value !== '' && Number.isFinite(v) && v >= 0 && v * scale !== value) onCommit(v * scale)
        }}
        className="min-h-10 w-28 rounded-lg border border-slate-600 bg-slate-900 px-2 text-right font-mono text-white disabled:opacity-70"
      />
    </label>
  )
}

const FIELDS: { key: keyof Settings; label: string; scale?: number; step: number }[] = [
  { key: 'duration_h', label: 'Durée de course (h)', step: 0.5 },
  { key: 'tank_l', label: 'Réservoir (L)', step: 1 },
  { key: 'fuel_per_lap', label: 'Carburant par tour (L)', step: 0.01 },
  { key: 've_per_lap', label: 'Énergie par tour (%)', step: 0.1 },
  { key: 'pit_time_s', label: "Durée d'arrêt (s)", step: 1 },
  { key: 'start_tod_s', label: 'Heure de départ en piste (h)', scale: 3600, step: 0.5 },
  { key: 'lap_time_s', label: 'Temps au tour (s)', step: 0.1 },
  { key: 'tyre_deg_s', label: 'Usure : temps perdu par tour (s)', step: 0.01 },
  { key: 'lane_s', label: 'Voie des stands (s)', step: 1 },
  { key: 'save_cost_s', label: 'Coût d’1 % économisé (s/tour)', step: 0.01 },
  { key: 'drive_min_s', label: 'Temps de conduite min (h)', scale: 3600, step: 0.25 },
  { key: 'drive_max_s', label: 'Temps de conduite max (h)', scale: 3600, step: 0.25 },
]

/** `values` are the settings in use: the game's where `fromGame` says so (locked), the plan's otherwise. */
export function RaceSettings({ plan, values, fromGame, drivers, edit, onClose }: {
  plan: RacePlan
  values: Settings
  fromGame: ReadonlySet<keyof Settings>
  drivers: Driver[]
  edit: Edit
  onClose: () => void
}) {
  return (
    <Modal title="Réglages de course" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {FIELDS.map((f) => (
          <NumberSetting key={f.key} label={f.label} value={fromGame.has(f.key) ? values[f.key] : plan.race[f.key]} scale={f.scale} step={f.step} fromGame={fromGame.has(f.key)} onCommit={(v) => edit((p) => setRace(p, { [f.key]: v }))} />
        ))}
        <p className="text-xs text-slate-400">Les valeurs marquées jeu viennent de LMU. Temps de conduite : 0 = pas de limite. Le temps au tour, l'usure, la voie et les consommations servent tant que le bridge ne les a pas mesurés.</p>
        <h3 className="mt-2 text-sm font-medium text-fg-2">Couleur des pilotes</h3>
        {drivers.map((d) => (
          <label key={d.user} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-slate-200">{d.user}</span>
            <input type="color" aria-label={`Couleur de ${d.user}`} value={d.color} onChange={(e) => edit((p) => setDriverColor(p, d.user, e.target.value))} className="h-9 w-14 rounded bg-transparent" />
          </label>
        ))}
      </div>
    </Modal>
  )
}
