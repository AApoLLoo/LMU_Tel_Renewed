import { useState, type FormEvent } from "react";
import { api, errorText } from "../api";
import type { BootState } from "../bindings/BootState";

type Props = { boot: BootState; onSaved: () => void; onChangeTeam: () => void; onBack: () => void };

export default function Settings({ boot, onSaved, onChangeTeam, onBack }: Props) {
  const [recordLaps, setRecordLaps] = useState(boot.config.record_laps);
  const [debug, setDebug] = useState(boot.config.debug);
  const [serverUrl, setServerUrl] = useState(boot.config.server_url);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await api.setOptions(recordLaps, debug, serverUrl);
      onSaved();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 p-6">
      <h2 className="font-medium text-2xl">Réglages</h2>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" checked={recordLaps} onChange={(e) => setRecordLaps(e.target.checked)} />
        Enregistrer les tours pour l'analyse
      </label>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" checked={debug} onChange={(e) => setDebug(e.target.checked)} />
        Mode debug (journal détaillé)
      </label>
      <button type="button" className="btn self-start" onClick={onChangeTeam}>
        Changer d'équipe
      </button>
      <details className="text-sm">
        <summary className="cursor-pointer text-zinc-400">Avancé</summary>
        <label className="field mt-3">
          <span>Adresse du serveur</span>
          <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} spellCheck={false} />
        </label>
      </details>
      {error && (
        <p role="alert" className="rounded border border-red-500/50 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary flex-1">
          Enregistrer
        </button>
        <button type="button" className="btn" onClick={onBack}>
          Annuler
        </button>
      </div>
      <p className="text-xs text-zinc-500">Version {boot.version}</p>
    </form>
  );
}
