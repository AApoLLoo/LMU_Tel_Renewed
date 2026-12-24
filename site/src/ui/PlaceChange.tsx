/** Places just won (▲) or lost (▼); empty when nothing moved. */
export function PlaceChange({ was, now }: { was: number | null; now: number | null }) {
  if (was === null || now === null || was === now) return null
  const won = was - now
  const n = Math.abs(won)
  return (
    <span className={`pop inline-block whitespace-nowrap not-italic ${won > 0 ? 'text-pos' : 'text-neg'}`}>
      <span aria-hidden>{won > 0 ? '▲' : '▼'}{n > 1 ? n : ''}</span>
      <span className="sr-only">{n} {n > 1 ? 'places' : 'place'} {won > 0 ? 'gagnée' : 'perdue'}{n > 1 ? 's' : ''} </span>
    </span>
  )
}
