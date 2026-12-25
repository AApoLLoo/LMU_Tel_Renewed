import { Download, PanelLeftOpen, RotateCw } from "lucide-react";
import { api } from "../api";
import type { UiState } from "../bindings/UiState";
import { bridgeStatus, type Link } from "../status";

const DOT: Record<Link["tone"], string> = { ok: "bg-pos", error: "bg-neg", idle: "bg-fg-3" };

function Light({ label, link }: { label: string; link: Link }) {
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[link.tone]}`} aria-hidden />
      {label}
      <span className={`font-mono text-xs ${link.tone === "error" ? "text-neg" : "text-fg-3"}`}>{link.text}</span>
    </span>
  );
}

type Props = { state: UiState; watched?: string; onBackToMe?: () => void; update: { version: string } | null; onInstall: () => void; onOpen: () => void };

/** The folded bridge: one line above the site. */
export default function Bar({ state, watched, onBackToMe, update, onInstall, onOpen }: Props) {
  const st = bridgeStatus(state);
  return (
    <header className="flex h-screen items-center gap-5 overflow-hidden border-b border-line pr-2 pl-4">
      <span className="tri" aria-hidden>
        <i />
      </span>
      <Light label="Jeu" link={st.game} />
      <Light label="Serveur" link={st.server} />
      {state.lap != null && <span className="font-mono whitespace-nowrap">{`Tour ${state.lap}`}</span>}
      {watched && (
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-fbt">Session de {watched}</span>
          <button className="btn h-8 px-3 whitespace-nowrap" onClick={onBackToMe}>
            Revenir à moi
          </button>
        </span>
      )}
      <div className="ml-auto flex items-center gap-1">
        {update && (
          <button className="btn h-8 px-3 whitespace-nowrap" onClick={onInstall}>
            <Download size={16} strokeWidth={1.5} aria-hidden />
            Mise à jour {update.version}
          </button>
        )}
        <button className="icon-btn" aria-label="Recharger le site" title="Recharger le site" onClick={() => api.reloadSite()}>
          <RotateCw size={16} strokeWidth={1.5} aria-hidden />
        </button>
        <button className="btn h-8 px-3" onClick={onOpen}>
          <PanelLeftOpen size={16} strokeWidth={1.5} aria-hidden />
          Bridge
        </button>
      </div>
    </header>
  );
}
