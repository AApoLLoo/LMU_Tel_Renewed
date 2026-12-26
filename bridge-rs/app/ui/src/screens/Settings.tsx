import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../api";
import type { BootState } from "../bindings/BootState";
import type { Mode } from "../bindings/Mode";
import Addresses from "./Addresses";
import Backups from "./Backups";

type Props = {
  boot: BootState;
  update: { version: string } | null;
  onChanged: () => void;
  onModeChanged: () => void;
  /** The team race has its own screen: open one, or join one. */
  onTeam: () => void;
  onInstall: () => void;
  onChangeTeam: () => void;
  onBack: () => void;
};

const MODES: { mode: Mode; label: string; help: string }[] = [
  { mode: "solo", label: "Seul", help: "Tout reste sur ce PC" },
  { mode: "team", label: "Course en équipe", help: "Hébergée par le PC d'un pilote" },
  { mode: "online", label: "Serveur en ligne", help: "Partagé avec l'équipe" },
];

function Switch({ label, help, on, onToggle }: { label: string; help: string; on: boolean; onToggle: () => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={onToggle} className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 px-4 text-left">
      <span className="flex-1">
        <span className="block">{label}</span>
        <span className="block text-xs text-fg-3">{help}</span>
      </span>
      <span className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors duration-150 ${on ? "border-us bg-us" : "border-line bg-ink-raised"}`}>
        <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-[left] duration-150 ${on ? "left-[18px] bg-white" : "left-0.5 bg-fg-3"}`} />
      </span>
    </button>
  );
}

export default function Settings({ boot, update, onChanged, onModeChanged, onTeam, onInstall, onChangeTeam, onBack }: Props) {
  const [recordLaps, setRecordLaps] = useState(boot.config.record_laps);
  const [debug, setDebug] = useState(boot.config.debug);
  const [relay, setRelay] = useState(boot.config.relay);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Applied at once; the switch goes back if the bridge refuses.
  async function apply(change: Partial<Parameters<typeof api.setOptions>[0]>, revert: () => void) {
    setError(null);
    try {
      await api.setOptions({ recordLaps, debug, relay, serverUrl: boot.config.server_url, siteUrl: boot.config.site_url, ...change });
      onChanged();
      return true;
    } catch (e) {
      revert();
      setError(errorText(e));
      return false;
    }
  }
  async function changeMode(mode: Mode) {
    if (mode === "team") return onTeam();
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
  const online = boot.config.mode === "online";
  const toggleRecord = () => {
    setRecordLaps(!recordLaps);
    apply({ recordLaps: !recordLaps }, () => setRecordLaps(recordLaps));
  };
  const toggleDebug = () => {
    setDebug(!debug);
    apply({ debug: !debug }, () => setDebug(debug));
  };
  const toggleRelay = () => {
    setRelay(!relay);
    apply({ relay: !relay }, () => setRelay(relay));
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
                <input type="radio" name="mode" className="h-4 w-4 accent-us" checked={boot.config.mode === mode} onChange={() => changeMode(mode)} />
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
        {!online && (
          <section>
            <h3 className="mb-2 ml-1 text-xs text-fg-3">Liaison avec les autres PC</h3>
            <div className="rounded-[14px] border border-line bg-ink-card">
              <Switch label="Relais de secours" help="Si vos box refusent la liaison directe : à allumer sur les deux PC. Un serveur public fait suivre, sans pouvoir lire." on={relay} onToggle={toggleRelay} />
            </div>
          </section>
        )}
        {online && <section>
          <h3 className="mb-2 ml-1 text-xs text-fg-3">Équipe</h3>
          <button onClick={onChangeTeam} className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 rounded-[14px] border border-line bg-ink-card px-4 text-left hover:bg-ink-raised">
            <span className="flex-1">{boot.team?.[1] ?? "Aucune"}</span>
            <span className="text-fg-2">Changer</span>
            <ChevronRight size={16} strokeWidth={1.5} className="text-fg-3" aria-hidden />
          </button>
        </section>}
        {online && <Addresses config={boot.config} onApply={(serverUrl, siteUrl) => apply({ serverUrl, siteUrl }, () => {})} />}
        <Backups />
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
