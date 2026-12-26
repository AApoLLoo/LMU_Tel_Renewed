import type { SeasonSession } from '../../protocol'

/** How a race ended for us, in a few words. */
export function ended({ result }: SeasonSession): string {
  if (!result) return 'Résultat non gardé'
  if (result.finish_status >= 2) return result.finish_status === 2 ? 'Abandon' : 'Disqualifié'
  return result.class_position === null ? 'Arrivée' : `P${result.class_position} sur ${result.class_cars}`
}
