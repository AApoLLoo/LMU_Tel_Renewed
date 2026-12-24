import { ChevronLeft, ChevronRight, LogOut, RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorText } from "../api";
import type { Lineup } from "../bindings/Lineup";

type Props = { onChosen: (label: string) => void; onLogout: () => void; /** Absent until a first team is set. */ onBack?: () => void };

export default function TeamPicker({ onChosen, onLogout, onBack }: Props) {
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
    <div className="flex min-h-full flex-col gap-4 p-4">
      <div>
        <div className="flex items-center gap-1">
          {onBack && (
            <button className="icon-btn -ml-2" aria-label="Retour" title="Retour" onClick={onBack}>
              <ChevronLeft size={16} strokeWidth={1.5} aria-hidden />
            </button>
          )}
          <h2 className="mr-auto font-semibold">Choisis ton équipe</h2>
          <button className="icon-btn" aria-label="Actualiser" title="Actualiser" onClick={load}>
            <RotateCw size={16} strokeWidth={1.5} aria-hidden />
          </button>
          <button className="icon-btn" aria-label="Se déconnecter" title="Se déconnecter" onClick={onLogout}>
            <LogOut size={16} strokeWidth={1.5} aria-hidden />
          </button>
        </div>
        <p className="mt-1 text-fg-2">Le bridge enverra tes données à l'équipe choisie. Tu pourras changer dans les réglages.</p>
      </div>
      {error && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-[9px] border border-neg/30 bg-neg/12 px-3 py-2 text-xs">
          {error}
          <button className="btn h-8" onClick={load}>
            Réessayer
          </button>
        </div>
      )}
      {!teams && !error && <p className="text-fg-3">Chargement des équipes…</p>}
      {teams?.length === 0 && <p className="text-fg-3">Ce compte ne fait partie d'aucune équipe.</p>}
      {!!teams?.length && (
        <ul className="divide-y divide-line rounded-[14px] border border-line bg-ink-card">
          {teams.map((t) => (
            <li key={t.id}>
              <button className="flex min-h-[52px] w-full cursor-pointer items-center gap-3 px-4 text-left transition-colors duration-150 hover:bg-ink-raised" onClick={() => choose(t)}>
                <span className="flex-1">
                  <span className="block font-medium">{t.id}</span>
                  <span className="block text-xs text-fg-3">{t.myRole || "membre"}</span>
                </span>
                <ChevronRight size={16} strokeWidth={1.5} className="text-fg-3" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-auto text-xs text-fg-3">Pour rejoindre une équipe, passe par le site, à côté, puis actualise la liste.</p>
    </div>
  );
}
