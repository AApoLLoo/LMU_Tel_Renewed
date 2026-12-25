import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import type { ShareInfo } from "../bindings/ShareInfo";
import { invokeMock } from "../test-utils";
import Share from "./Share";

const closed: ShareInfo = { state: null, show_setup: false, offered: [], my_setups: [{ id: "Monza/course.svm", track: "Monza", name: "course" }], viewing: null };
const open: ShareInfo = {
  ...closed,
  state: {
    code: "NMFS-abc",
    peers: [
      { id: "p1", name: "Léa", link: "direct", rtt_ms: 18, setups: [{ id: "Spa/quali.svm", track: "Spa", name: "quali" }] },
      { id: "p2", name: "Tom", link: "connecting", rtt_ms: null, setups: [] },
    ],
  },
};

let refused: string | null;
let changed: number;
beforeEach(() => {
  refused = null;
  changed = 0;
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => (refused ? Promise.reject(refused) : Promise.resolve(cmd === "share_save_setup" ? "quali (Léa)" : null)));
});
const show = (info: ShareInfo, name = "Max") => render(<Share info={info} name={name} onChanged={() => changed++} />);
const click = (name: string | RegExp) => act(async () => fireEvent.click(screen.getByRole("button", { name })));

it("opens_a_share_with_my_name", async () => {
  show(closed);
  await click("Partager ma session");
  expect(invokeMock).toHaveBeenCalledWith("share_start", { name: "Max", code: null });
  expect(changed).toBe(1);
});

it("joins_with_a_code", async () => {
  show(closed);
  fireEvent.change(screen.getByLabelText("Code reçu d'un ami"), { target: { value: " NMFS-xyz " } });
  await click("Rejoindre");
  expect(invokeMock).toHaveBeenCalledWith("share_start", { name: "Max", code: "NMFS-xyz" });
});

it("needs_a_name", () => {
  show(closed, "");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Partager ma session" }).disabled).toBe(true);
});

it("shows_why_it_failed", async () => {
  refused = "Ce code n'est plus bon : demande le code actuel";
  show(closed);
  await click("Partager ma session");
  expect(screen.getByRole("alert").textContent).toBe(refused);
});

it("lists_friends_and_opens_their_dashboard", async () => {
  show(open);
  expect(screen.getByText("direct, 18 ms")).toBeTruthy();
  expect(screen.getByText("connexion…")).toBeTruthy();
  await click("Voir Léa");
  expect(invokeMock).toHaveBeenCalledWith("share_view", { friend: "p1" });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Voir Tom" }).disabled).toBe(true);
});

it("saves_a_friends_setup", async () => {
  show(open);
  await click("Enregistrer quali");
  expect(invokeMock).toHaveBeenCalledWith("share_save_setup", { friend: "p1", id: "Spa/quali.svm" });
  expect(screen.getByRole("status").textContent).toContain("quali (Léa)");
});

it("offers_my_setups_one_by_one", async () => {
  show(open);
  await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: /course/ })));
  expect(invokeMock).toHaveBeenCalledWith("share_options", { showSetup: false, offered: ["Monza/course.svm"] });
  await act(async () => fireEvent.click(screen.getByRole("checkbox", { name: /Montrer les réglages/ })));
  expect(invokeMock).toHaveBeenLastCalledWith("share_options", { showSetup: true, offered: [] });
});

it("leaves_the_share", async () => {
  show(open);
  await click("Quitter le partage");
  expect(invokeMock).toHaveBeenCalledWith("share_stop");
});
