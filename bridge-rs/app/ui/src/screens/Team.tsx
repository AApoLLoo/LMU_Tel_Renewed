import { ChevronLeft, Copy } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../api";
import type { Pc } from "../bindings/Pc";
import type { TeamInfo } from "../bindings/TeamInfo";

type Props = {
  info: TeamInfo;
  name: string;
  /** The race began or ended. */
  onMoved: (inRace: boolean) => void;
  onBack: () => void;
};

const CARD = "rounded-[14px] border border-line bg-ink-card";

const linkText = (pc: Pc) =>
  pc.link === "direct" ? (pc.rtt_ms == null ? "direct" : `direct, ${pc.rtt_ms} ms`) : pc.link === "not_direct" ? "pas de liaison directe, nouvel essai…" : "absent, reconnexion dès son retour";

/** The team race: open one, join one, then who is in it. */
export default function Team({ info, name: known, onMoved, onBack }: Props) {
  const [name, setName] = useState(known);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"open" | "join" | "last" | "leave" | null>(null);
  const [asking, setAsking] = useState<"leave" | "code" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, done?: string) {
    setError(null);
    setNote(null);
    setAsking(null);
    try {
      await action();
      if (done) setNote(done);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }
  async function move(kind: NonNullable<typeof busy>, action: () => Promise<unknown>) {
    setBusy(kind);
    const ok = await run(action);
    setBusy(null);
    if (ok) onMoved(kind !== "leave");
  }

  const messages = (
    <>
      {error && (
        <p role="alert" className="rounded-[9px] border border-neg/30 bg-neg/12 px-3 py-2 text-xs">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="px-1 text-xs text-pos">
          {note}
        </p>
      )}
    </>
  );

  if (!info.state) {
    const ready = name.trim() !== "" && !busy;
    return (
      <div className="flex min-h-full flex-col">
        <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-2">
          <button className="icon-btn" aria-label="Retour" onClick={onBack}>
            <ChevronLeft size={16} strokeWidth={1.5} aria-hidden />
          </button>
          <h2 className="font-semibold">Course en équipe</h2>
        </div>
        <div className="flex flex-1 flex-col gap-4 p-4">
          <p className="text-fg-2">Toute l'équipe suit la même course : direct, stratégie, chat et tours. Un des PC héberge, les autres s'y relient directement.</p>
          <label className="field">
            Ton nom de pilote
            <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="btn-primary" disabled={!ready} onClick={() => move("open", () => api.teamOpen(name.trim()))}>
            {busy === "open" ? "Ouverture…" : "Ouvrir une course sur ce PC"}
          </button>
          <form
            className="flex flex-col gap-3 border-t border-line pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              move("join", () => api.teamJoin(name.trim(), code.trim()));
            }}
          >
            {info.last_host && (
              <button type="button" className="btn" disabled={!ready} onClick={() => move("last", () => api.teamJoin(name.trim(), null))}>
                {busy === "last" ? "Connexion…" : `Rejoindre la course de ${info.last_host}`}
              </button>
            )}
            <label className="field">
              Code de l'équipe
              <input value={code} spellCheck={false} autoComplete="off" onChange={(e) => setCode(e.target.value)} placeholder="EQUIPE-…" />
            </label>
            <button className="btn" disabled={!ready || code.trim() === ""}>
              {busy === "join" ? "Connexion…" : "Rejoindre"}
            </button>
          </form>
          {messages}
          <p className="mt-auto text-xs text-fg-3">
            Le PC qui ouvre la course doit rester allumé, avec l'appli ouverte : les données sont chez lui. Pour vous trouver, vos PC passent par un point de rendez-vous public, qui voit vos adresses IP. Si la liaison directe se coupe, des
            données chiffrées peuvent y passer quelques secondes ; il ne peut pas les lire.
          </p>
        </div>
      </div>
    );
  }

  const { state } = info;
  const leave = state.hosting ? "Terminer la course" : "Quitter la course";
  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      {state.problem && (
        <p role="alert" className="rounded-[9px] border border-neg/30 bg-neg/12 px-3 py-2 text-xs">
          {state.problem}
        </p>
      )}
      <section>
        <h2 className="mb-2 ml-1 text-xs text-fg-3">Code à envoyer à l'équipe</h2>
        {state.code ? (
          <div className="flex gap-2">
            <input readOnly aria-label="Code de l'équipe" className="font-mono text-xs" value={state.code} onFocus={(e) => e.target.select()} />
            <button className="btn h-10 shrink-0" onClick={() => run(() => navigator.clipboard.writeText(state.code), "Code copié")}>
              <Copy size={16} strokeWidth={1.5} aria-hidden />
              Copier
            </button>
          </div>
        ) : (
          <p className="ml-1 text-fg-2">Connexion à Internet… La course marche déjà sur ce PC.</p>
        )}
        <p className="mt-2 ml-1 text-xs text-fg-3">Il sert pour toutes les courses ouvertes sur ce PC. Qui l'a peut tout voir et modifier la stratégie.</p>
        {state.hosting && (
          <button className="btn mt-2 h-8 px-3" onClick={() => (asking === "code" ? run(api.teamNewCode, "Nouveau code prêt : envoie-le à l'équipe") : setAsking("code"))}>
            {asking === "code" ? "Confirmer : tous devront coller le nouveau" : "Changer le code"}
          </button>
        )}
      </section>

      {messages}

      <section>
        <h2 className="mb-2 ml-1 text-xs text-fg-3">{state.hosting ? "PC reliés à celui-ci" : "Hôte de la course"}</h2>
        <div className={`divide-y divide-line ${CARD}`}>
          {state.pcs.length === 0 && <p className="p-4 text-fg-2">Personne pour l'instant. L'équipe colle le code dans Réglages, « Course en équipe ».</p>}
          {state.pcs.map((pc) => (
            <div key={pc.id} className="flex items-center gap-3 px-4 py-3">
              <span className={`h-2 w-2 shrink-0 rounded-full ${pc.link === "direct" ? "bg-pos" : "bg-fg-3"}`} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{pc.name}</span>
                <span className="block font-mono text-xs text-fg-3">{linkText(pc)}</span>
              </span>
            </div>
          ))}
        </div>
        {state.hosting && <p className="mt-2 ml-1 text-xs text-fg-3">Garde ce PC allumé et l'appli ouverte jusqu'à la fin. S'il s'arrête, l'équipe attend son retour ; les tours de chacun sont gardés et envoyés ensuite.</p>}
      </section>

      <div className="mt-auto flex flex-col gap-2">
        {asking === "leave" && <p className="text-xs text-fg-2">{state.hosting ? "La course s'arrête pour toute l'équipe. Les données restent sur ce PC." : "Tu pourras la rejoindre à nouveau sans le code."}</p>}
        <button className="btn" disabled={busy !== null} onClick={() => (asking === "leave" ? move("leave", api.teamLeave) : setAsking("leave"))}>
          {asking === "leave" ? `Confirmer : ${leave.toLowerCase()}` : leave}
        </button>
      </div>
    </div>
  );
}
