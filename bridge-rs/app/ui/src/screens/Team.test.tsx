import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import type { TeamInfo } from "../bindings/TeamInfo";
import type { TeamLink } from "../bindings/TeamLink";
import { invokeMock } from "../test-utils";
import Team from "./Team";

const outside: TeamInfo = { state: null, last_host: null, has_copy: false, old_copies: [] };
const link: TeamLink = {
  role: "host",
  code: "EQUIPE-abc",
  takeover: "ready",
  problem: null,
  other: null,
  newer: null,
  stopped_at: null,
  pcs: [
    { id: "a", name: "Léa", link: "direct", rtt_ms: 18, hosting: false },
    { id: "b", name: "Tom", link: "connecting", rtt_ms: null, hosting: false },
  ],
};
const inside = (changes: Partial<TeamLink> = {}): TeamInfo => ({ ...outside, state: { ...link, ...changes } });
const hosted = [{ id: "h", name: "Max", link: "direct" as const, rtt_ms: 12, hosting: true }];

let refused: string | null;
let moved: boolean[];
beforeEach(() => {
  refused = null;
  moved = [];
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => (refused ? Promise.reject(refused) : Promise.resolve(cmd === "team_join" ? true : null)));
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
  expect(invokeMock).toHaveBeenCalledWith("team_join", { name: "Max", code: "EQUIPE-xyz", replace: false });
  await click("Rejoindre la course de Léa");
  expect(invokeMock).toHaveBeenCalledWith("team_join", { name: "Max", code: null, replace: false });
});

/** This PC's copy holds something that the race has not. */
it("asks_before_putting_a_copy_aside", async () => {
  show({ ...outside, last_host: "Léa" });
  invokeMock.mockImplementation((_: string, args: { replace?: boolean }) => Promise.resolve(args.replace));
  await click("Rejoindre la course de Léa");
  expect(moved).toEqual([]);
  expect(screen.getByRole("alert").textContent).toContain("gardée à part");
  await click("Garder ma copie à part et rejoindre");
  expect(invokeMock).toHaveBeenLastCalledWith("team_join", { name: "Max", code: null, replace: true });
  expect(moved).toEqual([true]);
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
  show(inside());
  expect(screen.getByLabelText<HTMLInputElement>("Code de l'équipe").value).toBe("EQUIPE-abc");
  expect(screen.getByText("direct, 18 ms")).toBeTruthy();
  expect(screen.getByText(/absent/)).toBeTruthy();
  cleanup();
  show(inside({ pcs: [{ id: "a", name: "Léa", link: "relayed", rtt_ms: 64, hosting: false }] }));
  expect(screen.getByText("par relais, 64 ms")).toBeTruthy();
});

/** Both stop something for everybody: never on one click. */
it("asks_before_ending_or_changing_the_code", async () => {
  show(inside());
  await click("Changer le code");
  await click("Terminer la course");
  expect(invokeMock).not.toHaveBeenCalled();
  await click(/Confirmer : terminer/);
  expect(invokeMock).toHaveBeenCalledWith("team_end");
  expect(moved).toEqual([]);
  await click("Changer le code");
  await click(/Confirmer : tous/);
  expect(invokeMock).toHaveBeenLastCalledWith("team_new_code");
});

it("a_host_may_leave_without_ending", async () => {
  show(inside());
  await click("Quitter la course");
  expect(screen.getByText(/Un autre PC prend le relais/)).toBeTruthy();
  await click(/Confirmer : quitter/);
  expect(invokeMock).toHaveBeenCalledWith("team_leave");
  expect(moved).toEqual([false]);
});

it("says_whether_another_pc_can_take_over", () => {
  show(inside()).unmount();
  const text = (takeover: TeamLink["takeover"]) => {
    const { container, unmount } = show(inside({ takeover }));
    const found = container.textContent;
    unmount();
    return found;
  };
  expect(text("ready")).toContain("Reprise automatique prête");
  expect(text("too_few")).toContain("il faut trois PC");
  expect(text("preparing")).toContain("reçoit sa copie");
  expect(text("not_linked")).toContain("pas entre eux");
});

it("a_member_sees_the_host_and_cannot_decide_for_it", () => {
  show(inside({ role: "member", pcs: hosted }));
  expect(screen.getByText("Max héberge la course")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Changer le code" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Terminer la course" })).toBeNull();
  expect(screen.getByRole("button", { name: "Quitter la course" })).toBeTruthy();
});

it("a_member_without_a_host_goes_on_from_its_copy", async () => {
  show(inside({ role: "stuck", takeover: null, newer: "Tom" }));
  expect(screen.getByText(/La copie de Tom va plus loin/)).toBeTruthy();
  await click("Repartir de ma copie");
  expect(invokeMock).not.toHaveBeenCalled();
  await click(/Confirmer : repartir/);
  expect(invokeMock).toHaveBeenCalledWith("team_restart");
});

it("a_copy_that_differs_is_a_choice", async () => {
  show(inside({ other: { id: "x", name: "Léa" } }));
  await click("Suivre la course de Léa");
  expect(invokeMock).not.toHaveBeenCalled();
  await click(/Confirmer : suivre/);
  expect(invokeMock).toHaveBeenCalledWith("team_follow", { id: "x" });
});

it("shows_why_there_is_no_host", () => {
  show(inside({ role: "searching", problem: "Ce code n'est plus bon : demande le code actuel" }));
  expect(screen.getByRole("alert").textContent).toContain("Ce code n'est plus bon");
});

it("a_race_that_is_over_is_read", async () => {
  show(inside({ role: "ended", code: "", takeover: null, stopped_at: new Date(2026, 11, 25, 14, 32).getTime() }));
  expect(screen.getByText(/Copie arrêtée le 25\/12.* 14:32/)).toBeTruthy();
  expect(screen.queryByLabelText("Code de l'équipe")).toBeNull();
  await click("Revenir au mode Seul");
  expect(invokeMock).toHaveBeenCalledWith("team_leave");
  expect(moved).toEqual([false]);
});

it("opens_a_copy_to_read", async () => {
  show({ ...outside, has_copy: true, old_copies: ["2026-12-20 21h04"] });
  await click("Consulter la dernière course");
  expect(invokeMock).toHaveBeenCalledWith("team_read", { copy: null });
  await click("Copie du 2026-12-20 21h04");
  expect(invokeMock).toHaveBeenCalledWith("team_read", { copy: "2026-12-20 21h04" });
  expect(moved).toEqual([true, true]);
});
