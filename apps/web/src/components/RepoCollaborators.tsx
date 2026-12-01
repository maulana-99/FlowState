import { useEffect, useState, type FormEvent } from "react";
import { request } from "../app/request";

type Role = "read" | "write";
type Member = { username: string; role: Role; accepted: boolean };
type Invitation = { owner: string; name: string; invite_id: string; role: Role };
const roleLabel = (role: Role) => role === "write" ? "Write" : "Read";
const repoUrl = (owner: string, name: string) => `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

function useItems<T>(url: string, token: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<{ items: T[] }>(url, token, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setItems(result.items); })
      .catch(() => { if (!controller.signal.aborted) setError("Daftar tidak dapat dimuat."); });
    return () => controller.abort();
  }, [url, token, revision]);
  return { items, error, setError, refresh: () => { setItems(null); setRevision(x => x + 1); } };
}

export default function RepoCollaborators({ owner, name, token }: { owner: string; name: string; token: string }) {
  const url = `${repoUrl(owner, name)}/collaborators`;
  const { items, error, setError, refresh } = useItems<Member>(url, token);
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("read");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [inviting, setInviting] = useState(false);

  async function change(user: string, access: Role | null, isInvite = false) {
    if (busy || !items) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(`${url}/${encodeURIComponent(user)}`, token, access
        ? { method: "PUT", body: JSON.stringify({ role: access }) } : { method: "DELETE" });
      setNotice(isInvite ? `Undangan untuk ${user} dibuat. Akses aktif setelah diterima.` : access ? `Akses ${roleLabel(access)} disimpan untuk ${user}.` : `Akses ${user} dicabut.`);
      if (isInvite) {
        setUsername(""); setRole("read"); setInviting(false);
      }
      refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Perubahan akses gagal.");
    } finally { setBusy(false); }
  }

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (items?.some(item => item.username === username)) {
      setError("Username ini sudah ada dalam daftar. Ubah aksesnya dari daftar kolaborator.");
      return;
    }
    void change(username, role, true);
  }

  return <section className="token-composer collaborator-panel" aria-label="Kolaborator repo" aria-busy={busy}>
    <div className="repo-section-heading">
      <h2>Kolaborator{items && <span className="section-count">{items.length}</span>}</h2>
      <button type="button" className={inviting ? "text-button" : "primary-button compact"} aria-expanded={inviting} disabled={busy} onClick={() => { setNotice(""); setInviting(open => !open); }}>{inviting ? "Batal" : "Undang kolaborator"}</button>
    </div>
    <p className="fine-print">Kelola siapa yang bisa membaca atau mengubah repo ini. Undangan belum memberi akses sampai penerima menyetujuinya.</p>
    {inviting && <form className="form repo-action-form" onSubmit={invite}>
      <label htmlFor="collaborator-user">Username akun internal</label>
      <input id="collaborator-user" required maxLength={63} pattern={"[a-z0-9][a-z0-9_\\-]*"} value={username} onChange={e => setUsername(e.target.value)} disabled={busy || !items} autoFocus />
      <label htmlFor="collaborator-role">Izin repo</label>
      <span className="select-control"><select id="collaborator-role" value={role} aria-describedby="collaborator-role-help" onChange={e => setRole(e.target.value === "write" ? "write" : "read")} disabled={busy || !items}><option value="read">Read</option><option value="write">Write</option></select></span>
      <p className="fine-print" id="collaborator-role-help">{role === "read" ? "Read: buka, clone, dan pull repo." : "Write: semua izin Read, ditambah push ke branch yang tidak dilindungi."}</p>
      <button className="primary-button compact" disabled={busy || !items}>Kirim undangan</button>
    </form>}
    {error && <p role="alert" className="message error">{error} {!items && <button type="button" className="text-button" onClick={() => { setError(""); refresh(); }}>Muat ulang</button>}</p>}
    {notice && <p role="status" className="message success">{notice}</p>}
    {items === null ? (!error && <p role="status">Memuat kolaborator…</p>) : items.length === 0 ? <p className="fine-print">Belum ada kolaborator.</p> : <ul className="invite-list">
      {items.map(item => <li className="token-row" key={item.username}>
        <div><strong>{item.username}</strong><p>{roleLabel(item.role)} · {item.accepted ? "Aktif" : "Menunggu penerimaan"}</p></div>
        <div className="collaborator-actions">
          <button type="button" className="text-button" disabled={busy} onClick={() => {
            if (item.role === "write" || window.confirm(`Berikan izin Write kepada ${item.username} di ${owner}/${name}? Write mengizinkan push ke branch yang tidak dilindungi.`)) void change(item.username, item.role === "write" ? "read" : "write");
          }} aria-label={`Ubah akses ${item.username} ke ${item.role === "write" ? "Read" : "Write"}`}>Jadikan {item.role === "write" ? "Read" : "Write"}</button>
          <button type="button" className="revoke-button" disabled={busy} onClick={() => {
            if (window.confirm(`${item.accepted ? "Cabut akses" : "Batalkan undangan"} ${item.username} ke ${owner}/${name}?`)) void change(item.username, null);
          }} aria-label={`${item.accepted ? "Cabut akses" : "Batalkan undangan"} ${item.username}`}>{item.accepted ? "Cabut akses" : "Batalkan undangan"}</button>
        </div>
      </li>)}
    </ul>}
  </section>;
}

export function RepoInvitationInbox({ token, onAccepted }: { token: string; onAccepted: () => Promise<void> }) {
  const { items, error, setError, refresh } = useItems<Invitation>("/api/v1/repo-invitations", token);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function accept(item: Invitation) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(`${repoUrl(item.owner,item.name)}/collaboration/accept`, token, { method: "POST", body: JSON.stringify({ invite_id: item.invite_id }) });
      setNotice(`Undangan ${item.owner}/${item.name} diterima.`);
      try { await onAccepted(); } catch { setError("Undangan diterima, tetapi daftar repo gagal dimuat. Masuk ulang untuk memuatnya."); }
    } catch { setError("Undangan tidak dapat diterima. Mungkin sudah diganti atau dicabut."); }
    finally { refresh(); setBusy(false); }
  }
  return <section className="collaborator-panel" aria-labelledby="repo-invites-title" aria-busy={busy}>
    <div className="repo-section-heading">
      <h2 id="repo-invites-title">Menunggu tanggapan{items && <span className="section-count">{items.length}</span>}</h2>
      <button type="button" className="text-button" disabled={busy || (!items && !error)} onClick={() => { setError(""); refresh(); }}>Muat ulang</button>
    </div>
    {error && <p className="message error" role="alert">{error}</p>}
    {notice && <p className="message success" role="status">{notice}</p>}
    {!items ? !error && <p className="fine-print" role="status">Memuat undangan…</p> : items.length === 0 ? <p className="fine-print">Belum ada undangan repo. Undangan dari pemilik repo akan muncul di sini.</p> : <ul className="invite-list">{items.map(item => <li className="token-row" key={item.invite_id}>
      <div><strong>{item.owner}/{item.name}</strong><p>{roleLabel(item.role)}</p></div>
      <button className="text-button" type="button" disabled={busy} onClick={() => accept(item)} aria-label={`Terima undangan ${item.owner}/${item.name}`}>Terima</button>
    </li>)}</ul>}
  </section>;
}
