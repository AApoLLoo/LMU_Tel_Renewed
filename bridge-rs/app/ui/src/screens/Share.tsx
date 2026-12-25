import { Copy } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../api";
import type { Friend } from "../bindings/Friend";
import type { ShareInfo } from "../bindings/ShareInfo";

type Props = { info: ShareInfo; name: string; onChanged: () => void };

const CARD = "rounded-[14px] border border-line bg-ink-card";

const linkText = (f: Friend) =>
  f.link === "direct" ? (f.rtt_ms == null ? "direct" : `direct, ${f.rtt_ms} ms`) : f.link === "not_direct" ? "pas de liaison directe, nouvel essai…" : "connexion…";

/** The session shared with friends, from PC to PC. */
export default function Share({ info, name: known, onChanged }: Props) {
  const [name, setName] = useState(known);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"open" | "join" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>, done?: (r: unknown) => string) {
    setError(null);
    setNote(null);
    try {
      const r = await action();
      if (done) setNote(done(r));
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function begin(kind: "open" | "join") {
    setBusy(kind);
    await run(() => api.shareStart(name.trim(), kind === "join" ? code.trim() : null));
    setBusy(null);
  }
  const options = (showSetup: boolean, offered: string[]) => run(() => api.shareOptions(showSetup, offered));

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
      <div className="flex min-h-full flex-col gap-4 p-4">
        <p className="text-fg-2">Montre ta session à des amis, et regarde la leur. Vos PC se relient directement, sans serveur entre vous.</p>
        <label className="field">
          Ton nom, vu par tes amis
          <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn-primary" disabled={!ready} onClick={() => begin("open")}>
          {busy === "open" ? "Ouverture…" : "Partager ma session"}
        </button>
        <form
          className="flex flex-col gap-3 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            begin("join");
          }}
        >
          <label className="field">
            Code reçu d'un ami
            <input value={code} spellCheck={false} autoComplete="off" onChange={(e) => setCode(e.target.value)} placeholder="NMFS-…" />
          </label>
          <button className="btn" disabled={!ready || code.trim() === ""}>
            {busy === "join" ? "Connexion…" : "Rejoindre"}
          </button>
        </form>
        {messages}
        <p className="mt-auto text-xs text-fg-3">
          Tes amis voient ta dernière séance et les suivantes : télémétrie, tours, plateau. Ils ne voient ni tes anciennes séances, ni ta stratégie, et ne peuvent rien modifier. Pour vous trouver, vos PC passent par un point de rendez-vous
          public, qui voit vos adresses IP. Si la liaison directe se coupe, des données chiffrées peuvent y passer quelques secondes ; il ne peut pas les lire.
        </p>
      </div>
    );
  }

  const { state, offered, show_setup: showSetup } = info;
  const toggle = (id: string) => options(showSetup, offered.includes(id) ? offered.filter((o) => o !== id) : [...offered, id]);
  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      <section>
        <h2 className="mb-2 ml-1 text-xs text-fg-3">Code à envoyer à tes amis</h2>
        <div className="flex gap-2">
          <input readOnly aria-label="Code du partage" className="font-mono text-xs" value={state.code} onFocus={(e) => e.target.select()} />
          <button className="btn h-10 shrink-0" onClick={() => run(() => navigator.clipboard.writeText(state.code), () => "Code copié")}>
            <Copy size={16} strokeWidth={1.5} aria-hidden />
            Copier
          </button>
        </div>
      </section>

      {messages}

      <section>
        <h2 className="mb-2 ml-1 text-xs text-fg-3">Pilotes</h2>
        <div className={`divide-y divide-line ${CARD}`}>
          {state.peers.length === 0 && <p className="p-4 text-fg-2">Personne pour l'instant. Tes amis collent le code dans l'onglet Partage de leur appli.</p>}
          {state.peers.map((f) => (
            <div key={f.id} className="flex flex-col gap-2 px-4 py-3">
              <div className="flex items-center gap-3">
                <span className={`h-2 w-2 shrink-0 rounded-full ${f.link === "direct" ? "bg-pos" : "bg-fg-3"}`} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{f.name}</span>
                  <span className="block font-mono text-xs text-fg-3">{linkText(f)}</span>
                </span>
                {info.viewing === f.id ? (
                  <button className="btn h-8 px-3" onClick={() => run(() => api.shareView(null))}>
                    Revenir à moi
                  </button>
                ) : (
                  <button className="btn h-8 px-3" aria-label={`Voir ${f.name}`} disabled={f.link !== "direct"} onClick={() => run(() => api.shareView(f.id))}>
                    Voir
                  </button>
                )}
              </div>
              {f.setups.map((s) => (
                <div key={s.id} className="flex items-center gap-3 pl-5">
                  <span className="min-w-0 flex-1 truncate text-fg-2">
                    {s.name} <span className="text-fg-3">{s.track}</span>
                  </span>
                  <button
                    className="btn h-8 px-3"
                    aria-label={`Enregistrer ${s.name}`}
                    onClick={() => run(() => api.shareSaveSetup(f.id, s.id), (r) => `Setup enregistré dans le jeu : ${s.track}, « ${r} »`)}
                  >
                    Enregistrer
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-2 ml-1 text-xs text-fg-3">Mes setups</h2>
        <div className={`divide-y divide-line ${CARD}`}>
          <Check label="Montrer les réglages de ma voiture" help="L'écran Setup, en direct" on={showSetup} onToggle={() => options(!showSetup, offered)} />
          {info.my_setups === null && <p className="px-4 py-3 text-xs text-fg-3">Le Mans Ultimate est introuvable sur ce PC : aucun fichier à proposer.</p>}
          {info.my_setups?.length === 0 && <p className="px-4 py-3 text-xs text-fg-3">Aucun setup enregistré dans le jeu.</p>}
          {info.my_setups?.map((s) => (
            <Check key={s.id} label={s.name} help={s.track} on={offered.includes(s.id)} onToggle={() => toggle(s.id)} />
          ))}
        </div>
      </section>

      <button className="btn mt-auto" onClick={() => run(() => api.shareStop())}>
        Quitter le partage
      </button>
    </div>
  );
}

function Check({ label, help, on, onToggle }: { label: string; help: string; on: boolean; onToggle: () => void }) {
  return (
    <label className="flex min-h-[52px] cursor-pointer items-center gap-3 px-4">
      <input type="checkbox" className="h-4 w-4 accent-fbt" checked={on} onChange={onToggle} />
      <span className="min-w-0">
        <span className="block truncate">{label}</span>
        <span className="block text-xs text-fg-3">{help}</span>
      </span>
    </label>
  );
}
