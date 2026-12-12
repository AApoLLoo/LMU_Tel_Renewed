import type { SessionKind } from "../bindings/SessionKind";
import type { UiState } from "../bindings/UiState";
import StatusRow, { type Tone } from "../components/StatusRow";
import { formatAge, formatFuel, formatLapTime, formatPercent } from "../format";

const SESSION: Record<SessionKind, string> = {
  test: "Test",
  practice: "Essais",
  qualify: "Qualifications",
  warmup: "Warm-up",
  race: "Course",
};

function game(s: UiState): [Tone, string] {
  switch (s.game) {
    case "not_running":
      return ["error", "Jeu non lancé"];
    case "no_frames":
      return ["wait", "Jeu lancé, en attente de données"];
    case "in_menu":
      return ["wait", "Dans les menus"];
    case "on_track":
      return ["ok", ["En piste", s.track, s.session && SESSION[s.session]].filter(Boolean).join(" · ")];
  }
}

function server(s: UiState): [Tone, string] {
  const sv = s.server;
  switch (sv.kind) {
    case "connecting":
      return ["wait", "Connexion…"];
    case "connected":
      return ["ok", s.last_packet_age_ms == null ? "Connecté" : `Connecté · dernier paquet il y a ${formatAge(s.last_packet_age_ms)}`];
    case "retrying":
      return ["wait", `Coupé · nouvel essai dans ${sv.in_s} s`];
    case "presence_only":
      return ["ok", "Connecté · présence seulement"];
    case "unauthorized":
      return ["error", "Session expirée"];
    case "refused":
      return ["error", `Refusé : ${sv.message}`];
    case "stopped":
      return ["error", "Arrêté"];
  }
}

function driver(s: UiState): [Tone, string] {
  if (s.server.kind === "presence_only") {
    const who = s.driver.active_driver ?? "Un autre pilote";
    return ["wait", `${who} roule · toi : en attente (un autre pilote roule)`];
  }
  switch (s.driver.state) {
    case "driving":
      return ["ok", s.driver.me_active ? "Toi (actif)" : "Au volant"];
    case "pit":
      return ["ok", "Toi (aux stands)"];
    case "spectate":
      return ["wait", "Spectateur"];
    case "idle":
      return ["wait", "Pas au volant"];
  }
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</div>
      <div className="font-medium text-lg tabular-nums">{value}</div>
    </div>
  );
}

export default function Race({ state: s }: { state: UiState }) {
  const position = s.position == null ? "—" : `P${s.position}`;
  const klass = s.class_name ? `${s.class_name} P${s.class_position ?? "—"}` : "—";
  const pending = s.laps_pending === 1 ? "1 tour en attente d'envoi" : `${s.laps_pending} tours en attente d'envoi`;
  return (
    <div className="flex flex-col">
      <section className="border-b border-zinc-800 px-5 py-3">
        <StatusRow label="Jeu" tone={game(s)[0]} text={game(s)[1]} />
        <StatusRow label="Serveur" tone={server(s)[0]} text={server(s)[1]} />
        <StatusRow label="Pilote" tone={driver(s)[0]} text={driver(s)[1]} />
      </section>
      <section className="grid grid-cols-3 gap-x-4 gap-y-3 border-b border-zinc-800 px-5 py-4">
        <Figure label="Position" value={position} />
        <Figure label="Classe" value={klass} />
        <Figure label="Tour" value={s.lap == null ? "—" : String(s.lap)} />
        <Figure label="Carburant" value={formatFuel(s.fuel_l)} />
        <Figure label="Énergie" value={formatPercent(s.ve_fraction)} />
        <Figure label="Relais" value={s.stint_laps == null ? "—" : `${s.stint_laps} tours`} />
        <Figure label="Dernier tour" value={formatLapTime(s.last_lap_time)} />
        <Figure label="Conso" value={formatFuel(s.last_lap_fuel)} />
      </section>
      <p className="px-5 py-3 text-xs text-zinc-400">
        {s.record_laps ? `Analyse : ON · ${pending}` : "Analyse : OFF"}
      </p>
    </div>
  );
}
