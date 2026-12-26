import { useState, type FormEvent } from "react";
import { api, errorText } from "../api";
import type { Config } from "../bindings/Config";
import Addresses from "./Addresses";

export default function Login({ config, onLoggedIn, onSolo, onChanged }: { config: Config; onLoggedIn: () => void; onSolo: () => void; onChanged: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(username.trim(), password);
      onLoggedIn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  async function applyAddresses(serverUrl: string, siteUrl: string) {
    setError(null);
    try {
      const { record_laps, debug, relay, notify } = config;
      await api.setOptions({ record_laps, debug, relay, notify, server_url: serverUrl, site_url: siteUrl });
      onChanged();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    }
  }

  async function goSolo() {
    setBusy(true);
    setError(null);
    try {
      await api.setMode("solo");
      onSolo();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex min-h-full flex-col gap-6 px-8 pt-10 pb-8">
      <div>
        <img src="/logo.png" alt="" width={64} height={64} />
        <h2 className="mt-4 text-2xl leading-8 font-medium">NMFS</h2>
        <p className="text-fg-2">Envoie ta voiture au muret de ton équipe pendant que tu roules.</p>
      </div>
      <div className="flex flex-col gap-4">
        <label className="field">
          <span>Pseudo</span>
          <input id="username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
        </label>
        <label className="field">
          <span>Mot de passe</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && (
          <p role="alert" className="rounded-[9px] border border-neg/30 bg-neg/12 px-3 py-2 text-xs">
            {error}
          </p>
        )}
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? "Connexion…" : "Se connecter"}
        </button>
        <button type="button" className="btn h-10" disabled={busy} onClick={goSolo}>
          Utiliser l'appli seul, sans compte
        </button>
      </div>
      <Addresses config={config} onApply={applyAddresses} />
      <p className="mt-auto text-xs text-fg-3">Pas de compte ? Crée-le sur le site, à côté.</p>
    </form>
  );
}
