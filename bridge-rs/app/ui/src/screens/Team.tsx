import { ChevronLeft, Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import { api, errorText } from "../api";
import type { Pc } from "../bindings/Pc";
import type { Takeover } from "../bindings/Takeover";
import type { TeamInfo } from "../bindings/TeamInfo";

type Props = {
  info: TeamInfo;
  name: string;
  /** This PC entered a race or opened a copy, or left it. */
  onMoved: (inRace: boolean) => void;
  onBack: () => void;
};

type Ask = "leave" | "end" | "code" | "restart" | "follow";

const CARD = "rounded-[14px] border border-line bg-ink-card";
const ALERT = "rounded-[9px] border border-neg/30 bg-neg/12 px-3 py-2 text-xs";

const linked = (pc: Pc) => pc.link === "direct" || pc.link === "relayed";
const linkText = (pc: Pc) =>
  linked(pc) ? [pc.link === "direct" ? "direct" : "par relais", pc.rtt_ms != null && `${pc.rtt_ms} ms`].filter(Boolean).join(", ") : pc.link === "not_direct" ? "pas de liaison directe, nouvel essai…" : "absent, reconnexion dès son retour";

const TAKEOVER: Record<Takeover, string> = {
  ready: "Reprise automatique prête : si l'hôte s'arrête, un autre PC héberge à sa place en quelques secondes.",
  too_few: "Reprise automatique inactive : il faut trois PC dans la course. À deux, si l'hôte s'arrête, l'autre peut repartir de sa copie.",
  preparing: "Reprise automatique en préparation : un PC reçoit sa copie de la course.",
  not_linked: "Reprise automatique inactive : vos PC joignent l'hôte, mais pas entre eux.",
};

const dateText = (ms: number) => new Date(ms).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** The team race: open one, join one, then who is in it. */
export default function Team({ info, name: known, onMoved, onBack }: Props) {
  const [name, setName] = useState(known);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** The race to join once the driver agrees to put this PC's copy aside. */
  const [differs, setDiffers] = useState<{ code: string | null } | null>(null);

  async function run(kind: string, action: () => Promise<unknown>, done?: string) {
    setError(null);
    setNote(null);
    setAsking(null);
    setBusy(kind);
    try {
      await action();
      if (done) setNote(done);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  }
  async function move(kind: string, action: () => Promise<unknown>, inRace: boolean) {
    if (await run(kind, action)) onMoved(inRace);
  }
  async function join(kind: string, code: string | null, replace = false) {
    let joined = false;
    setDiffers(null);
    const ok = await run(kind, async () => {
      joined = await api.teamJoin(name.trim(), code, replace);
    });
    if (joined) onMoved(true);
    else if (ok) setDiffers({ code });
  }
  /** Asks once more before what cannot be undone. */
  const confirm = (what: Ask, label: string, sure: string, action: () => void, className = "btn") => (
    <button className={className} disabled={busy !== null} onClick={() => (asking === what ? action() : setAsking(what))}>
      {asking === what ? `Confirmer : ${sure}` : label}
    </button>
  );

  const messages = (
    <>
      {error && (
        <p role="alert" className={ALERT}>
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
          <button className="btn-primary" disabled={!ready} onClick={() => move("open", () => api.teamOpen(name.trim()), true)}>
            {busy === "open" ? "Ouverture…" : "Ouvrir une course sur ce PC"}
          </button>
          <form
            className="flex flex-col gap-3 border-t border-line pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              join("join", code.trim());
            }}
          >
            {info.last_host !== null && (
              <button type="button" className="btn" disabled={!ready} onClick={() => join("last", null)}>
                {busy === "last" ? "Connexion…" : info.last_host ? `Rejoindre la course de ${info.last_host}` : "Rejoindre la dernière course"}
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
          {differs && (
            <section role="alert" className={`flex flex-col gap-2 ${ALERT}`}>
              <p>La copie de ce PC contient des données que cette course n'a pas. Elle sera gardée à part, et tu pourras la consulter ici.</p>
              <button className="btn" disabled={!ready} onClick={() => join("join", differs.code, true)}>
                Garder ma copie à part et rejoindre
              </button>
            </section>
          )}
          {messages}
          {info.has_copy && (
            <section className="flex flex-col gap-2 border-t border-line pt-4">
              <button className="btn" disabled={busy !== null} onClick={() => move("read", () => api.teamRead(null), true)}>
                Consulter la dernière course
              </button>
              {info.old_copies.length > 0 && <h3 className="mt-1 ml-1 text-xs text-fg-3">Copies gardées à part</h3>}
              {info.old_copies.map((copy) => (
                <button key={copy} className="btn" disabled={busy !== null} onClick={() => move("read", () => api.teamRead(copy), true)}>
                  Copie du {copy}
                </button>
              ))}
            </section>
          )}
          <p className="mt-auto text-xs text-fg-3">
            Chaque PC garde une copie complète de la course. Pour vous trouver, vos PC passent par un point de rendez-vous public, qui voit vos adresses IP. Si la liaison directe se coupe, des données chiffrées peuvent y passer quelques secondes ;
            il ne peut pas les lire.
          </p>
        </div>
      </div>
    );
  }

  const { state } = info;
  if (state.role === "ended") {
    return (
      <div className="flex min-h-full flex-col gap-4 p-4">
        <section className={`p-4 ${CARD}`}>
          <h2 className="font-medium">Course en lecture seule</h2>
          <p className="mt-1 text-fg-2">Tu lis la copie de ce PC : rien ne peut y être changé, et rien n'est enregistré.</p>
          {state.stopped_at !== null && <p className="mt-2 text-fg-2">Copie arrêtée le {dateText(state.stopped_at)} : si la course a continué après, la suite n'est pas sur ce PC.</p>}
        </section>
        {messages}
        <button className="btn mt-auto" disabled={busy !== null} onClick={() => move("leave", api.teamLeave, false)}>
          Revenir au mode Seul
        </button>
      </div>
    );
  }

  const host = state.role === "host";
  const { other } = state;
  const hostName = state.pcs.find((pc) => pc.hosting)?.name ?? "Un autre PC";
  const title = { host: "Ce PC héberge la course", member: `${hostName} héberge la course`, searching: "Recherche de l'hôte…", stuck: "La course n'a plus d'hôte" }[state.role];
  const leaving = !host
    ? "Tu pourras la rejoindre à nouveau sans le code."
    : state.takeover === "ready"
      ? "Un autre PC prend le relais. Tu pourras revenir sans le code."
      : state.pcs.length > 0
        ? "Aucun autre PC ne peut prendre le relais tout seul : l'équipe attendra ton retour, ou repartira d'une de ses copies."
        : "Personne d'autre n'est dans la course. Les données restent sur ce PC.";
  const hint = (what: Ask, text: ReactNode) => asking === what && <p className="text-xs text-fg-2">{text}</p>;
  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      {state.problem && (
        <p role="alert" className={ALERT}>
          {state.problem}
        </p>
      )}
      <section className={`flex flex-col gap-2 p-4 ${CARD}`}>
        <h2 className="font-medium">{title}</h2>
        {state.takeover && <p className="text-xs text-fg-2">{TAKEOVER[state.takeover]}</p>}
        {state.role === "stuck" && (
          <>
            <p className="text-xs text-fg-2">Elle reprend dès que les PC manquants reviennent. S'ils ne reviennent pas, un seul d'entre vous repart de sa copie, et les autres le suivent.</p>
            {state.newer && <p className="text-xs text-fg-2">La copie de {state.newer} va plus loin que la tienne : c'est à ce PC de repartir.</p>}
            {hint("restart", "Ce que l'hôte a reçu juste avant de s'arrêter peut manquer.")}
            {confirm("restart", "Repartir de ma copie", "repartir de ma copie", () => run("restart", api.teamRestart))}
          </>
        )}
      </section>
      {other && (
        <section role="alert" className={`flex flex-col gap-2 ${ALERT}`}>
          <p>
            {other.name} a continué la course de son côté : vos deux copies diffèrent, et ne peuvent pas être réunies. L'un de vous doit suivre l'autre.
          </p>
          {hint("follow", "La copie de ce PC est gardée à part : tu pourras la consulter après la course.")}
          {confirm("follow", `Suivre la course de ${other.name}`, `suivre ${other.name}`, () => run("follow", () => api.teamFollow(other.id)))}
        </section>
      )}
      <section>
        <h2 className="mb-2 ml-1 text-xs text-fg-3">Code à envoyer à l'équipe</h2>
        {state.code ? (
          <div className="flex gap-2">
            <input readOnly aria-label="Code de l'équipe" className="font-mono text-xs" value={state.code} onFocus={(e) => e.target.select()} />
            <button className="btn h-10 shrink-0" onClick={() => run("copy", () => navigator.clipboard.writeText(state.code), "Code copié")}>
              <Copy size={16} strokeWidth={1.5} aria-hidden />
              Copier
            </button>
          </div>
        ) : (
          <p className="ml-1 text-fg-2">{host ? "Connexion à Internet… La course marche déjà sur ce PC." : "Connexion à Internet…"}</p>
        )}
        <p className="mt-2 ml-1 text-xs text-fg-3">Il marche tant que ce PC est dans la course. Qui l'a peut tout voir et modifier la stratégie.</p>
        {host && confirm("code", "Changer le code", "tous devront coller le nouveau", () => run("code", api.teamNewCode, "Nouveau code prêt : envoie-le à l'équipe"), "btn mt-2 h-8 px-3")}
      </section>

      {messages}

      <section>
        <h2 className="mb-2 ml-1 text-xs text-fg-3">Les autres PC de la course</h2>
        <div className={`divide-y divide-line ${CARD}`}>
          {state.pcs.length === 0 && <p className="p-4 text-fg-2">Personne pour l'instant. L'équipe colle le code dans Réglages, « Course en équipe ».</p>}
          {state.pcs.map((pc) => (
            <div key={pc.id} className="flex items-center gap-3 px-4 py-3">
              <span className={`h-2 w-2 shrink-0 rounded-full ${linked(pc) ? "bg-pos" : "bg-fg-3"}`} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{pc.name}</span>
                <span className="block font-mono text-xs text-fg-3">{linkText(pc)}</span>
              </span>
              {pc.hosting && <span className="text-xs text-fg-3">hôte</span>}
            </div>
          ))}
        </div>
      </section>

      <div className="mt-auto flex flex-col gap-2">
        {hint("leave", leaving)}
        {confirm("leave", "Quitter la course", "quitter la course", () => move("leave", api.teamLeave, false))}
        {hint("end", "La course s'arrête pour toute l'équipe. Chacun garde sa copie, à consulter.")}
        {host && confirm("end", "Terminer la course", "terminer la course", () => run("end", api.teamEnd))}
      </div>
    </div>
  );
}
