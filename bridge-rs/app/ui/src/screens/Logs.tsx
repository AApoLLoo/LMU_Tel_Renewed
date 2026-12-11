import { useState } from "react";
import type { Level } from "../bindings/Level";
import type { LogLine } from "../bindings/LogLine";

export const MAX_LINES = 500;

const LEVELS: Record<Level, string> = { info: "info", warn: "avertissement", error: "erreur", debug: "debug" };
const COLOR: Record<Level, string> = { info: "text-zinc-300", warn: "text-amber-300", error: "text-red-400", debug: "text-sky-300" };

const time = (ms: number) => (ms ? new Date(ms).toLocaleTimeString("fr-FR") : "");

export default function Logs({ lines }: { lines: LogLine[] }) {
  const [level, setLevel] = useState<Level | "all">("all");
  const [copied, setCopied] = useState(false);
  const shown = lines.slice(-MAX_LINES).filter((l) => level === "all" || l.level === level);

  async function copy() {
    const text = shown.map((l) => `${time(l.at_ms)} [${LEVELS[l.level]}] ${l.text}`).join("\n");
    await navigator.clipboard?.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2">
        <label className="flex items-center gap-2 text-xs text-zinc-400">
          Niveau
          <select className="input py-1" value={level} onChange={(e) => setLevel(e.target.value as Level | "all")}>
            <option value="all">tous</option>
            {(Object.keys(LEVELS) as Level[]).map((l) => (
              <option key={l} value={l}>
                {LEVELS[l]}
              </option>
            ))}
          </select>
        </label>
        <button className="btn ml-auto" onClick={copy}>
          {copied ? "Copié" : "Copier"}
        </button>
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto px-4 py-2 font-mono text-[11px] leading-relaxed">
        {shown.length === 0 && <li className="text-zinc-500">Aucune ligne.</li>}
        {shown.map((l, i) => (
          <li key={i} data-testid="log-line" className={`break-words ${COLOR[l.level]}`}>
            <span className="text-zinc-500">{time(l.at_ms)} </span>
            <span>{l.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
