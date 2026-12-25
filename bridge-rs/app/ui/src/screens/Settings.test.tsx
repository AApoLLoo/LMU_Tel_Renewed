import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BootState } from "../bindings/BootState";
import { invokeMock } from "../test-utils";
import Settings from "./Settings";

const boot: BootState = {
  logged_in: true,
  team: ["nmfs", "NMFS #24"],
  config: { mode: "online", team_id: "nmfs", team_label: "NMFS #24", username: "Max", record_laps: true, debug: false, server_url: "https://a", site_url: "https://s", share_name: "", hosting: false },
  solo: { kind: "off" },
  version: "0.4.2",
};

function setup() {
  const onChanged = vi.fn();
  render(<Settings boot={boot} update={null} onChanged={onChanged} onModeChanged={() => {}} onTeam={() => {}} onInstall={() => {}} onChangeTeam={() => {}} onBack={() => {}} />);
  return { onChanged };
}

beforeEach(() => invokeMock.mockReset());

it("toggles_apply_at_once", async () => {
  invokeMock.mockResolvedValue(null);
  const { onChanged } = setup();
  await act(async () => fireEvent.click(screen.getByRole("switch", { name: /Enregistrer mes tours/ })));
  expect(invokeMock).toHaveBeenCalledWith("set_options", { recordLaps: false, debug: false, serverUrl: "https://a", siteUrl: "https://s" });
  expect(onChanged).toHaveBeenCalledTimes(1);
});

it("toggle_reverts_on_error", async () => {
  invokeMock.mockRejectedValueOnce("Écriture impossible");
  setup();
  const sw = screen.getByRole("switch", { name: /Journal détaillé/ });
  fireEvent.click(sw);
  expect(await screen.findByText("Écriture impossible")).toBeTruthy();
  expect(sw.getAttribute("aria-checked")).toBe("false");
});

it("mode_error_is_shown_and_choice_reverts", async () => {
  invokeMock.mockRejectedValueOnce("Reviens au garage avant de changer de mode");
  setup();
  const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>("radio", { name });
  expect(radio(/Serveur en ligne/).checked).toBe(true);
  await act(async () => fireEvent.click(radio(/Seul/)));
  expect(invokeMock).toHaveBeenCalledWith("set_mode", { mode: "solo" });
  expect(await screen.findByText("Reviens au garage avant de changer de mode")).toBeTruthy();
  expect(radio(/Serveur en ligne/).checked).toBe(true);
});

it("server_url_needs_apply", async () => {
  invokeMock.mockResolvedValue(null);
  setup();
  fireEvent.change(screen.getByLabelText("Adresse du serveur"), { target: { value: "https://b" } });
  expect(invokeMock).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Appliquer" })));
  expect(invokeMock).toHaveBeenCalledWith("set_options", { recordLaps: true, debug: false, serverUrl: "https://b", siteUrl: "https://s" });
});

it("site_url_needs_apply", async () => {
  invokeMock.mockResolvedValue(null);
  setup();
  fireEvent.change(screen.getByLabelText("Adresse du site"), { target: { value: "https://b" } });
  expect(invokeMock).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Appliquer" })));
  expect(invokeMock).toHaveBeenCalledWith("set_options", { recordLaps: true, debug: false, serverUrl: "https://a", siteUrl: "https://b" });
});
