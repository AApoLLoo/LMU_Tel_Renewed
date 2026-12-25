import { useState } from "react";
import type { Config } from "../bindings/Config";

/** Where the online mode connects. `onApply` answers whether the bridge accepted. */
export default function Addresses({ config, onApply }: { config: Config; onApply: (serverUrl: string, siteUrl: string) => Promise<boolean> }) {
  const [serverUrl, setServerUrl] = useState(config.server_url);
  const [siteUrl, setSiteUrl] = useState(config.site_url);

  async function apply() {
    if (await onApply(serverUrl, siteUrl)) return;
    setServerUrl(config.server_url);
    setSiteUrl(config.site_url);
  }

  return (
    <details className="text-xs text-fg-3">
      <summary className="ml-1 cursor-pointer">Avancé · adresses du serveur et du site</summary>
      <div className="mt-3 flex flex-col gap-3">
        <label className="field">
          <span>Adresse du serveur</span>
          <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} spellCheck={false} />
        </label>
        <label className="field">
          <span>Adresse du site</span>
          <input value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} spellCheck={false} />
        </label>
        <button type="button" className="btn h-10" onClick={apply}>
          Appliquer
        </button>
      </div>
    </details>
  );
}
