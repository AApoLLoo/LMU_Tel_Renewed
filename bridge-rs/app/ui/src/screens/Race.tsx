import type { UiState } from "../bindings/UiState";
import { formatFuel, formatLapTime, formatPercent } from "../format";
import { bridgeStatus, type Link, type Tone } from "../status";

const PANEL: Record<Tone, string> = {
  ok: "bg-pos/10 border-pos/30",
  error: "bg-neg/12 border-neg/35",
  warn: "bg-flag/10 border-flag/30",
  info: "bg-ink-card border-line",
  idle: "bg-ink-card border-line",
};
const DOT: Record<Tone, string> = { ok: "bg-pos", error: "bg-neg", warn: "bg-flag", info: "bg-fbt", idle: "bg-fg-3" };
const LINE: Record<Link["tone"], string> = {
  ok: "bg-pos",
  error: "bg-[repeating-linear-gradient(90deg,var(--color-neg)_0_4px,transparent_4px_8px)]",
  idle: "bg-[repeating-linear-gradient(90deg,var(--color-fg-3)_0_4px,transparent_4px_8px)]",
};
const LINK_TEXT: Record<Link["tone"], string> = { ok: "text-pos", error: "text-neg", idle: "text-fg-3" };

function Node({ code, label, us = false, dim = false }: { code: string; label: string; us?: boolean; dim?: boolean }) {
  return (
    <div className={`flex w-[76px] flex-col items-center gap-1 text-center text-xs text-fg-2 ${dim ? "opacity-50" : ""}`}>
      <b className={`grid h-8 w-8 place-items-center rounded-[9px] border bg-ink-raised font-mono text-[11px] font-medium ${us ? "border-fbt text-fbt" : "border-line text-fg-1"}`}>{code}</b>
      {label}
    </div>
  );
}

function Wire({ link }: { link: Link }) {
  return (
    <div className={`relative -mt-5 h-0.5 ${LINE[link.tone]}`}>
      <span className={`absolute top-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap font-mono text-[11px] ${LINK_TEXT[link.tone]}`}>{link.text}</span>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-fg-3">{label}</div>
      <div className="mt-0.5 font-mono text-lg leading-6 font-medium">{value}</div>
    </div>
  );
}

const kept = (n: number) =>
  n === 1 ? "tour gardé sur ce PC, envoyé dès que la connexion revient" : "tours gardés sur ce PC, envoyés dès que la connexion revient";

export default function Race({ state: s, onRelogin }: { state: UiState; onRelogin: () => void }) {
  const st = bridgeStatus(s);
  const cut = st.tone === "error";
  const klass = s.class_name ? `${s.class_name} P${s.class_position ?? "—"}` : null;
  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      <section className={`rounded-[14px] border p-4 ${PANEL[st.tone]}`}>
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[st.tone]}`} aria-hidden />
          <h2 className="text-[17px] leading-6 font-medium">{st.title}</h2>
        </div>
        {st.detail && <p className="mt-1 text-fg-2">{st.detail}</p>}
        <div className="mt-4 grid grid-cols-[auto_1fr_auto_1fr_auto] items-center" aria-label="Jeu, bridge, serveur">
          <Node code="LMU" label="Jeu" />
          <Wire link={st.game} />
          <Node code="PC" label="Bridge" us />
          <Wire link={st.server} />
          <Node code="FBT" label="Serveur" dim={st.server.tone === "error"} />
        </div>
        {st.action === "relogin" && (
          <button className="btn-primary mt-4 w-full" onClick={onRelogin}>
            Se reconnecter
          </button>
        )}
      </section>

      {cut && s.laps_pending > 0 && (
        <p className="rounded-[14px] border border-line bg-ink-card p-4 text-[15px] leading-6">{`${s.laps_pending} ${kept(s.laps_pending)}`}</p>
      )}

      <section className={`rounded-[14px] border border-line bg-ink-card p-4 ${cut ? "opacity-55" : ""}`}>
        <div className="grid grid-cols-3 gap-x-3 gap-y-4">
          <div>
            <div className="text-xs text-fg-3">Position</div>
            <div className="mt-0.5 flex items-center gap-1.5 text-lg leading-6 font-medium">
              {s.position == null ? "—" : `P${s.position}`}
              {klass && <span className="rounded bg-ink-raised px-1.5 text-[10px] leading-[18px] font-semibold text-fg-2">{klass}</span>}
            </div>
          </div>
          <Figure label="Tour" value={s.lap == null ? "—" : String(s.lap)} />
          <Figure label="Relais" value={s.stint_laps == null ? "—" : `${s.stint_laps} tours`} />
          <Figure label="Carburant" value={formatFuel(s.fuel_l)} />
          <Figure label="Énergie" value={formatPercent(s.ve_fraction)} />
          <Figure label="Conso" value={formatFuel(s.last_lap_fuel)} />
        </div>
        <div className="mt-4 flex items-baseline justify-between border-t border-line pt-3">
          <span className="text-xs text-fg-3">Dernier tour</span>
          <span className="font-mono text-lg font-medium">{formatLapTime(s.last_lap_time)}</span>
        </div>
      </section>

      <p className="mt-auto flex justify-between text-xs text-fg-3">
        {s.record_laps ? (
          <>
            <span>Tours enregistrés pour l'analyse</span>
            <span className="font-mono text-fg-2">{s.laps_pending === 0 ? "tous envoyés" : `${s.laps_pending} en attente`}</span>
          </>
        ) : (
          <span>Enregistrement des tours désactivé</span>
        )}
      </p>
    </div>
  );
}
