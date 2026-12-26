import { Button } from './Button'

/** What did not come, and the way to ask for it again. */
export function Failed({ why, onRetry }: { why: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-4">
      <p className="text-fg-2">{why}</p>
      <Button onClick={onRetry}>Réessayer</Button>
    </div>
  )
}
