const DASH = "—";
const fr1 = (n: number) => n.toFixed(1).replace(".", ",");

/** 211.442 → "3:31.442" */
export function formatLapTime(s: number | null): string {
  if (s == null || !Number.isFinite(s) || s <= 0) return DASH;
  const ms = Math.round(s * 1000);
  const min = Math.floor(ms / 60000);
  const rest = (ms % 60000) / 1000;
  return `${min}:${rest.toFixed(3).padStart(6, "0")}`;
}

/** 200 → "0,2 s" */
export function formatAge(ms: number | null): string {
  return ms == null ? DASH : `${fr1(ms / 1000)} s`;
}

/** 41.23 → "41,2 L" */
export function formatFuel(l: number | null): string {
  return l == null ? DASH : `${fr1(l)} L`;
}

/** 0.634 → "63 %" */
export function formatPercent(f: number | null): string {
  return f == null ? DASH : `${Math.round(f * 100)} %`;
}
