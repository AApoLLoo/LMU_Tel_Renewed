import { Download } from "lucide-react";

type Props = { version: string; installing: boolean; onInstall: () => void };

/** The app closes by itself once the installer takes over. */
export default function UpdateButton({ version, installing, onInstall }: Props) {
  return (
    <button className="btn h-8 px-3 whitespace-nowrap" disabled={installing} onClick={onInstall}>
      <Download size={16} strokeWidth={1.5} aria-hidden />
      {installing ? "Installation…" : `Mise à jour ${version}`}
    </button>
  );
}
