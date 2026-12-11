export type Tone = "ok" | "wait" | "error";

const DOT: Record<Tone, string> = { ok: "bg-emerald-400", wait: "bg-amber-400", error: "bg-red-500" };
const WORD: Record<Tone, string> = { ok: "OK", wait: "en attente", error: "erreur" };

/** A status light: colour and text, never colour alone. */
export default function StatusRow({ label, tone, text }: { label: string; tone: Tone; text: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[tone]}`} role="img" aria-label={WORD[tone]} />
      <span className="w-16 shrink-0 text-xs uppercase tracking-wider text-zinc-400">{label}</span>
      <span className="text-sm">{text}</span>
    </div>
  );
}
