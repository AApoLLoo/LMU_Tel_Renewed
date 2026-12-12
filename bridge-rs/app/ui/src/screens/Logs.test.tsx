import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { LogLine } from "../bindings/LogLine";
import Logs, { MAX_LINES } from "./Logs";

const lines: LogLine[] = Array.from({ length: 600 }, (_, i) => ({
  at_ms: i,
  level: i % 100 === 0 ? "error" : "info",
  text: `ligne ${i}`,
}));

it("keeps the last 500 lines and filters errors", () => {
  render(<Logs lines={lines} />);
  expect(MAX_LINES).toBe(500);
  expect(screen.getAllByTestId("log-line")).toHaveLength(500);
  expect(screen.queryByText("ligne 0")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Erreurs" }));
  expect(screen.getAllByTestId("log-line")).toHaveLength(5);
});

it("alerts_filter_shows_warn_and_error", () => {
  const mixed: LogLine[] = (["info", "warn", "error", "debug"] as const).map((level, i) => ({ at_ms: i + 1, level, text: level }));
  render(<Logs lines={mixed} />);
  fireEvent.click(screen.getByRole("button", { name: "Alertes" }));
  expect(screen.getAllByTestId("log-line")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Erreurs" }));
  expect(screen.getAllByTestId("log-line")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Tout" }));
  expect(screen.getAllByTestId("log-line")).toHaveLength(4);
});
