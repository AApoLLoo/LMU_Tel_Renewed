import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../api";
import type { BootState } from "../bindings/BootState";
import type { Mode } from "../bindings/Mode";

type Props = {
  boot: BootState;
  update: { version: string } | null;
  onChanged: () => void;
  onModeChanged: () => void;
  onInstall: () => void;
  onChangeTeam: () => void;
  onBack: () => void;
};

const MODES: { mode: Mode; label: string; help: string }[] = [
  { mode: "solo", label: "Seul", help: "Tout reste sur ce PC" },
  { mode: "online", label: "Serveur en ligne", help: "Partagé avec l'équipe" },
];

function Switch({ label, help, on, onToggle }: { label: string; help: string; on: boolean; onToggle: () => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={onToggle} className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 px-4 text-left">
      <span className="flex-1">
        <span className="block">{label}</span>
        <span className="block text-xs text-fg-3">{help}</span>
      </span>
      <span className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors duration-150 ${on ? "border-fbt bg-fbt" : "border-line bg-ink-raised"}`}>
        <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-[left] duration-150 ${on ? "left-[18px] bg-white" : "left-0.5 bg-fg-3"}`} />
      </span>
    </button>
  );
}

export default function Settings({ boot, update, onChanged, onModeChanged, onInstall, onChangeTeam, onBack }: Props) {
  const [recordLaps, setRecordLaps] = useState(boot.config.record_laps);
  const [debug, setDebug] = useState(boot.config.debug);
  const [serverUrl, setServerUrl] = useState(boot.config.server_url);
  const [siteUrl, setSiteUrl] = useState(boot.config.site_url);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Applied at once; the switch goes back if the bridge refuses.
  async function apply(next: { recordLaps: boolean; debug: boolean; serverUrl: string; siteUrl: string }, revert: () => void) {
    setError(null);
    try {
      await api.setOptions(next.recordLaps, next.debug, next.serverUrl, next.siteUrl);
      onChanged();
    } catch (e) {
      revert();
      setError(errorText(e));
    }
  }
  async function changeMode(mode: Mode) {
    setSwitching(true);
    setError(null);
    try {
      await api.setMode(mode);
      onModeChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSwitching(false);
    }
  }
  const solo = boot.config.mode === "solo";
  const saved = { serverUrl: boot.config.server_url, siteUrl: boot.config.site_url };
  const toggleRecord = () => {
    setRecordLaps(!recordLaps);
    apply({ ...saved, recordLaps: !recordLaps, debug }, () => setRecordLaps(recordLaps));
  };
  const toggleDebug = () => {
    setDebug(!debug);
    apply({ ...saved, recordLaps, debug: !debug }, () => setDebug(debug));
  };

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-2">
        <button className="icon-btn" aria-label="Retour" onClick={onBack}>
          <ChevronLeft size={16} strokeWidth={1.5} aria-hidden />
        </button>
        <h2 className="font-semibold">Réglages</h2>
      </div>
      <div className="flex flex-1 flex-col gap-4 p-4">
        <fieldset disabled={switching}>
          <legend className="mb-2 ml-1 text-xs text-fg-3">Mode</legend>
          <div className="divide-y divide-line rounded-[14px] border border-line bg-ink-card">
            {MODES.map(({ mode, label, help }) => (
              <label key={mode} className="flex min-h-[52px] cursor-pointer items-center gap-3 px-4">
                <input type="radio" name="mode" className="h-4 w-4 accent-fbt" checked={boot.config.mode === mode} onChange={() => changeMode(mode)} />
                <span>
                  <span className="block">{label}</span>
                  <span className="block text-xs text-fg-3">{help}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <section>
          <h3 className="mb-2 ml-1 text-xs text-fg-3">Données</h3>
          <div className="divide-y divide-line rounded-[14px] border border-line bg-ink-card">
            <Switch label="Enregistrer mes tours" help="Pour l'analyse du rythme et de l'usure sur le site" on={recordLaps} onToggle={toggleRecord} />
            <Switch label="Journal détaillé" help="À activer si on te le demande pour un bug" on={debug} onToggle={toggleDebug} />
          </div>
        </section>
        {!solo && <section>
          <h3 className="mb-2 ml-1 text-xs text-fg-3">Équipe</h3>
          <button onClick={onChangeTeam} className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 rounded-[14px] border border-line bg-ink-card px-4 text-left hover:bg-ink-raised">
            <span className="flex-1">{boot.team?.[1] ?? "Aucune"}</span>
            <span className="text-fg-2">Changer</span>
            <ChevronRight size={16} strokeWidth={1.5} className="text-fg-3" aria-hidden />
          </button>
        </section>}
        {!solo && <details className="text-xs text-fg-3">
          <summary className="ml-1 cursor-pointer">Avancé · adresses du serveur et du site</summary>
          <div className="mt-3 flex flex-col gap-3">
            <label className="field">
              <span>Adresse du serveur</span>
              <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} spellCheck={false} />
            </label>
            <label className="field">
              <span>Adresse du site</span>
              <input value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} spellCheck={false} />
            </label>
            <button
              className="btn h-10"
              onClick={() =>
                apply({ recordLaps, debug, serverUrl, siteUrl }, () => {
                  setServerUrl(saved.serverUrl);
                  setSiteUrl(saved.siteUrl);
                })
              }
            >
              Appliquer
            </button>
          </div>
        </details>}
        {error && (
          <p role="alert" className="rounded-[9px] border border-neg/30 bg-neg/12 px-3 py-2 text-xs">
            {error}
          </p>
        )}
        <div className="mt-auto flex items-center justify-between">
          <span className="font-mono text-xs text-fg-3">version {boot.version}</span>
          {update && (
            <button className="btn h-8 px-3" onClick={onInstall}>
              <Download size={16} strokeWidth={1.5} aria-hidden />
              Mise à jour {update.version}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
