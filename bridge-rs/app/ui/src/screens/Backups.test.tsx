import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { invokeMock } from "../test-utils";
import Backups from "./Backups";
import Report from "./Report";

const all = [
  { name: "2026-12-27 08h00m00, version 0.2.0", bytes: 21_475_328 },
  { name: "2026-12-26 13h05m00, avant un retour", bytes: 1_300_000_000 },
];
beforeEach(() => void invokeMock.mockReset());
const click = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

it("goes_back_only_once_confirmed", async () => {
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "get_backups" ? all : cmd === "remove_backup" ? all.slice(0, 1) : null));
  render(<Backups />);
  expect(await screen.findByText("21 Mo")).toBeTruthy();
  expect(screen.getByText("1,3 Go")).toBeTruthy();
  await click(/Revenir à la sauvegarde 2026-12-27/);
  expect(invokeMock).toHaveBeenCalledTimes(1);
  await click("Annuler");
  await click(/Revenir à la sauvegarde 2026-12-27/);
  await click("Revenir");
  expect(invokeMock).toHaveBeenLastCalledWith("restore_backup", { name: all[0].name });
  await click(/Effacer la sauvegarde 2026-12-26/);
  await click("Effacer");
  expect(invokeMock).toHaveBeenLastCalledWith("remove_backup", { name: all[1].name });
  expect(screen.queryByText("1,3 Go")).toBeNull();
});

it("a_refusal_is_said", async () => {
  invokeMock.mockImplementation((cmd: string) => (cmd === "get_backups" ? Promise.resolve(all) : Promise.reject("Termine ou quitte d'abord la course en équipe")));
  render(<Backups />);
  await screen.findByText("21 Mo");
  await click(/Revenir à la sauvegarde 2026-12-27/);
  await click("Revenir");
  expect(screen.getByRole("alert").textContent).toContain("Termine ou quitte");
});

it("a_report_says_where_it_is", async () => {
  invokeMock.mockResolvedValueOnce("NMFS rapport 2026.txt").mockRejectedValueOnce("Bureau introuvable");
  render(<Report />);
  await click("Rapport de panne");
  expect(screen.getByRole("status").textContent).toContain("« NMFS rapport 2026.txt »");
  await click("Rapport de panne");
  expect(screen.getByRole("status").textContent).toBe("Bureau introuvable");
});
