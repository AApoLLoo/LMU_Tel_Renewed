import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { emit, invokeMock, uiState } from "./test-utils";
import type { BootState } from "./bindings/BootState";
import App from "./App";

const online: BootState = {
  logged_in: true,
  team: ["nmfs", "NMFS 24h"],
  config: { mode: "online", team_id: "nmfs", team_label: "NMFS 24h", record_laps: false, debug: false, relay: false, notify: true, server_url: "x", site_url: "y", username: "Max", share_name: "Max", hosting: false },
  solo: { kind: "off" },
  version: "0.1.0",
};
const solo: BootState = { ...online, team: ["seul", "Seul"], config: { ...online.config, mode: "solo" }, solo: { kind: "ready" } };
const failed: BootState = { ...solo, logged_in: false, team: null, solo: { kind: "failed", message: "Impossible d'ouvrir tes données sur ce PC : nmfs.db" } };

let boot: BootState;
beforeEach(() => {
  boot = online;
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => Promise.resolve(cmd === "get_boot_state" ? boot : cmd === "get_backups" ? [] : null));
});

const lastPanel = () => invokeMock.mock.calls.filter(([cmd]) => cmd === "set_panel").at(-1)?.[1];
const click = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

it("folds_to_the_bar_once_a_team_is_set", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  expect(lastPanel()).toEqual({ open: false });
  await act(async () => emit("ui-state", uiState()));
  expect(screen.getByText("Tour 47")).toBeTruthy();
});

it("opens_and_folds_the_column", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Bridge");
  expect(lastPanel()).toEqual({ open: true });
  expect(screen.getByText(/NMFS 24h/)).toBeTruthy();
  await click("Replier");
  expect(lastPanel()).toEqual({ open: false });
});

it("reloads_the_site", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Recharger le site");
  expect(invokeMock).toHaveBeenCalledWith("reload_site");
});

it("solo_opens_without_login", async () => {
  boot = solo;
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  expect(lastPanel()).toEqual({ open: false });
});

it("solo_hides_team_and_logout", async () => {
  boot = solo;
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Bridge");
  expect(screen.queryByRole("button", { name: "Se déconnecter" })).toBeNull();
  expect(screen.queryByText("Max")).toBeNull();
  await click("Réglages");
  expect(screen.queryByText("Équipe")).toBeNull();
  expect(screen.queryByLabelText("Adresse du serveur")).toBeNull();
});

it("online_without_token_shows_login", async () => {
  boot = { ...online, logged_in: false };
  render(<App />);
  await screen.findByRole("button", { name: "Se connecter" });
  boot = solo;
  await click("Utiliser l'appli seul, sans compte");
  expect(invokeMock).toHaveBeenCalledWith("set_mode", { mode: "solo" });
  expect(await screen.findByRole("button", { name: "Bridge" })).toBeTruthy();
});

it("online_address_can_be_set_before_signing_in", async () => {
  boot = { ...online, logged_in: false };
  render(<App />);
  await screen.findByRole("button", { name: "Se connecter" });
  fireEvent.change(screen.getByLabelText("Adresse du serveur"), { target: { value: "https://equipe.fr" } });
  await click("Appliquer");
  expect(invokeMock).toHaveBeenCalledWith("set_options", { options: { record_laps: false, debug: false, relay: false, notify: true, server_url: "https://equipe.fr", site_url: "y" } });
  expect(screen.getByRole("button", { name: "Se connecter" })).toBeTruthy();
});

it("switching_to_online_without_account_asks_to_sign_in", async () => {
  boot = solo;
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Bridge");
  await click("Réglages");
  boot = { ...online, logged_in: false };
  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Serveur en ligne/ })));
  expect(invokeMock).toHaveBeenCalledWith("set_mode", { mode: "online" });
  expect(await screen.findByRole("button", { name: "Se connecter" })).toBeTruthy();
});

