import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { invokeMock } from "../test-utils";
import TeamPicker from "./TeamPicker";

beforeEach(() => invokeMock.mockReset());

it("finds the team just joined on the site", async () => {
  invokeMock.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "nmfs", myRole: "pilote" }]);
  render(<TeamPicker onChosen={() => {}} onLogout={() => {}} />);
  expect(await screen.findByText(/ne fait partie d'aucune équipe/)).toBeTruthy();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Actualiser" })));
  expect(await screen.findByText("nmfs")).toBeTruthy();
});

it("can be left: signing out, or back when a team is already set", async () => {
  invokeMock.mockResolvedValue([]);
  const [onLogout, onBack] = [vi.fn(), vi.fn()];
  const { rerender } = render(<TeamPicker onChosen={() => {}} onLogout={onLogout} />);
  await screen.findByText(/ne fait partie d'aucune équipe/);
  expect(screen.queryByRole("button", { name: "Retour" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Se déconnecter" }));
  expect(onLogout).toHaveBeenCalledOnce();
  rerender(<TeamPicker onChosen={() => {}} onLogout={onLogout} onBack={onBack} />);
  fireEvent.click(screen.getByRole("button", { name: "Retour" }));
  expect(onBack).toHaveBeenCalledOnce();
});
