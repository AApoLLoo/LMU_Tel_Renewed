import { expect, it } from "vitest";
import { bridgeStatus } from "./status";
import { uiState } from "./test-utils";

it("all_good_on_track", () => {
  const st = bridgeStatus(uiState({ last_packet_age_ms: 300 }));
  expect(st.tone).toBe("ok");
  expect(st.title).toBe("Tout passe, l'équipe te voit");
  expect(st.detail).toBe("Tu es au volant · Le Mans · Course");
  expect(st.game).toEqual({ tone: "ok", text: "en piste" });
  expect(st.server).toEqual({ tone: "ok", text: "0,3 s" });
  expect(st.action).toBeNull();
});

it("connected_without_packet_age", () => {
  expect(bridgeStatus(uiState({ last_packet_age_ms: null })).server).toEqual({ tone: "ok", text: "connecté" });
});

it("driver_states_in_detail", () => {
  expect(bridgeStatus(uiState({ driver: { state: "pit", active_driver: "Max", me_active: true } })).detail).toMatch(/^Tu es aux stands/);
  expect(bridgeStatus(uiState({ driver: { state: "spectate", active_driver: null, me_active: false } })).detail).toMatch(/^Tu regardes/);
  expect(bridgeStatus(uiState({ driver: { state: "idle", active_driver: null, me_active: false } })).detail).toMatch(/^Pas au volant/);
});

it("session_expired_offers_relogin", () => {
  const st = bridgeStatus(uiState({ server: { kind: "unauthorized" } }));
  expect(st).toMatchObject({ tone: "error", title: "Session expirée", detail: "Reconnecte-toi pour que l'équipe te reçoive.", action: "relogin" });
  expect(st.server).toEqual({ tone: "error", text: "expirée" });
});

it("refused_shows_server_message", () => {
  const st = bridgeStatus(uiState({ server: { kind: "refused", message: "Équipe inconnue" } }));
  expect(st).toMatchObject({ tone: "error", title: "Le serveur refuse la connexion", detail: "Équipe inconnue" });
  expect(st.server).toEqual({ tone: "error", text: "refusé" });
});

it("stopped", () => {
  const st = bridgeStatus(uiState({ server: { kind: "stopped" } }));
  expect(st).toMatchObject({ tone: "error", title: "Le bridge est arrêté", detail: null });
  expect(st.server).toEqual({ tone: "error", text: "arrêté" });
});

it("retrying_says_nothing_is_lost", () => {
  const st = bridgeStatus(uiState({ server: { kind: "retrying", in_s: 4 } }));
  expect(st).toMatchObject({
    tone: "error",
    title: "L'équipe ne te reçoit plus",
    detail: "Le serveur ne répond pas. Nouvel essai dans 4 s. Continue de rouler : rien n'est perdu.",
  });
  expect(st.game).toEqual({ tone: "ok", text: "en piste" });
  expect(st.server).toEqual({ tone: "error", text: "coupé" });
});

it("connecting", () => {
  const st = bridgeStatus(uiState({ server: { kind: "connecting" } }));
  expect(st).toMatchObject({ tone: "warn", title: "Connexion au serveur…", detail: null });
  expect(st.server).toEqual({ tone: "idle", text: "connexion" });
});

it("teammate_drives", () => {
  const st = bridgeStatus(uiState({ server: { kind: "presence_only" }, driver: { state: "idle", active_driver: "Lucas", me_active: false } }));
  expect(st).toMatchObject({ tone: "info", title: "Lucas roule, tu es en attente", detail: "Ton bridge enverra tes données dès que tu prends le volant." });
  expect(st.game).toEqual({ tone: "idle", text: "spectateur" });
  expect(st.server).toEqual({ tone: "ok", text: "présence" });
  expect(bridgeStatus(uiState({ server: { kind: "presence_only" }, driver: { state: "idle", active_driver: null, me_active: false } })).title).toBe("Un équipier roule, tu es en attente");
});

it("game_not_running", () => {
  const st = bridgeStatus(uiState({ game: "not_running" }));
  expect(st).toMatchObject({ tone: "idle", title: "Lance Le Mans Ultimate", detail: "Le bridge démarre l'envoi dès que tu es en piste." });
  expect(st.game).toEqual({ tone: "idle", text: "fermé" });
  expect(st.server).toEqual({ tone: "ok", text: "connecté" });
});

it("in_menus", () => {
  for (const game of ["no_frames", "in_menu"] as const) {
    const st = bridgeStatus(uiState({ game }));
    expect(st).toMatchObject({ tone: "idle", title: "Dans les menus, en attente de la piste", detail: null });
    expect(st.game).toEqual({ tone: "idle", text: "menus" });
  }
});

it("server_error_wins_over_game_state", () => {
  const st = bridgeStatus(uiState({ game: "not_running", server: { kind: "retrying", in_s: 4 } }));
  expect(st.title).toBe("L'équipe ne te reçoit plus");
  expect(st.game).toEqual({ tone: "idle", text: "fermé" });
  expect(st.server).toEqual({ tone: "error", text: "coupé" });
});
