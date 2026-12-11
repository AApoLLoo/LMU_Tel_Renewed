import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { uiState } from "../test-utils";
import Race from "./Race";

it("shows who drives when another driver is active", () => {
  render(<Race state={uiState({ server: { kind: "presence_only" }, driver: { state: "idle", active_driver: "Léa", me_active: false } })} />);
  expect(screen.getByText(/Léa/)).toBeTruthy();
  expect(screen.getByText(/en attente \(un autre pilote roule\)/)).toBeTruthy();
});

it("shows live figures with status text, not only colours", () => {
  render(<Race state={uiState()} />);
  expect(screen.getByText("P3")).toBeTruthy();
  expect(screen.getByText("41,2 L")).toBeTruthy();
  expect(screen.getByText("3:31.442")).toBeTruthy();
  expect(screen.getByText(/dernier paquet il y a 0,2 s/)).toBeTruthy();
  expect(screen.getByText(/2 tours en attente d'envoi/)).toBeTruthy();
});
