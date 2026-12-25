import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { BootState } from "./bindings/BootState";
import type { Lineup } from "./bindings/Lineup";
import type { Mode } from "./bindings/Mode";
import type { ShareInfo } from "./bindings/ShareInfo";
import type { TeamInfo } from "./bindings/TeamInfo";

export const api = {
  bootState: () => invoke<BootState>("get_boot_state"),
  login: (username: string, password: string) => invoke<void>("login", { username, password }),
  logout: () => invoke<void>("logout"),
  listTeams: () => invoke<Lineup[]>("list_teams"),
  chooseTeam: (teamId: string, label: string) => invoke<void>("choose_team", { teamId, label }),
  setOptions: (recordLaps: boolean, debug: boolean, serverUrl: string, siteUrl: string) =>
    invoke<void>("set_options", { recordLaps, debug, serverUrl, siteUrl }),
  setMode: (mode: Mode) => invoke<void>("set_mode", { mode }),
  retrySolo: () => invoke<void>("retry_solo"),
  setPanel: (open: boolean) => invoke<void>("set_panel", { open }),
  reloadSite: () => invoke<void>("reload_site"),
  installUpdate: () => invoke<void>("install_update"),
  getShare: () => invoke<ShareInfo>("get_share"),
  shareStart: (name: string, code: string | null) => invoke<void>("share_start", { name, code }),
  shareStop: () => invoke<void>("share_stop"),
  shareOptions: (showSetup: boolean, offered: string[]) => invoke<void>("share_options", { showSetup, offered }),
  /** Opens a friend's dashboard, or mine again with `null`. */
  shareView: (friend: string | null) => invoke<void>("share_view", { friend }),
  shareSaveSetup: (friend: string, id: string) => invoke<string>("share_save_setup", { friend, id }),
  getTeam: () => invoke<TeamInfo>("get_team"),
  teamOpen: (name: string) => invoke<void>("team_open", { name }),
  /** The last race left, without a code. False when this PC's copy holds something else: to ask first, then `replace`. */
  teamJoin: (name: string, code: string | null, replace: boolean) => invoke<boolean>("team_join", { name, code, replace }),
  /** Leaves the race, or closes the copy being read. */
  teamLeave: () => invoke<void>("team_leave"),
  /** Host: over for the whole team. */
  teamEnd: () => invoke<void>("team_end"),
  /** Without a host: goes on from this PC's copy. */
  teamRestart: () => invoke<void>("team_restart"),
  /** Leaves this PC's copy for the race that another PC hosts. */
  teamFollow: (id: string) => invoke<void>("team_follow", { id }),
  /** Opens the last copy to read it, or an older one. */
  teamRead: (copy: string | null) => invoke<void>("team_read", { copy }),
  teamNewCode: () => invoke<void>("team_new_code"),
};

/** Subscribes to a backend event; the returned function unsubscribes (safe to call before `listen` resolves). */
export function on<T>(event: "ui-state" | "log" | "share" | "team" | "auth-expired" | "update-available", cb: (payload: T) => void): () => void {
  let stop: (() => void) | null = null;
  let cancelled = false;
  listen<T>(event, (e) => cb(e.payload)).then((un) => (cancelled ? un() : (stop = un)));
  return () => {
    cancelled = true;
    stop?.();
  };
}

/** Command errors arrive as plain French strings. */
export const errorText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));
