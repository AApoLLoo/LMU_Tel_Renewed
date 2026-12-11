import { describe, expect, it } from "vitest";
import { formatAge, formatFuel, formatLapTime, formatPercent } from "./format";

describe("format", () => {
  it("lap time", () => {
    expect(formatLapTime(211.442)).toBe("3:31.442");
    expect(formatLapTime(59.5)).toBe("0:59.500");
    expect(formatLapTime(null)).toBe("—");
  });
  it("age", () => {
    expect(formatAge(200)).toBe("0,2 s");
    expect(formatAge(null)).toBe("—");
  });
  it("fuel", () => {
    expect(formatFuel(41.23)).toBe("41,2 L");
    expect(formatFuel(null)).toBe("—");
  });
  it("percent", () => {
    expect(formatPercent(0.634)).toBe("63 %");
    expect(formatPercent(null)).toBe("—");
  });
});
