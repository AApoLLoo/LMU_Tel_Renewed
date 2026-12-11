import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { LogLine } from "../bindings/LogLine";
import Logs, { MAX_LINES } from "./Logs";

const lines: LogLine[] = Array.from({ length: 600 }, (_, i) => ({
  at_ms: i,
  level: i % 100 === 0 ? "error" : "info",
  text: `ligne ${i}`,
}));

it("keeps the last 500 lines and filters by level", () => {
  render(<Logs lines={lines} />);
  expect(MAX_LINES).toBe(500);
  expect(screen.getAllByTestId("log-line")).toHaveLength(500);
  expect(screen.queryByText("ligne 0")).toBeNull();
  fireEvent.change(screen.getByLabelText("Niveau"), { target: { value: "error" } });
  expect(screen.getAllByTestId("log-line")).toHaveLength(5);
});