it("solo_error_is_shown", async () => {
  boot = failed;
  render(<App />);
  expect(await screen.findByText(/Impossible d'ouvrir tes données/)).toBeTruthy();
  expect(lastPanel()).toEqual({ open: true });
  await click("Réessayer");
  expect(invokeMock).toHaveBeenCalledWith("retry_solo");
  expect(screen.getByText(/Impossible d'ouvrir tes données/)).toBeTruthy();
  await click("Passer au serveur en ligne");
  expect(invokeMock).toHaveBeenCalledWith("set_mode", { mode: "online" });
  boot = solo;
  await click("Réessayer");
  expect(await screen.findByRole("button", { name: "Bridge" })).toBeTruthy();
});

it("expired_solo_session_offers_to_retry", async () => {
  boot = solo;
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  boot = failed;
  await act(async () => emit("auth-expired", null));
  expect(await screen.findByRole("button", { name: "Réessayer" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Se connecter" })).toBeNull();
});

it("opens_the_column_when_the_session_expires", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  boot = { ...online, logged_in: false };
  await act(async () => emit("auth-expired", null));
  expect(await screen.findByRole("button", { name: "Se connecter" })).toBeTruthy();
  expect(lastPanel()).toEqual({ open: true });
  expect(screen.queryByRole("button", { name: "Replier" })).toBeNull();
});

it("goes back to the login screen when the session expires", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Bridge");
  expect(await screen.findByText(/NMFS 24h/)).toBeTruthy();
  boot = { ...online, logged_in: false };
  await act(async () => emit("auth-expired", null));
  expect(await screen.findByRole("button", { name: "Se connecter" })).toBeTruthy();
});

it("shows_why_an_update_cannot_install_from_the_bar", async () => {
  const base = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((cmd: string, args?: unknown) =>
    cmd === "install_update" ? Promise.reject("Mise à jour impossible pendant que tu roules") : base(cmd, args),
  );
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await act(async () => emit("update-available", { version: "0.2.0" }));
  expect(screen.getByRole("button", { name: /Mise à jour 0.2.0/ })).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /Mise à jour 0.2.0/ })));
  expect(await screen.findByText("Mise à jour impossible pendant que tu roules")).toBeTruthy();
  expect(invokeMock).toHaveBeenCalledWith("install_update");
  expect(lastPanel()).toEqual({ open: true });
});

it("offers_an_update_found_before_the_page_listened", async () => {
  const base = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((cmd: string, args?: unknown) => (cmd === "get_update" ? Promise.resolve("0.2.0") : base(cmd, args)));
  render(<App />);
  expect(await screen.findByRole("button", { name: /Mise à jour 0.2.0/ })).toBeTruthy();
});

it("installs_an_update_once_and_can_try_again", async () => {
  const base = invokeMock.getMockImplementation()!;
  let fail = (_why: string) => {};
  invokeMock.mockImplementation((cmd: string, args?: unknown) => (cmd === "install_update" ? new Promise((_, no) => (fail = no)) : base(cmd, args)));
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await act(async () => emit("update-available", { version: "0.2.0" }));
  await click(/Mise à jour 0.2.0/);
  const busy = screen.getByRole("button", { name: /Installation/ }) as HTMLButtonElement;
  expect(busy.disabled).toBe(true);
  // Looked for again meanwhile.
  await act(async () => emit("update-available", { version: "0.2.0" }));
  expect(screen.queryByRole("button", { name: /Mise à jour 0.2.0/ })).toBeNull();
  await act(async () => fail("Échec de la mise à jour : coupure"));
  expect(screen.getByText("Échec de la mise à jour : coupure")).toBeTruthy();
  await click(/Mise à jour 0.2.0/);
  expect(invokeMock.mock.calls.filter(([cmd]) => cmd === "install_update")).toHaveLength(2);
  expect(screen.queryByText("Échec de la mise à jour : coupure")).toBeNull();
});

it("settings_keep_the_tabs", async () => {
  boot = solo;
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Bridge");
  await click("Réglages");
  expect(screen.getByRole("button", { name: "Course" }).getAttribute("aria-pressed")).toBe("false");
  await click("Journal");
  expect(screen.getByRole("button", { name: "Journal" }).getAttribute("aria-pressed")).toBe("true");
});

it("no_team_tab_outside_a_race", async () => {
  for (const mode of [online, solo]) {
    boot = mode;
    const { unmount } = render(<App />);
    await screen.findByRole("button", { name: "Bridge" });
    await click("Bridge");
    expect(within(screen.getByRole("navigation")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Course", "Journal"]);
    unmount();
  }
});

it("a_race_opens_from_the_settings_and_has_its_tab", async () => {
  boot = solo;
  let link: unknown = null;
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "team_open") {
      boot = { ...solo, team: ["equipe", "Course en équipe"], config: { ...solo.config, mode: "team", hosting: true } };
      link = { role: "host", code: "", pcs: [], takeover: "too_few", problem: null, other: null, newer: null, stopped_at: null };
    }
    return Promise.resolve(cmd === "get_backups" ? [] : cmd === "get_boot_state" ? boot : cmd === "get_team" ? { state: link, last_host: null, has_copy: true, old_copies: [] } : null);
  });
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Bridge");
  await click("Réglages");
  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Course en équipe/ })));
  expect(invokeMock).not.toHaveBeenCalledWith("set_mode", expect.anything());
  await click("Ouvrir une course sur ce PC");
  expect(screen.getByRole("button", { name: "Équipe" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: "Se déconnecter" })).toBeNull();
  // The code comes once the rendezvous answers.
  await act(async () => emit("team", { role: "host", code: "EQUIPE-abc", pcs: [], takeover: "too_few", problem: null, other: null, newer: null, stopped_at: null }));
  expect(screen.getByLabelText<HTMLInputElement>("Code de l'équipe").value).toBe("EQUIPE-abc");
});

it("a_race_that_does_not_start_leads_back_to_solo", async () => {
  boot = { ...failed, config: { ...failed.config, mode: "team" } };
  render(<App />);
  await screen.findByRole("button", { name: "Revenir au mode Seul" });
  await click("Revenir au mode Seul");
  expect(invokeMock).toHaveBeenCalledWith("set_mode", { mode: "solo" });
});
