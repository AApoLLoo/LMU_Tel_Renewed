// Shown in place of the calls when the bridge goes quiet, so nobody decides on a frozen figure without knowing it.
export function StaleBanner({ driver, lastDataAt, now }: { driver: string | null; lastDataAt: number; now: number }) {
  const at = new Date(lastDataAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return (
    <div role="alert" className="flex items-center gap-2 rounded-[14px] border border-neg/35 bg-neg/10 px-5 py-3">
      <span className="size-2 rounded-full bg-neg" aria-hidden />
      <span>
        Plus de données de {driver ?? 'la voiture'} depuis <b className="font-mono font-medium">{Math.round((now - lastDataAt) / 1000)} s</b>. Les valeurs affichées datent de {at}.
      </span>
    </div>
  )
}
