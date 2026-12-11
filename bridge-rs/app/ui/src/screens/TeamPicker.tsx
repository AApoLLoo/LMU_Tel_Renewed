import { useEffect, useState } from "react";
import { api, errorText } from "../api";
import type { Lineup } from "../bindings/Lineup";

export default function TeamPicker({ onChosen }: { onChosen: (label: string) => void }) {
  const [teams, setTeams] = useState<Lineup[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    setTeams(null);
    api.listTeams().then(setTeams, (e) => setError(errorText(e)));
  };
  useEffect(load, []);

  async function choose(t: Lineup) {
    try {
      await api.chooseTeam(t.id, t.id);
      onChosen(t.id);
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div className="flex flex-col gap-3 p-6">
      <h2 className="racing text-2xl">Choix d'équipe</h2>
      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded border border-red-500/50 bg-red-500/10 px-3 py-2 text-sm text-red-300">
          {error}
          <button className="btn" onClick={load}>Réessayer</button>
        </div>
      )}
      {!teams && !error && <p className="text-sm text-zinc-400">Chargement des équipes…</p>}
      {teams?.length === 0 && <p className="text-sm text-zinc-400">Ce compte ne fait partie d'aucune équipe.</p>}
      <ul className="flex flex-col gap-2">
        {teams?.map((t) => (
          <li key={t.id}>
            <button className="card w-full text-left" onClick={() => choose(t)}>
              <span className="racing block text-lg">{t.id}</span>
              <span className="text-xs text-zinc-400">
                {t.carCategory || "Catégorie inconnue"} · {t.myRole || "membre"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-zinc-400">Pour rejoindre une équipe : racetelemetrybyfbt.com</p>
    </div>
  );
}
