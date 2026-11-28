import { useState, type FormEvent } from "react";
import { ApiRequestError, request } from "../app/request";

export default function InviteRegistration({ onBack, onCreated }: { onBack: () => void; onCreated: (username: string) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/v1/account-invites/redeem", undefined, {
        method: "POST", body: JSON.stringify({ username, password, invite_code: code }),
      });
      onCreated(username);
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.status === 403) {
        setError("Undangan tidak tersedia. Pastikan username cocok dengan undangan; jika akun sudah dibuat, coba masuk.");
      } else if (cause instanceof ApiRequestError && cause.status === 400) {
        setError("Periksa kembali username, kata sandi, dan kode undangan.");
      } else if (cause instanceof ApiRequestError && cause.status === 429) {
        setError("Server sedang sibuk. Coba lagi sebentar lagi.");
      } else {
        setError("Hasil pendaftaran belum pasti. Coba masuk sebelum meminta undangan baru.");
      }
    } finally {
      setPassword("");
      setCode("");
      setBusy(false);
    }
  }

  return <>
    <p className="account-description" id="invite-help">Gunakan username dan kode sekali pakai dari pengelola. Kode berlaku 24 jam.</p>
    <form className="form" onSubmit={redeem} aria-describedby="invite-help" aria-busy={busy}>
      <label htmlFor="invite-username">Username</label>
      <input id="invite-username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={63} pattern={"[a-z0-9][a-z0-9_\\-]*"} value={username} onChange={e => setUsername(e.target.value)} disabled={busy} />
      <label htmlFor="invite-code">Kode undangan</label>
      <input id="invite-code" type="password" autoComplete="off" required maxLength={84} value={code} onChange={e => setCode(e.target.value)} disabled={busy} />
      <label htmlFor="invite-password">Kata sandi baru</label>
      <input id="invite-password" type="password" autoComplete="new-password" required minLength={12} maxLength={256} value={password} onChange={e => setPassword(e.target.value)} disabled={busy} />
      {error && <p className="message error" role="alert">{error}</p>}
      <button className="primary-button" disabled={busy}>{busy ? "Memproses…" : "Buat akun"}</button>
      <button className="text-button" type="button" disabled={busy} onClick={onBack}>Kembali ke login</button>
    </form>
  </>;
}
