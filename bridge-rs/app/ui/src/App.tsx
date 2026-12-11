import { useCallback, useEffect, useState } from "react";
import { api, errorText, on } from "./api";
import type { BootState } from "./bindings/BootState";
import type { LogLine } from "./bindings/LogLine";
import type { UiState } from "./bindings/UiState";
import Login from "./screens/Login";
import Logs, { MAX_LINES } from "./screens/Logs";
import Race from "./screens/Race";
import Settings from "./screens/Settings";
import TeamPicker from "./screens/TeamPicker";

type Screen = "loading" | "login" | "teams" | "race" | "logs" | "settings";

const EMPTY_UI: UiState = {
  game: "not_running",
  server: { kind: "connecting" },
  driver: { state: "idle", active_driver: null, me_active: false },
  position: null,
  class_position: null,
  class_name: null,
  lap: null,
  stint_laps: null,
  fuel_l: null,
  ve_fraction: null,
  last_lap_time: null,
  last_lap_fuel: null,
  track: null,
  session: null,
  record_laps: false,
  laps_pending: 0,
  last_packet_age_ms: null,
};

const screenFor = (b: BootState): Screen => (!b.logged_in ? "login" : b.team ? "race" : "teams");

export default function App() {
  const [boot, setBoot] = useState<BootState | null>(null);
  const [screen, setScreen] = useState<Screen>("loading");
  const [ui, setUi] = useState<UiState>(EMPTY_UI);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [update, setUpdate] = useState<{ version: string; error?: string } | null>(null);

  const refresh = useCallback(async (next?: Screen) => {
    const b = await api.bootState();
    setBoot(b);
    setScreen(next ?? screenFor(b));
  }, []);

  useEffect(() => {
    refresh();
    const offs = [
      on<UiState>("ui-state", setUi),
      on<LogLine>("log", (l) => setLogs((prev) => [...prev.slice(-(MAX_LINES - 1)), l])),
      on<{ version: string }>("update-available", (u) => setUpdate(u)),
      on<null>("auth-expired", () => {
        setUi(EMPTY_UI);
        setScreen("login");
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [refresh]);

  async function installUpdate() {
    try {
      await api.installUpdate();
    } catch (e) {
      setUpdate((u) => u && { ...u, error: errorText(e) });
    }
  }

  async function logout() {
    await api.logout();
    setUi(EMPTY_UI);
    refresh("login");
  }

  const inRace = screen === "race" || screen === "logs";
  return (
    <div className="flex h-screen flex-col">
      <div className="tricolore" />
      <header className="flex items-center gap-3 border-b border-zinc-800 px-5 py-3">
        <h1 className="racing text-lg">⚡ FBT BRIDGE</h1>
        {inRace && boot?.team && <span className="truncate text-xs text-zinc-400">Équipe : {boot.team[1]}</span>}
        {inRace && (
          <div className="ml-auto flex gap-1">
            <button className="icon-btn" aria-label="Réglages" title="Réglages" onClick={() => setScreen("settings")}>
              ⚙
            </button>
            <button className="icon-btn" aria-label="Se déconnecter" title="Se déconnecter" onClick={logout}>
              ⎋
            </button>
          </div>
        )}
      </header>
      {update && (
        <div role="status" className="flex flex-col gap-1 border-b border-sky-800 bg-sky-950/60 px-5 py-2 text-sm">
          <div className="flex items-center gap-3">
            <span>Mise à jour {update.version} disponible</span>
            <button className="btn ml-auto" onClick={installUpdate}>
              Installer
            </button>
          </div>
          {update.error && <p className="text-xs text-amber-300">{update.error}</p>}
        </div>
      )}
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {screen === "loading" && <p className="p-6 text-sm text-zinc-400">Démarrage…</p>}
        {screen === "login" && <Login onLoggedIn={() => refresh()} />}
        {screen === "teams" && <TeamPicker onChosen={() => refresh("race")} />}
        {screen === "race" && <Race state={ui} />}
        {screen === "logs" && <Logs lines={logs} />}
        {screen === "settings" && boot && (
          <Settings boot={boot} onSaved={() => refresh("race")} onChangeTeam={() => setScreen("teams")} onBack={() => setScreen("race")} />
        )}
      </main>
      {inRace && (
        <nav className="flex gap-2 border-t border-zinc-800 px-5 py-3">
          <button className={screen === "race" ? "tab tab-on" : "tab"} onClick={() => setScreen("race")}>
            Course
          </button>
          <button className={screen === "logs" ? "tab tab-on" : "tab"} onClick={() => setScreen("logs")}>
            Logs
          </button>
        </nav>
      )}
    </div>
  );
}
