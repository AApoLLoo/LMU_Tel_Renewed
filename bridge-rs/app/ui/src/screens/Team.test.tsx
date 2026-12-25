import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import type { TeamInfo } from "../bindings/TeamInfo";
import { invokeMock } from "../test-utils";
import Team from "./Team";

const outside: TeamInfo = { state: null, last_host: null };
const hosting: TeamInfo = {
  last_host: null,
  state: {
    hosting: true,
    code: "EQUIPE-abc",
    problem: null,
    pcs: [
      { id: "a", name: "Léa", link: "direct", rtt_ms: 18 },
      { id: "b", name: "Tom", link: "connecting", rtt_ms: null },
    ],
  },
};
const member: TeamInfo = { last_host: "Max", state: { hosting: false, code: "EQUIPE-abc", problem: "L'hôte a terminé la course", pcs: [{ id: "h", name: "Max", link: "connecting", rtt_ms: null }] } };

let refused: string | null;
let moved: boolean[];
beforeEach(() => {
  refused = null;
  moved = [];
  invokeMock.mockReset();
  invokeMock.mockImplementation(() => (refused ? Promise.reject(refused) : Promise.resolve(null)));
});
const show = (info: TeamInfo, name = "Max") => render(<Team info={info} name={name} onMoved={(r) => moved.push(r)} onBack={() => {}} />);
const click = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

it("opens_a_race", async () => {
  show(outside);
  expect(screen.queryByRole("button", { name: /Rejoindre la course/ })).toBeNull();
  await click("Ouvrir une course sur ce PC");
  expect(invokeMock).toHaveBeenCalledWith("team_open", { name: "Max" });
  expect(moved).toEqual([true]);
});

it("joins_with_a_code_or_the_last_race", async () => {
  show({ ...outside, last_host: "Léa" });
  fireEvent.change(screen.getByLabelText("Code de l'équipe"), { target: { value: " EQUIPE-xyz " } });
  await click("Rejoindre");
  expect(invokeMock).toHaveBeenCalledWith("team_join", { name: "Max", code: "EQUIPE-xyz" });
  await click("Rejoindre la course de Léa");
  expect(invokeMock).toHaveBeenCalledWith("team_join", { name: "Max", code: null });
});

it("needs_a_name", () => {
  show(outside, " ");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Ouvrir une course sur ce PC" }).disabled).toBe(true);
});

it("says_why_joining_failed", async () => {
  refused = "Ce nom est déjà pris dans l'équipe : choisis-en un autre";
  show(outside);
  await click("Ouvrir une course sur ce PC");
  expect(screen.getByRole("alert").textContent).toBe(refused);
  expect(moved).toEqual([]);
});

it("lists_the_team_at_the_host", () => {
  show(hosting);
  expect(screen.getByLabelText<HTMLInputElement>("Code de l'équipe").value).toBe("EQUIPE-abc");
  expect(screen.getByText("direct, 18 ms")).toBeTruthy();
  expect(screen.getByText(/absent/)).toBeTruthy();
});

/** Both stop something for everybody: never on one click. */
it("asks_before_ending_or_changing_the_code", async () => {
  show(hosting);
  await click("Changer le code");
  await click("Terminer la course");
  expect(invokeMock).not.toHaveBeenCalled();
  await click(/Confirmer : terminer/);
  expect(invokeMock).toHaveBeenCalledWith("team_leave");
  expect(moved).toEqual([false]);
  await click("Changer le code");
  await click(/Confirmer : tous/);
  expect(invokeMock).toHaveBeenLastCalledWith("team_new_code");
});

it("a_member_sees_why_the_host_is_gone", () => {
  show(member);
  expect(screen.getByRole("alert").textContent).toBe("L'hôte a terminé la course");
  expect(screen.queryByRole("button", { name: "Changer le code" })).toBeNull();
  expect(screen.getByRole("button", { name: "Quitter la course" })).toBeTruthy();
});
