import type { Field, FieldVehicle, GarageLive, GarageNear } from '../protocol'

/** LMU's phase for a full-course yellow, and its finish status past the chequered flag. */
const FULL_COURSE_YELLOW = 6
const FINISHED = 1

const racing = (v: FieldVehicle) => !v.in_pits && !v.in_garage

/** My own race, as my server writes it on my garage's card (`garage.rs`): even closed, it is mine to read. */
export function liveOf(field: Field | null): GarageLive | null {
  const me = field?.vehicles.find((v) => v.is_player)
  if (!field || !me) return null
  const near = (step: number): GarageNear | null => {
    if (!racing(me) || me.class_position === null) return null
    const v = field.vehicles.find((o) => racing(o) && o.class === me.class && o.class_position === me.class_position! + step)
    if (!v || v.laps_behind_leader === null || v.laps_behind_leader !== me.laps_behind_leader || v.gap_leader_s === null || me.gap_leader_s === null) return null
    return { driver: v.driver, gap_s: Math.abs(v.gap_leader_s - me.gap_leader_s) }
  }
  const s = field.session
  return {
    track: s.track, kind: s.kind, driver: me.driver, class: me.class, class_position: me.class_position,
    class_cars: field.vehicles.filter((v) => v.class === me.class).length, remaining_s: s.remaining_s,
    in_pits: !racing(me), yellow: s.game_phase === FULL_COURSE_YELLOW || s.sector_flags.some((f) => f > 0),
    best_lap_s: me.best_lap_s, last_lap_s: me.last_lap_s, ahead: near(-1), behind: near(1), finished: me.finish_status === FINISHED,
  }
}
