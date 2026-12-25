import { Download, LogOut, PanelLeftClose, Settings as SettingsIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, errorText, on } from "./api";
import type { BootState } from "./bindings/BootState";
import type { LogLine } from "./bindings/LogLine";
import type { ShareInfo } from "./bindings/ShareInfo";
import type { ShareState } from "./bindings/ShareState";
import type { TeamInfo } from "./bindings/TeamInfo";
import type { TeamLink } from "./bindings/TeamLink";
import type { UiState } from "./bindings/UiState";
import Bar from "./screens/Bar";
import Login from "./screens/Login";
import Logs, { MAX_LINES } from "./screens/Logs";
import Race from "./screens/Race";
import Settings from "./screens/Settings";
import Share from "./screens/Share";
import SoloError from "./screens/SoloError";
import Team from "./screens/Team";
import TeamPicker from "./screens/TeamPicker";

type Screen = "loading" | "solo_error" | "login" | "teams" | "race" | "logs" | "share" | "team" | "settings";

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

const screenFor = (b: BootState): Screen => (b.solo.kind === "failed" ? "solo_error" : !b.logged_in ? "login" : b.team ? "race" : "teams");

export default function App() {
  const [boot, setBoot] = useState<BootState | null>(null);
  const [screen, setScreen] = useState<Screen>("loading");
  const [ui, setUi] = useState<UiState>(EMPTY_UI);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [unfolded, setUnfolded] = useState(false);
  const [update, setUpdate] = useState<{ version: string; error?: string } | null>(null);

  const [share, setShare] = useState<ShareInfo | null>(null);
  const loadShare = useCallback(async () => setShare(await api.getShare()), []);

  const [team, setTeam] = useState<TeamInfo | null>(null);
  const loadTeam = useCallback(async () => setTeam(await api.getTeam()), []);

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
      // A friend who left is no longer watched: the app went back to my dashboard.
      on<ShareState | null>("share", (state) => setShare((s) => s && { ...s, state, viewing: state?.peers.some((p) => p.id === s.viewing) ? s.viewing : null })),
      on<TeamLink>("team", (state) => {
        setTeam((t) => (t?.state ? { ...t, state } : t));
        // Nothing is recorded any more.
        if (state.role === "ended") setUi(EMPTY_UI);
      }),
      on<{ version: string }>("update-available", (u) => setUpdate(u)),
      on<null>("auth-expired", () => {
        setUi(EMPTY_UI);
        setUnfolded(false);
        refresh();
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [refresh]);

  const mode = boot?.config.mode;
  const solo = mode === "solo";
  useEffect(() => {
    if (solo) loadShare();
  }, [solo, loadShare]);
  useEffect(() => {
    if (mode === "team") loadTeam();
  }, [mode, loadTeam]);
  const watched = share?.state?.peers.find((p) => p.id === share.viewing);
  const inRace = screen === "race" || screen === "logs" || screen === "share" || (screen === "team" && mode === "team");
  // Signing in and choosing a team need the full column; after that the user folds it at will.
  const foldable = inRace || screen === "settings" || screen === "team";
  const open = !foldable || unfolded;
  useEffect(() => {
    api.setPanel(open);
  }, [open]);

  async function installUpdate() {
    try {
      await api.installUpdate();
    } catch (e) {
      setUpdate((u) => u && { ...u, error: errorText(e) });
      setUnfolded(true);
    }
  }

  async function modeChanged(next?: Screen) {
    setUi(EMPTY_UI);
    await refresh(next);
  }

  async function openTeam() {
    await loadTeam();
    setScreen("team");
  }

  async function logout() {
    await api.logout();
    setUi(EMPTY_UI);
    setUnfolded(false);
    refresh("login");
  }

  if (!open) return <Bar state={ui} watched={watched?.name} onBackToMe={() => api.shareView(null).then(loadShare)} update={update} onInstall={installUpdate} onOpen={() => setUnfolded(true)} />;
  return (
    <div className="flex h-screen flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <img src="/logo.png" alt="" width={24} height={24} />
        {inRace && boot?.team ? (
          <>
            <h1 className="truncate text-[15px] font-semibold italic">{boot.team[1]}</h1>
            {mode === "online" && boot.config.username && <span className="truncate text-fg-3">{boot.config.username}</span>}
          </>
        ) : (
          <h1 className="text-[15px] font-semibold italic">NMFS</h1>
        )}
        <div className="ml-auto flex items-center gap-1">
          {update && (
            <button className="btn h-8 px-3" onClick={installUpdate}>
              <Download size={16} strokeWidth={1.5} aria-hidden />
              Mise à jour {update.version}
            </button>
          )}
          {inRace && (
            <>
              <button className="icon-btn" aria-label="Réglages" title="Réglages" onClick={() => setScreen("settings")}>
                <SettingsIcon size={16} strokeWidth={1.5} aria-hidden />
              </button>
              {mode === "online" && (
                <button className="icon-btn" aria-label="Se déconnecter" title="Se déconnecter" onClick={logout}>
                  <LogOut size={16} strokeWidth={1.5} aria-hidden />
                </button>
              )}
            </>
          )}
          {foldable && (
            <button className="icon-btn" aria-label="Replier" title="Replier" onClick={() => setUnfolded(false)}>
              <PanelLeftClose size={16} strokeWidth={1.5} aria-hidden />
            </button>
          )}
        </div>
      </header>
      {update?.error && (
        <p role="status" className="border-b border-line px-4 py-2 text-xs text-neg">
          {update.error}
        </p>
      )}
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {screen === "loading" && <p className="p-6 text-fg-3">Démarrage…</p>}
        {boot?.solo.kind === "failed" && screen === "solo_error" && <SoloError message={boot.solo.message} team={mode === "team"} onChanged={modeChanged} />}
        {screen === "login" && boot && <Login config={boot.config} onLoggedIn={() => refresh()} onSolo={() => modeChanged()} onChanged={() => refresh("login")} />}
        {screen === "teams" && <TeamPicker
            onChosen={() => {
              setUnfolded(false);
              refresh("race");
            }}
            onLogout={logout}
            onBack={boot?.team ? () => setScreen("settings") : undefined}
          />}
        {screen === "race" && <Race state={ui} onRelogin={logout} />}
        {screen === "logs" && <Logs lines={logs} />}
        {screen === "share" && boot && share && <Share info={share} name={boot.config.share_name} onChanged={() => Promise.all([loadShare(), api.bootState().then(setBoot)])} />}
        {screen === "team" && boot && team && (
          <Team
            info={team}
            name={boot.config.share_name}
            onBack={() => setScreen("settings")}
            onMoved={async (inRace) => {
              await loadTeam();
              await modeChanged(inRace ? "team" : undefined);
            }}
          />
        )}
        {screen === "settings" && boot && (
          <Settings boot={boot} update={update} onChanged={() => refresh("settings")} onModeChanged={modeChanged} onTeam={openTeam} onInstall={installUpdate} onChangeTeam={() => setScreen("teams")} onBack={() => setScreen("race")} />
        )}
      </main>
      {(inRace || screen === "settings") && (
        <nav className="flex h-[52px] shrink-0 items-center border-t border-line bg-ink-deep px-4">
          <div className="seg">
            <button aria-pressed={screen === "race"} onClick={() => setScreen("race")}>
              Course
            </button>
            <button aria-pressed={screen === "logs"} onClick={() => setScreen("logs")}>
              Journal
            </button>
            {mode === "team" && (
              <button aria-pressed={screen === "team"} onClick={openTeam}>
                Équipe
              </button>
            )}
            {solo && (
              <button
                aria-pressed={screen === "share"}
                onClick={() => {
                  loadShare();
                  setScreen("share");
                }}
              >
                Partage
              </button>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
