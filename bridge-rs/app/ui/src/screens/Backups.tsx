import { useEffect, useState } from "react";
import { api, errorText } from "../api";
import type { Backup } from "../bindings/Backup";

const size = (bytes: number) => (bytes < 1e9 ? `${Math.max(1, Math.round(bytes / 1e6))} Mo` : `${(bytes / 1e9).toFixed(1).replace(".", ",")} Go`);

/** The copies made before each new version, to go back to. */
export default function Backups() {
  const [all, setAll] = useState<Backup[]>([]);
  const [asking, setAsking] = useState<{ name: string; to: "restore" | "remove" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.backups().then(setAll, (e) => setError(errorText(e)));
  }, []);

  async function go() {
    if (!asking) return;
    setBusy(true);
    setError(null);
    try {
      if (asking.to === "remove") setAll(await api.removeBackup(asking.name));
      else await api.restoreBackup(asking.name);
      setAsking(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h3 className="mb-2 ml-1 text-xs text-fg-3">Sauvegardes</h3>
      <div className="divide-y divide-line rounded-[14px] border border-line bg-ink-card">
        {all.length === 0 && <p className="px-4 py-3 text-xs text-fg-3">Tes données seront copiées ici avant chaque nouvelle version. Les trois dernières copies sont gardées.</p>}
        {all.map((b) => (
          <div key={b.name} className="px-4 py-3">
            <p>
              {b.name} <span className="text-xs text-fg-3">{size(b.bytes)}</span>
            </p>
            {asking?.name === b.name ? (
              <>
                <p className="mt-2 text-xs text-fg-2">
                  {asking.to === "remove" ? "Cette copie sera perdue." : "Tes données d'aujourd'hui sont d'abord mises de côté ici, puis l'appli redémarre."}
                </p>
                <div className="mt-2 flex gap-2">
                  <button className="btn h-8 px-3" disabled={busy} onClick={go}>
                    {asking.to === "remove" ? "Effacer" : "Revenir"}
                  </button>
                  <button className="btn h-8 px-3" disabled={busy} onClick={() => setAsking(null)}>
                    Annuler
                  </button>
                </div>
              </>
            ) : (
              <div className="mt-2 flex gap-2">
                <button className="btn h-8 px-3" aria-label={`Revenir à la sauvegarde ${b.name}`} onClick={() => setAsking({ name: b.name, to: "restore" })}>
                  Revenir à celle-ci
                </button>
                <button className="btn h-8 px-3" aria-label={`Effacer la sauvegarde ${b.name}`} onClick={() => setAsking({ name: b.name, to: "remove" })}>
                  Effacer
                </button>
              </div>
            )}
          </div>
        ))}
        {error && (
          <p role="alert" className="px-4 py-3 text-xs text-neg">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
