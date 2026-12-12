// The race screen's one sentence: does the team receive this driver? Priority: server trouble,
// then a teammate driving, then the game's state, then all good.
import type { SessionKind } from "./bindings/SessionKind";
import type { UiState } from "./bindings/UiState";
import { formatAge } from "./format";

export type Tone = "ok" | "info" | "idle" | "warn" | "error";
export type Link = { tone: "ok" | "idle" | "error"; text: string };
export interface BridgeStatus {
  tone: Tone;
  title: string;
  detail: string | null;
  game: Link;
  server: Link;
  action: "relogin" | null;
}

const SESSION: Record<SessionKind, string> = {
  test: "Test",
  practice: "Essais",
  qualify: "Qualifications",
  warmup: "Warm-up",
  race: "Course",
};

const DRIVER: Record<UiState["driver"]["state"], string> = {
  driving: "Tu es au volant",
  pit: "Tu es aux stands",
  spectate: "Tu regardes",
  idle: "Pas au volant",
};

function gameLink(s: UiState): Link {
  if (s.game === "on_track") return { tone: "ok", text: "en piste" };
  if (s.game === "not_running") return { tone: "idle", text: "fermé" };
  return { tone: "idle", text: "menus" };
}

export function bridgeStatus(s: UiState): BridgeStatus {
  const game = gameLink(s);
  const base = { game, action: null, detail: null } as const;
  const sv = s.server;
  switch (sv.kind) {
    case "unauthorized":
      return { ...base, tone: "error", title: "Session expirée", detail: "Reconnecte-toi pour que l'équipe te reçoive.", server: { tone: "error", text: "expirée" }, action: "relogin" };
    case "refused":
      return { ...base, tone: "error", title: "Le serveur refuse la connexion", detail: sv.message, server: { tone: "error", text: "refusé" } };
    case "stopped":
      return { ...base, tone: "error", title: "Le bridge est arrêté", server: { tone: "error", text: "arrêté" } };
    case "retrying":
      return {
        ...base,
        tone: "error",
        title: "L'équipe ne te reçoit plus",
        detail: `Le serveur ne répond pas. Nouvel essai dans ${sv.in_s} s. Continue de rouler : rien n'est perdu.`,
        server: { tone: "error", text: "coupé" },
      };
    case "connecting":
      return { ...base, tone: "warn", title: "Connexion au serveur…", server: { tone: "idle", text: "connexion" } };
    case "presence_only":
      return {
        ...base,
        tone: "info",
        title: `${s.driver.active_driver ?? "Un équipier"} roule, tu es en attente`,
        detail: "Ton bridge enverra tes données dès que tu prends le volant.",
        game: { tone: "idle", text: "spectateur" },
        server: { tone: "ok", text: "présence" },
      };
    case "connected":
      break;
  }
  const connected: Link = { tone: "ok", text: "connecté" };
  if (s.game === "not_running")
    return { ...base, tone: "idle", title: "Lance Le Mans Ultimate", detail: "Le bridge démarre l'envoi dès que tu es en piste.", server: connected };
  if (s.game !== "on_track") return { ...base, tone: "idle", title: "Dans les menus, en attente de la piste", server: connected };
  const detail = [DRIVER[s.driver.state], s.track, s.session && SESSION[s.session]].filter(Boolean).join(" · ");
  return {
    ...base,
    tone: "ok",
    title: "Tout passe, l'équipe te voit",
    detail,
    server: s.last_packet_age_ms == null ? connected : { tone: "ok", text: formatAge(s.last_packet_age_ms) },
  };
}
