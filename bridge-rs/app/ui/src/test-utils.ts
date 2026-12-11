import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import type { UiState } from "./bindings/UiState";

type Handler = (e: { payload: unknown }) => void;
export const handlers: Record<string, Handler[]> = {};
export const invokeMock = vi.fn();

afterEach(cleanup);

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, h: Handler) => {
    (handlers[name] ??= []).push(h);
    return Promise.resolve(() => {
      handlers[name] = handlers[name].filter((x) => x !== h);
    });
  },
}));

export function emit(name: string, payload: unknown) {
  for (const h of handlers[name] ?? []) h({ payload });
}

export function uiState(over: Partial<UiState> = {}): UiState {
  return {
    game: "on_track",
    server: { kind: "connected" },
    driver: { state: "driving", active_driver: "Max", me_active: true },
    position: 3,
    class_position: 1,
    class_name: "HY",
    lap: 47,
    stint_laps: 12,
    fuel_l: 41.2,
    ve_fraction: 0.63,
    last_lap_time: 211.442,
    last_lap_fuel: 2.9,
    track: "Le Mans",
    session: "race",
    record_laps: true,
    laps_pending: 2,
    last_packet_age_ms: 200,
    ...over,
  };
}
