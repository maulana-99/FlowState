import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiRequestError, request } from "../app/request";

type Invite = { invite_id: string; username: string; expires_at: string };
const endpoint = "/api/v1/account-invites";

export default function AccountInvites({ token, active }: { token: string; active: boolean }) {
  const [username, setUsername] = useState("");
  const [items, setItems] = useState<Invite[] | null>(null);
  const [issued, setIssued] = useState<{ invite: Invite; invite_code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [listError, setListError] = useState(false);
  const [revision, setRevision] = useState(0);
  const codeRef = useRef<HTMLTextAreaElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (!active || busy) return;
    const controller = new AbortController();
    setListError(false);
    request<{ items: Invite[] }>(endpoint, token, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setItems(result.items); })
      .catch(() => { if (!controller.signal.aborted) setListError(true); });
    return () => controller.abort();
  }, [token, active, busy, revision]);

  useEffect(() => {
    if (active && issued) codeRef.current?.focus();
  }, [active, issued]);

  useEffect(() => {
    if (active && !issued && !busy && restoreFocus.current) {
      createTrigger.current?.focus();
      restoreFocus.current = false;
    }
  }, [active, issued, busy]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!active || busy || issued) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await request<{ invite: Invite; invite_code: string }>(endpoint, token, {
        method: "POST", body: JSON.stringify({ username }),
      });
      setIssued(created);
      setCreating(false);
      setItems(previous => [...(previous ?? []).filter(item => item.username !== created.invite.username), created.invite]);
      setUsername("");
    } catch (cause) {
      const conflict = cause instanceof ApiRequestError && cause.status === 409;
      setError(conflict ? "Username sudah terdaftar, masih diundang, atau batas undangan tercapai." : "Hasil belum dapat dipastikan. Muat ulang daftar sebelum mencoba lagi.");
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
    const currentCode = issued;
    if (!active || !currentCode || busy) return;
    setBusy(true);
    setError("");
    try {
      await navigator.clipboard.writeText(currentCode.invite_code);
      restoreFocus.current = true;
      setIssued(previous => previous?.invite.invite_id === currentCode.invite.invite_id ? null : previous);
      setNotice("Kode disalin. Bagikan lewat saluran privat, lalu bersihkan clipboard.");
    } catch { setError("Kode tidak bisa disalin otomatis. Pilih dan salin kodenya secara manual."); }
    finally { setBusy(false); }
  }

  // Keep once-only results in this session, but don't render the code outside Admin.
  if (!active) return null;
  return <section className="collaborator-panel" aria-labelledby="invite-admin-title">
    <div className="repo-section-heading"><h2 id="invite-admin-title">Undangan akun{items && <span className="section-count">{items.length}</span>}</h2>
      <div className="collaborator-actions">
        <button type="button" className="text-button" disabled={busy} onClick={() => { setListError(false); setRevision(x => x + 1); }}>Muat ulang</button>
        <button ref={createTrigger} type="button" className={creating ? "text-button" : "primary-button compact"} aria-expanded={creating} disabled={busy || !!issued || !items} onClick={() => { setError(""); setCreating(open => !open); }}>{creating ? "Batal" : "Undangan baru"}</button>
      </div>
    </div>
    <p className="fine-print">Kode ini membuat akun internal, bukan memberi izin repo. Kode berlaku 24 jam dan hanya bisa dipakai sekali.</p>
    {creating && <form className="form repo-action-form" onSubmit={create} aria-busy={busy}>
      <label htmlFor="invited-username">Username yang diundang</label>
      <input id="invited-username" autoComplete="off" pattern={"[a-z0-9][a-z0-9_\\-]*"} required maxLength={63} value={username} onChange={e => setUsername(e.target.value)} disabled={busy || !!issued || !items} autoFocus />
      <button className="primary-button compact" disabled={busy || !!issued || !items}>Buat undangan</button>
    </form>}
    {listError && <p className="message error" role="alert">Daftar undangan tidak dapat dimuat. Coba muat ulang.</p>}
    {error && <p className="message error" role="alert">{error}</p>}
    {notice && <p className="message success" role="status">{notice}</p>}
    {issued && <div className="new-token">
      <strong>Kode untuk {issued.invite.username}</strong>
      <p>Salin sebelum keluar dari sesi. Bagikan kode dan username hanya lewat saluran privat.</p>
      <textarea ref={codeRef} className="secret-text" aria-label="Kode undangan baru" value={issued.invite_code} readOnly rows={2} spellCheck={false} />
      <button type="button" onClick={copy} disabled={busy}>Salin lalu sembunyikan</button>{" "}
      <button type="button" onClick={() => { restoreFocus.current = true; setIssued(null); setError(""); }} disabled={busy}>Sembunyikan</button>
    </div>}
    {!items ? (!listError && <p role="status">Memuat undangan…</p>) : items.length === 0 ? <p className="fine-print">Tidak ada undangan aktif.</p> : <ul className="invite-list">
      {items.map(item => <li className="token-row" key={item.invite_id}>
        <div><strong>{item.username}</strong><p>Kedaluwarsa {new Date(item.expires_at).toLocaleString("id-ID")}</p></div>
        <button className="revoke-button" aria-label={`Cabut undangan ${item.username}`} disabled={busy} onClick={() => { if (window.confirm(`Cabut undangan akun ${item.username}? Kode yang sudah dibagikan tidak bisa dipakai.`)) void revoke(item); }}>Cabut</button>
      </li>)}
    </ul>}
  </section>;
}
