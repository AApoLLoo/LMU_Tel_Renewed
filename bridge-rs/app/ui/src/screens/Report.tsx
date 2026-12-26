import { FileText } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "../api";

/** One file to send when something is wrong. */
export default function Report() {
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function write() {
    setBusy(true);
    try {
      setSaid(`Sur ton Bureau : « ${await api.writeReport()} ». Envoie ce fichier tel quel.`);
    } catch (e) {
      setSaid(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 border-b border-line px-4 py-3 text-xs">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-fg-3">Un souci ? Ce fichier dit ce qui s'est passé, sans code ni mot de passe.</p>
        <button className="btn h-8 px-3 whitespace-nowrap" disabled={busy} onClick={write}>
          <FileText size={16} strokeWidth={1.5} aria-hidden />
          Rapport de panne
        </button>
      </div>
      {said && <p role="status">{said}</p>}
    </div>
  );
}
