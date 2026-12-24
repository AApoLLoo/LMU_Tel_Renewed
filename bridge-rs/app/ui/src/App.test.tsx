import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { emit, invokeMock, uiState } from "./test-utils";
import App from "./App";

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "get_boot_state")
      return Promise.resolve({
        logged_in: true,
        team: ["fbt", "FBT 24h"],
        config: { team_id: "fbt", team_label: "FBT 24h", record_laps: false, debug: false, server_url: "x", site_url: "y", username: "Max" },
        version: "0.1.0",
      });
    return Promise.resolve(null);
  });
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
  expect(screen.getByText(/FBT 24h/)).toBeTruthy();
  await click("Replier");
  expect(lastPanel()).toEqual({ open: false });
});

it("reloads_the_site", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Recharger le site");
  expect(invokeMock).toHaveBeenCalledWith("reload_site");
});

it("opens_the_column_when_the_session_expires", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await act(async () => emit("auth-expired", null));
  expect(await screen.findByRole("button", { name: "Se connecter" })).toBeTruthy();
  expect(lastPanel()).toEqual({ open: true });
  expect(screen.queryByRole("button", { name: "Replier" })).toBeNull();
});

it("goes back to the login screen when the session expires", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Bridge" });
  await click("Bridge");
  expect(await screen.findByText(/FBT 24h/)).toBeTruthy();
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
