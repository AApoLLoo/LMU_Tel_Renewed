import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { emit, invokeMock } from "./test-utils";
import App from "./App";

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === "get_boot_state")
      return Promise.resolve({
        logged_in: true,
        team: ["fbt", "FBT 24h"],
        config: { team_id: "fbt", team_label: "FBT 24h", record_laps: false, debug: false, server_url: "x", username: "Max" },
        version: "0.1.0",
      });
    return Promise.resolve(null);
  });
});

it("goes back to the login screen when the session expires", async () => {
  render(<App />);
  expect(await screen.findByText(/FBT 24h/)).toBeTruthy();
  await act(async () => emit("auth-expired", null));
  expect(await screen.findByRole("button", { name: "Se connecter" })).toBeTruthy();
});

it("offers an update and shows why it cannot install while driving", async () => {
  const base = invokeMock.getMockImplementation()!;
  invokeMock.mockImplementation((cmd: string, args?: unknown) =>
    cmd === "install_update" ? Promise.reject("Mise à jour impossible pendant que tu roules") : base(cmd, args),
  );
  render(<App />);
  await screen.findByText(/FBT 24h/);
  await act(async () => emit("update-available", { version: "0.2.0" }));
  expect(screen.getByRole("button", { name: /Mise à jour 0.2.0/ })).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /Mise à jour 0.2.0/ })));
  expect(await screen.findByText("Mise à jour impossible pendant que tu roules")).toBeTruthy();
  expect(invokeMock).toHaveBeenCalledWith("install_update");
});
