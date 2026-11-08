"use client";

import { FormEvent, useEffect, useState } from "react";
import RepoBrowser from "../components/RepoBrowser";
import Icon from "../components/Icon";

type Repository = { owner: string; name: string; default_branch: string };
type User = { username: string; display_name: string };
type PersonalToken = { token_id: string; name: string; scopes: string[]; repositories: string[]; created_at: string; expires_at: string };
type ApiError = { error?: { message?: string } };

async function request<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(path, { ...init, headers, cache: "no-store" });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as ApiError;
    throw new Error(payload.error?.message ?? `Request failed (${response.status})`);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export default function Home() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState<User | null>(null);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [selectedRepository, setSelectedRepository] = useState<Repository | null>(null);
  const [personalTokens, setPersonalTokens] = useState<PersonalToken[]>([]);
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [repoName, setRepoName] = useState("");
  const [patName, setPatName] = useState("");
  const [patRepository, setPatRepository] = useState("");
  const [patLifetime, setPatLifetime] = useState("30");
  const [newPat, setNewPat] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    request<{ setup_required: boolean }>("/api/v1/setup/status")
      .then(status => setSetupRequired(status.setup_required))
      .catch(cause => {
        setError(cause instanceof Error ? cause.message : "Status setup tidak dapat dibaca.");
        setSetupRequired(false);
      });
  }, []);

  async function loadAccount(currentToken: string) {
    const [account, repoList, tokens] = await Promise.all([
      request<{ user: User }>("/api/v1/me", currentToken),
      request<{ items: Repository[] }>("/api/v1/repos", currentToken),
      request<{ items: PersonalToken[] }>("/api/v1/tokens", currentToken),
    ]);
    setUser(account.user);
    setRepositories(repoList.items);
    setPersonalTokens(tokens.items);
  }

  useEffect(() => {
    if (!token) return;
    loadAccount(token).catch(() => {
      setToken("");
      setUser(null);
    });
  }, [token]);

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (setupRequired) {
        await request("/api/v1/setup", undefined, {
          method: "POST",
          body: JSON.stringify({ username, password }),
        });
        setSetupRequired(false);
        setPassword("");
        setNotice("Akun pemilik FlowState dibuat. Masuk untuk melanjutkan.");
      } else {
        const session = await request<{ token: string; user: User }>("/api/v1/session", undefined, {
          method: "POST",
          body: JSON.stringify({ username, password }),
        });
        setUser(session.user);
        setToken(session.token);
        setPassword("");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Permintaan gagal. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function createRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request("/api/v1/repos", token, {
        method: "POST",
        body: JSON.stringify({ name: repoName }),
      });
      setRepoName("");
      const updated = await request<{ items: Repository[] }>("/api/v1/repos", token);
      setRepositories(updated.items);
      setNotice("Repo dibuat dan siap di-clone dari CLI.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Repo tidak dapat dibuat.");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await request("/api/v1/session", token, { method: "DELETE" });
    } finally {
      setToken("");
      setUser(null);
      setRepositories([]);
      setSelectedRepository(null);
      setPersonalTokens([]);
      setNewPat("");
    }
  }

  async function createPersonalToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNewPat("");
    try {
      const result = await request<{ token: PersonalToken; token_value: string }>("/api/v1/tokens", token, {
        method: "POST",
        body: JSON.stringify({
          name: patName,
          scopes: ["repo:read", "repo:write"],
          repositories: [patRepository],
          expires_in_days: Number(patLifetime),
        }),
      });
      setPersonalTokens(current => [result.token, ...current]);
      setNewPat(result.token_value);
      setPatName("");
      setNotice("Token CLI dibuat. Salin sekarang, secret ini hanya tersedia sekali.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Token CLI tidak dapat dibuat.");
    } finally {
      setBusy(false);
    }
  }

  async function revokePersonalToken(tokenId: string) {
    setBusy(true);
    setError("");
    try {
      await request(`/api/v1/tokens/${encodeURIComponent(tokenId)}`, token, { method: "DELETE" });
      setPersonalTokens(current => current.filter(item => item.token_id !== tokenId));
      if (newPat) setNewPat("");
      setNotice("Token dicabut.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Token tidak dapat dicabut.");
    } finally {
      setBusy(false);
    }
  }

  async function copyNewPat() {
    await navigator.clipboard.writeText(newPat);
    setNewPat("");
    setNotice("Secret disalin. Simpan di password manager atau secret lokal CLI.");
  }

  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="FlowState beranda">
          <span className="brand-mark" aria-hidden="true">F</span>
          <span>flowstate<span className="brand-period">.</span></span>
        </a>
        <div className="topbar-right">
          <span className="system-status"><span /> SELF-HOSTED</span>
          {user && <button className="text-button" onClick={logout}>Keluar</button>}
        </div>
      </header>

      {setupRequired === null ? <section className="auth-layout"><div className="auth-panel"><p className="eyebrow">FLOWSTATE</p><h2>Memeriksa status akun…</h2></div></section> : !user ? (
        <section className="auth-layout">
          <div className="intro-panel">
            <p className="eyebrow">CODE, IN ITS OWN FLOW</p>
            <h1>Riwayat kode,<br /><em>di tanganmu.</em></h1>
            <p className="intro-copy">Simpan perubahan, kerja lewat branch, dan ajukan pull request dari terminal. FlowState berjalan di server milikmu.</p>
            <div className="terminal-card" aria-label="Contoh alur CLI">
              <div className="terminal-head"><span /><span /><span /><small>TERMINAL</small></div>
              <pre><span className="muted">$</span> flow clone flowstate/website<br /><span className="muted">$</span> flow switch -c fitur-baru<br /><span className="muted">$</span> flow push<br /><span className="terminal-success">OK Branch dikirim ke server</span></pre>
            </div>
            <div className="assurance"><span>01</span><p>Repositori milikmu.<br /><strong>Server milikmu.</strong></p></div>
          </div>

          <div className="auth-panel">
            <div className="panel-kicker"><span className="kicker-line" /> AKUN FLOWSTATE</div>
            <h2>{setupRequired ? "Siapkan akun pemilik" : "Selamat datang kembali"}</h2>
            <p className="subheading">{setupRequired ? "Buat akun pertama untuk mengamankan FlowState." : "Masuk untuk menghubungkan CLI ke servermu."}</p>
            <form onSubmit={submitAccount} className="form">
              <label htmlFor="username">Username</label>
              <input id="username" value={username} onChange={event => setUsername(event.target.value.toLowerCase())} autoComplete="username" minLength={1} maxLength={63} pattern="[a-z0-9][a-z0-9_-]*" required placeholder="nama-kamu" />
              <label htmlFor="password">Kata sandi</label>
              <input id="password" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={setupRequired ? "new-password" : "current-password"} minLength={setupRequired ? 12 : 1} maxLength={256} required placeholder={setupRequired ? "Minimal 12 karakter" : "Kata sandi akun"} />
              {error && <p className="message error" role="alert">{error}</p>}
              {notice && <p className="message success" role="status">{notice}</p>}
              <button className="primary-button" type="submit" disabled={busy}>{busy ? "Tunggu sebentar…" : setupRequired ? "Buat akun pemilik" : "Masuk ke FlowState"}<Icon name="arrowUpRight" /></button>
            </form>
            <p className="fine-print">{setupRequired ? "Setup hanya tersedia untuk akun pertama. Setelah dibuat, pendaftaran publik ditutup." : "Akses repo memerlukan akun. Visibilitas privat dan publik akan hadir di tahap berikutnya."}</p>
          </div>
        </section>
      ) : (
        <section className="dashboard">
          {!selectedRepository && <div className="dashboard-heading">
            <div><p className="eyebrow">WORKSPACE / {user.username.toUpperCase()}</p><h1>Halo, {user.display_name}.</h1><p className="intro-copy">Buat repo di sini, lalu lanjutkan pekerjaan lewat CLI.</p></div>
            <div className="avatar" aria-hidden="true">{user.username.slice(0, 1).toUpperCase()}</div>
          </div>}
          {error && <p className="message error" role="alert">{error}</p>}
          {notice && <p className="message success" role="status">{notice}</p>}
          {selectedRepository ? <RepoBrowser repository={selectedRepository} token={token} onBack={() => setSelectedRepository(null)} /> : <div className="dashboard-grid">
            <section className="surface repo-surface">
              <div className="surface-heading"><div><p className="eyebrow">REPOSITORIES</p><h2>Repo kamu</h2></div><span className="count">{repositories.length.toString().padStart(2, "0")}</span></div>
              <form onSubmit={createRepository} className="repo-create">
                <label htmlFor="repo-name">Mulai repo baru</label>
                <div className="inline-form"><input id="repo-name" value={repoName} onChange={event => setRepoName(event.target.value.toLowerCase())} pattern="[a-z0-9][a-z0-9_-]*" maxLength={63} required placeholder="nama-repo" /><button className="dark-button" disabled={busy}>Buat repo <Icon name="plus" /></button></div>
              </form>
              <div className="repo-list">
                {repositories.length === 0 ? <div className="empty-state"><span className="empty-icon"><Icon name="repository" /></span><p>Belum ada repo.<br /><strong>Repo pertamamu mulai di sini.</strong></p></div> : repositories.map(repo => <button className="repo-row" key={`${repo.owner}/${repo.name}`} type="button" onClick={() => setSelectedRepository(repo)} aria-label={`Buka repo ${repo.owner}/${repo.name}`}><span className="repo-icon"><Icon name="repository" /></span><div className="repo-meta"><h3>{repo.owner}/{repo.name}</h3><p>Branch utama <code>{repo.default_branch}</code></p></div><span className="repo-badge">BUKA <Icon name="arrowUpRight" /></span></button>)}
              </div>
            </section>

            <section className="surface connect-surface">
              <p className="eyebrow">CLI CONNECTION</p><h2>Hubungkan terminalmu.</h2><p className="connect-copy">Gunakan credential sesi ini untuk autentikasi CLI. Simpan sebagai secret di perangkatmu.</p>
              <div className="credential-box"><span className="credential-label">SESI BROWSER · 12 JAM</span><code>Credential tersimpan di memori halaman ini</code><span className="green-dot" aria-label="Sesi aktif" /></div>
              <p className="token-note">Sesi browser tidak disimpan ke disk. Buat token CLI terpisah di bawah.</p>
              <div className="steps"><div><span>1</span><p>Pasang token sebagai <code>FORGE_TOKEN</code>.</p></div><div><span>2</span><p>Clone repo dengan CLI FlowState.</p></div></div>
              <div className="connection-foot"><span className="green-dot" /> Server terhubung <code>FlowState API</code></div>
              <div className="pat-section">
                <p className="eyebrow">PERSONAL ACCESS TOKENS</p><h3>Credential CLI</h3>
                <form className="form pat-form" onSubmit={createPersonalToken}>
                  <label htmlFor="pat-name">Nama perangkat</label><input id="pat-name" value={patName} onChange={event => setPatName(event.target.value)} maxLength={64} required placeholder="Laptop utama" />
                  <label htmlFor="pat-repo">Repo yang diizinkan</label><select id="pat-repo" value={patRepository} onChange={event => setPatRepository(event.target.value)} required><option value="">Pilih repo</option>{repositories.map(repo => <option key={`${repo.owner}/${repo.name}`} value={`${repo.owner}/${repo.name}`}>{repo.owner}/{repo.name}</option>)}</select>
                  <label htmlFor="pat-expiry">Masa berlaku</label><select id="pat-expiry" value={patLifetime} onChange={event => setPatLifetime(event.target.value)}><option value="7">7 hari</option><option value="30">30 hari</option><option value="90">90 hari</option></select>
                  <button className="dark-button" disabled={busy || repositories.length === 0}>Buat token CLI <Icon name="plus" /></button>
                </form>
                {newPat && <div className="new-token" role="status"><strong>Salin secret ini sekarang</strong><p>FlowState hanya menampilkannya saat dibuat.</p><code>{newPat}</code><button onClick={copyNewPat}>Salin lalu sembunyikan</button></div>}
                <div className="token-list">{personalTokens.map(item => <article className="token-row" key={item.token_id}><div><strong>{item.name}</strong><p>{item.repositories.join(", ")} · kedaluwarsa {new Date(item.expires_at).toLocaleDateString("id-ID")}</p></div><button className="revoke-button" disabled={busy} onClick={() => revokePersonalToken(item.token_id)}>Cabut</button></article>)}</div>
                {repositories.length === 0 && <p className="token-note">Buat repo dulu untuk menerbitkan token CLI.</p>}
              </div>
            </section>
          </div>}
        </section>
      )}
      <footer className="footer"><span>FLOWSTATE · PRIVATE BY DEFAULT</span><span>CODE WITH A CLEAR HEAD <span className="footer-mark"><Icon name="arrowUpRight" /></span></span></footer>
    </main>
  );
}



