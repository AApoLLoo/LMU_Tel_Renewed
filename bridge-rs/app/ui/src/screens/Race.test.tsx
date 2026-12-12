import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { uiState } from "../test-utils";
import Race from "./Race";

const noop = () => {};

it("shows who drives when another driver is active", () => {
  render(<Race onRelogin={noop} state={uiState({ server: { kind: "presence_only" }, driver: { state: "idle", active_driver: "Léa", me_active: false } })} />);
  expect(screen.getByText(/Léa roule, tu es en attente/)).toBeTruthy();
});

it("shows live figures with status text, not only colours", () => {
  render(<Race onRelogin={noop} state={uiState()} />);
  expect(screen.getByText("Tout passe, l'équipe te voit")).toBeTruthy();
  expect(screen.getByText("P3")).toBeTruthy();
  expect(screen.getByText("41,2 L")).toBeTruthy();
  expect(screen.getByText("3:31.442")).toBeTruthy();
  expect(screen.getByText("0,2 s")).toBeTruthy();
  expect(screen.getByText(/2 en attente/)).toBeTruthy();
});

it("shows kept laps when the server is cut", () => {
  render(<Race onRelogin={noop} state={uiState({ server: { kind: "retrying", in_s: 4 }, laps_pending: 3 })} />);
  expect(screen.getByText(/3 tours gardés sur ce PC/)).toBeTruthy();
});

it("offers to log in again when the session expired", () => {
  const onRelogin = vi.fn();
  render(<Race onRelogin={onRelogin} state={uiState({ server: { kind: "unauthorized" } })} />);
  fireEvent.click(screen.getByRole("button", { name: "Se reconnecter" }));
  expect(onRelogin).toHaveBeenCalledTimes(1);
});
