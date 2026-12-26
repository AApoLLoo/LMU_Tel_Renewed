import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import type { Config } from "../bindings/Config";
import { invokeMock } from "../test-utils";
import Login from "./Login";

const config: Config = { mode: "online", team_id: null, team_label: null, username: null, record_laps: true, debug: false, relay: false, notify: true, server_url: "https://a", site_url: "https://s", share_name: "", hosting: false };

beforeEach(() => invokeMock.mockReset());

it("shows the server error and clears the password", async () => {
  invokeMock.mockRejectedValueOnce("Mauvais mot de passe");
  render(<Login config={config} onChanged={() => {}} onLoggedIn={() => {}} onSolo={() => {}} />);
  fireEvent.change(screen.getByLabelText("Pseudo"), { target: { value: "Max" } });
  const pw = screen.getByLabelText("Mot de passe") as HTMLInputElement;
  fireEvent.change(pw, { target: { value: "secret" } });
  fireEvent.click(screen.getByRole("button", { name: "Se connecter" }));
  expect(await screen.findByText("Mauvais mot de passe")).toBeTruthy();
  expect(pw.value).toBe("");
  expect(invokeMock).toHaveBeenCalledWith("login", { username: "Max", password: "secret" });
});
