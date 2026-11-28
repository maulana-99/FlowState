import { useEffect, useState, type FormEvent } from "react";
import { ApiRequestError, request } from "../app/request";

type Invite = { invite_id: string; username: string; expires_at: string };
const endpoint = "/api/v1/account-invites";

export default function AccountInvites({ token }: { token: string }) {
  const [username, setUsername] = useState("");
  const [items, setItems] = useState<Invite[] | null>(null);
  const [issued, setIssued] = useState<{ invite: Invite; invite_code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    request<{ items: Invite[] }>(endpoint, token, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setItems(result.items); })
      .catch(() => { if (!controller.signal.aborted) setError("Daftar undangan tidak dapat dibaca. Buka ulang menu Akses."); });
    return () => controller.abort();
  }, [token]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || issued) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await request<{ invite: Invite; invite_code: string }>(endpoint, token, {
        method: "POST", body: JSON.stringify({ username }),
      });
      setIssued(created);
      setItems(previous => [...(previous ?? []).filter(item => item.username !== created.invite.username), created.invite]);
      setUsername("");
    } catch (cause) {
      const conflict = cause instanceof ApiRequestError && cause.status === 409;
      setError(conflict ? "Username sudah terdaftar, masih diundang, atau batas undangan tercapai." : "Hasil belum dapat dipastikan. Buka ulang menu Akses untuk memeriksa daftar undangan.");
    } finally { setBusy(false); }
  }

  async function revoke(item: Invite) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(`${endpoint}/${encodeURIComponent(item.invite_id)}`, token, { method: "DELETE" });
      setItems(previous => previous?.filter(invite => invite.invite_id !== item.invite_id) ?? []);
      setIssued(previous => previous?.invite.invite_id === item.invite_id ? null : previous);
      setNotice(`Undangan ${item.username} dicabut.`);
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.status === 404) {
        setItems(previous => previous?.filter(invite => invite.invite_id !== item.invite_id) ?? []);
        setIssued(previous => previous?.invite.invite_id === item.invite_id ? null : previous);
        setNotice("Undangan sudah tidak tersedia.");
      } else setError("Undangan tidak dapat dicabut. Coba lagi.");
    } finally { setBusy(false); }
  }

  async function copy() {
    if (!issued) return;
    setError("");
    try {
      await navigator.clipboard.writeText(issued.invite_code);
      setIssued(null);
      setNotice("Kode disalin. Bagikan lewat saluran privat, lalu bersihkan clipboard.");
    } catch { setError("Kode tidak bisa disalin otomatis. Pilih dan salin kodenya secara manual."); }
  }

  return <section className="token-composer account-invites" aria-labelledby="invite-admin-title">
    <h2 id="invite-admin-title">Undangan akun internal</h2>
    <p className="fine-print">Akun baru tidak mendapat akses ke repo orang lain. Undangan sekali pakai dan kedaluwarsa dalam 24 jam.</p>
    <form className="form" onSubmit={create} aria-busy={busy}>
      <label htmlFor="invited-username">Username yang diundang</label>
      <input id="invited-username" autoComplete="off" pattern={"[a-z0-9][a-z0-9_\\-]*"} required maxLength={63} value={username} onChange={e => setUsername(e.target.value)} disabled={busy || !!issued || !items} />
      <button className="primary-button" disabled={busy || !!issued || !items}>Buat undangan</button>
    </form>
    {error && <p className="message error" role="alert">{error}</p>}
    {notice && <p className="message success" role="status">{notice}</p>}
    {issued && <div className="new-token">
      <strong>Kode untuk {issued.invite.username}</strong>
      <p>Hanya ditampilkan sekali. Bagikan kode dan username lewat saluran privat.</p>
      <code>{issued.invite_code}</code>
      <button type="button" onClick={copy} disabled={busy}>Salin lalu sembunyikan</button>{" "}
      <button type="button" onClick={() => setIssued(null)} disabled={busy}>Sembunyikan</button>
    </div>}
    {!items ? (!error && <p role="status">Memuat undangan…</p>) : items.length === 0 ? <p className="fine-print">Tidak ada undangan aktif.</p> : <ul className="invite-list">
      {items.map(item => <li className="token-row" key={item.invite_id}>
        <div><strong>{item.username}</strong><p>Kedaluwarsa {new Date(item.expires_at).toLocaleString("id-ID")}</p></div>
        <button className="revoke-button" aria-label={`Cabut undangan ${item.username}`} disabled={busy} onClick={() => revoke(item)}>Cabut</button>
      </li>)}
    </ul>}
  </section>;
}
