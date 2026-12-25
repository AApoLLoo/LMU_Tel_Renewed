import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { BootState } from "./bindings/BootState";
import type { Lineup } from "./bindings/Lineup";
import type { Mode } from "./bindings/Mode";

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
};

/** Subscribes to a backend event; the returned function unsubscribes (safe to call before `listen` resolves). */
export function on<T>(event: "ui-state" | "log" | "auth-expired" | "update-available", cb: (payload: T) => void): () => void {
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
