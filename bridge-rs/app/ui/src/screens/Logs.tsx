import { Copy } from "lucide-react";
import { useState } from "react";
import Report from "./Report";
import type { Level } from "../bindings/Level";
import type { LogLine } from "../bindings/LogLine";

export const MAX_LINES = 500;

type Filter = "all" | "alerts" | "errors";
const FILTERS: [Filter, string][] = [
  ["all", "Tout"],
  ["alerts", "Alertes"],
  ["errors", "Erreurs"],
];
const SHOWN: Record<Filter, (l: Level) => boolean> = {
  all: () => true,
  alerts: (l) => l === "warn" || l === "error",
  errors: (l) => l === "error",
};
const LEVELS: Record<Level, string> = { info: "info", warn: "avertissement", error: "erreur", debug: "debug" };
const DOT: Record<Level, string> = { info: "bg-fg-3", warn: "bg-flag", error: "bg-neg", debug: "bg-us" };
const TEXT: Record<Level, string> = { info: "text-fg-1", warn: "text-flag", error: "text-neg", debug: "text-fg-2" };

const time = (ms: number) => (ms ? new Date(ms).toLocaleTimeString("fr-FR") : "");

export default function Logs({ lines }: { lines: LogLine[] }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [copied, setCopied] = useState(false);
  const shown = lines.slice(-MAX_LINES).filter((l) => SHOWN[filter](l.level));

  async function copy() {
    const text = shown.map((l) => `${time(l.at_ms)} [${LEVELS[l.level]}] ${l.text}`).join("\n");
    await navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <div className="seg">
          {FILTERS.map(([f, label]) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {label}
            </button>
          ))}
        </div>
        <button className="btn ml-auto h-8 px-3" onClick={copy}>
          <Copy size={16} strokeWidth={1.5} aria-hidden />
          {copied ? "Copié" : "Copier"}
        </button>
      </div>
      <Report />
      <ol className="min-h-0 flex-1 overflow-y-auto px-4 py-2 font-mono text-xs leading-6">
        {shown.length === 0 && <li className="text-fg-3">Aucune ligne.</li>}
        {shown.map((l, i) => (
          <li key={i} data-testid="log-line" className={`break-words ${TEXT[l.level]}`}>
            <span className="text-fg-3">{time(l.at_ms)} </span>
            <span className={`mr-1.5 inline-block h-2 w-2 rounded-full align-[1px] ${DOT[l.level]}`} role="img" aria-label={LEVELS[l.level]} />
            <span>{l.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
