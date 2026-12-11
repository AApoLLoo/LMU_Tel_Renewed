import { act, render, screen } from "@testing-library/react";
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
