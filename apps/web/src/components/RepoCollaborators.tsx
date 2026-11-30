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

  async function change(user: string, access: Role | null) {
    if (busy || !items) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(`${url}/${encodeURIComponent(user)}`, token, access
        ? { method: "PUT", body: JSON.stringify({ role: access }) } : { method: "DELETE" });
      setNotice(access ? `Akses ${roleLabel(access)} disimpan untuk ${user}.` : `Akses ${user} dicabut.`);
      if (user === username && access) setUsername("");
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
    void change(username, role);
  }

  return <section className="token-composer collaborator-panel" aria-label="Kolaborator repo" aria-busy={busy}>
    <h2>Kolaborator</h2>
    <p className="fine-print">Undang akun internal. Write dapat push ke semua branch, termasuk main. Proteksi branch belum tersedia.</p>
    <form className="form" onSubmit={invite}>
      <label htmlFor="collaborator-user">Username</label>
      <input id="collaborator-user" required maxLength={63} pattern={"[a-z0-9][a-z0-9_\\-]*"} value={username} onChange={e => setUsername(e.target.value)} disabled={busy || !items} />
      <label htmlFor="collaborator-role">Akses</label>
      <span className="select-control"><select id="collaborator-role" value={role} onChange={e => setRole(e.target.value === "write" ? "write" : "read")} disabled={busy || !items}><option value="read">Read</option><option value="write">Write</option></select></span>
      <button className="primary-button compact" disabled={busy || !items}>Undang</button>
    </form>
    {error && <p role="alert" className="message error">{error} {!items && <button type="button" className="text-button" onClick={() => { setError(""); refresh(); }}>Muat ulang</button>}</p>}
    {notice && <p role="status" className="message success">{notice}</p>}
    {items === null ? (!error && <p role="status">Memuat kolaborator…</p>) : items.length === 0 ? <p className="fine-print">Belum ada kolaborator.</p> : <ul className="invite-list">
      {items.map(item => <li className="token-row" key={item.username}>
        <div><strong>{item.username}</strong><p>{roleLabel(item.role)} · {item.accepted ? "Aktif" : "Menunggu konfirmasi"}</p></div>
        <div className="collaborator-actions">
          <button type="button" className="text-button" disabled={busy} onClick={() => change(item.username, item.role === "write" ? "read" : "write")} aria-label={`Ubah akses ${item.username} ke ${item.role === "write" ? "Read" : "Write"}`}>Jadikan {item.role === "write" ? "Read" : "Write"}</button>
          <button type="button" className="revoke-button" disabled={busy} onClick={() => change(item.username, null)} aria-label={`Cabut akses ${item.username}`}>Cabut</button>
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
  if (!error && !notice && !items?.length) return null;
  return <section className="collaborator-panel" aria-labelledby="repo-invites-title" aria-busy={busy}>
    <h2 id="repo-invites-title">Undangan repo</h2>
    {error && <p className="message error" role="alert">{error} {!items && <button type="button" className="text-button" onClick={() => { setError(""); refresh(); }}>Muat ulang</button>}</p>}
    {notice && <p className="message success" role="status">{notice}</p>}
    {!!items?.length && <ul className="invite-list">{items.map(item => <li className="token-row" key={item.invite_id}>
      <div><strong>{item.owner}/{item.name}</strong><p>{roleLabel(item.role)}</p></div>
      <button className="text-button" type="button" disabled={busy} onClick={() => accept(item)} aria-label={`Terima undangan ${item.owner}/${item.name}`}>Terima</button>
    </li>)}</ul>}
  </section>;
}
