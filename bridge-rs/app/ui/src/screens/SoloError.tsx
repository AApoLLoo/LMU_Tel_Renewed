import { useState } from "react";
import { api, errorText } from "../api";
import Backups from "./Backups";
import Report from "./Report";

/** This PC's own server did not start: the data are still there, nothing is shown without it. */
export default function SoloError({ message, team, onChanged }: { message: string; team: boolean; onChanged: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full flex-col gap-4 px-8 pt-10 pb-8">
      <h2 className="text-2xl leading-8 font-medium">{team ? "La course en équipe n'a pas démarré" : "Le mode Seul n'a pas démarré"}</h2>
      <p role="alert" className="rounded-[9px] border border-neg/30 bg-neg/12 px-3 py-2 text-xs break-words">
        {error ?? message}
      </p>
      <p className="text-fg-2">Tes données n'ont pas été touchées.</p>
      <button className="btn-primary" disabled={busy} onClick={() => run(api.retrySolo)}>
        {busy ? "Démarrage…" : "Réessayer"}
      </button>
      <button className="btn h-10" disabled={busy} onClick={() => run(() => api.setMode(team ? "solo" : "online"))}>
        {team ? "Revenir au mode Seul" : "Passer au serveur en ligne"}
      </button>
      <Report />
      <Backups />
    </div>
  );
}
