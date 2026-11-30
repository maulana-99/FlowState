"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import RepoBrowser from "../components/RepoBrowser";
import { RepoInvitationInbox } from "../components/RepoCollaborators";
import AccountInvites from "../components/AccountInvites";
import InviteRegistration from "../components/InviteRegistration";
import DocsContent from "../components/DocsContent";
import Icon from "../components/Icon";
import { AuthEmblem, MotionButton, MotionForm, MotionSection, MotionSelection, RepositoryTile } from "../components/MotionEffects";
import { request } from "./request";
import { submitAccount as submitAccountRequest } from "./account-submission";
import { FlowStateMark } from "../components/FlowStateMark";

type Repository = { owner: string; name: string; default_branch: string; role?: "owner" | "read" | "write" };
type User = { username: string; display_name: string };
type WorkspaceView = "repositories" | "access" | "docs";
type PersonalToken = { token_id: string; name: string; scopes: string[]; repositories: string[]; created_at: string; expires_at: string };

export default function Home() {
  const [token, setTokenState] = useState("");
  const session = useRef<{ token: string; controller: AbortController } | null>(null);
  const setToken = useCallback((value: string) => {
    session.current?.controller.abort();
    session.current = value ? { token: value, controller: new AbortController() } : null;
    setTokenState(value);
  }, []);
  const [user, setUser] = useState<User | null>(null);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [selectedRepository, setSelectedRepository] = useState<Repository | null>(null);
  const [personalTokens, setPersonalTokens] = useState<PersonalToken[]>([]);
  const [setupRequired, setSetupRequired] = useState<boolean | null>(null);
  const [showInviteRegistration, setShowInviteRegistration] = useState(false);
  const [canManageInvites, setCanManageInvites] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [bootstrapSecret, setBootstrapSecret] = useState("");
  const [repoName, setRepoName] = useState("");
  const [patName, setPatName] = useState("");
  const [patRepository, setPatRepository] = useState("");
  const [patScope, setPatScope] = useState("repo:read");
  const patCanWrite = repositories.some(repo => `${repo.owner}/${repo.name}` === patRepository && (repo.role === "write" || repo.owner === user?.username));
  const [patLifetime, setPatLifetime] = useState("30");
  const [newPat, setNewPat] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("repositories");
  const [showRepositoryForm, setShowRepositoryForm] = useState(false);
  const [repositoryFilter, setRepositoryFilter] = useState("");
  const [repositoryLayout, setRepositoryLayout] = useState<"grid" | "list">("list");
  const filteredRepositories = repositories.filter(repo => `${repo.owner}/${repo.name}`.toLowerCase().includes(repositoryFilter.toLowerCase()));
  const workAreaRef = useRef<HTMLDivElement>(null);
  const repoToggleRef = useRef<HTMLButtonElement>(null);
  const signedInUsername = workspaceReady ? user?.username : undefined;

  const clearSession = useCallback(() => {
    setToken("");
    setUser(null);
    setWorkspaceReady(false);
    setCanManageInvites(false);
    setRepositories([]);
    setSelectedRepository(null);
    setPersonalTokens([]);
    setNewPat("");
    setPatRepository("");
    setPatName("");
    setRepoName("");
    setRepositoryFilter("");
    setWorkspaceView("repositories");
    setShowRepositoryForm(false);
    setBusy(false);
    setError("");
    setNotice("");
  }, [setToken]);

  useEffect(() => {
    if (signedInUsername) workAreaRef.current?.focus();
  }, [workspaceView, selectedRepository, signedInUsername]);

  useEffect(() => {
    if (!showRepositoryForm) repoToggleRef.current?.focus();
  }, [showRepositoryForm]);

  useEffect(() => {
    request<{ setup_required: boolean }>("/api/v1/setup/status")
      .then(status => setSetupRequired(status.setup_required))
      .catch(cause => {
        setError(cause instanceof Error ? cause.message : "Status setup tidak dapat dibaca.");
        setSetupRequired(false);
      });
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([
      request<{ user: User; can_manage_account_invites?: boolean }>("/api/v1/me", token, options),
      request<{ items: Repository[] }>("/api/v1/repos", token, options),
      request<{ items: PersonalToken[] }>("/api/v1/tokens", token, options),
    ]).then(([account, repoList, tokens]) => {
      if (controller.signal.aborted || session.current?.token !== token) return;
      setUser(account.user);
      setCanManageInvites(account.can_manage_account_invites === true);
      setRepositories(repoList.items);
      setPersonalTokens(tokens.items);
      setWorkspaceReady(true);
    }).catch(() => {
      if (controller.signal.aborted || session.current?.token !== token) return;
      clearSession();
      setError("Workspace gagal dimuat. Silakan masuk kembali.");
    });
    return () => controller.abort();
  }, [token, clearSession]);

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (setupRequired === null) return;
    await submitAccountRequest(
      { setupRequired, username, password, bootstrapSecret }, request,
      { setBusy, setError, setNotice, setSetupRequired, setPassword, setBootstrapSecret, setUser, setToken },
    );
  }

  async function refreshRepositories(currentToken: string) {
    const active = session.current;
    if (!active || active.token !== currentToken) return;
    const updated = await request<{ items: Repository[] }>("/api/v1/repos", currentToken, { signal: active.controller.signal });
    if (session.current === active) setRepositories(updated.items);
  }

  async function createRepository(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const active = session.current;
    if (!active || active.token !== token || busy) return;
    setBusy(true);
    setError("");
    try {
      await request("/api/v1/repos", token, {
        method: "POST",
        body: JSON.stringify({ name: repoName }), signal: active.controller.signal,
      });
      await refreshRepositories(token);
      if (session.current !== active) return;
      setRepoName("");
      setShowRepositoryForm(false);
      setNotice("Repo dibuat dan siap di-clone dari CLI.");
    } catch (cause) {
      if (session.current === active) setError(cause instanceof Error ? cause.message : "Repo tidak dapat dibuat.");
    } finally {
      if (session.current === active) setBusy(false);
    }
  }

  async function logout() {
    clearSession();
    try {
      await request("/api/v1/session", token, { method: "DELETE" });
    } catch {
      if (!session.current) setError("Keluar dari browser, tetapi pencabutan sesi di server belum terkonfirmasi.");
    }
  }

  async function createPersonalToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const active = session.current;
    if (!active || active.token !== token || busy) return;
    setBusy(true);
    setError("");
    setNewPat("");
    try {
      const result = await request<{ token: PersonalToken; token_value: string }>("/api/v1/tokens", token, {
        method: "POST",
        signal: active.controller.signal,
        body: JSON.stringify({
          name: patName,
          scopes: [patCanWrite ? patScope : "repo:read"],
          repositories: [patRepository],
          expires_in_days: Number(patLifetime),
        }),
      });
      if (session.current !== active) return;
      setPersonalTokens(current => [result.token, ...current]);
      setNewPat(result.token_value);
      setPatName("");
      setNotice("Token CLI dibuat. Salin sekarang, secret ini hanya tersedia sekali.");
    } catch (cause) {
      if (session.current === active) setError(cause instanceof Error ? cause.message : "Token CLI tidak dapat dibuat.");
    } finally {
      if (session.current === active) setBusy(false);
    }
  }

  async function revokePersonalToken(tokenId: string) {
    const active = session.current;
    if (!active || active.token !== token || busy) return;
    setBusy(true);
    setError("");
    try {
      await request(`/api/v1/tokens/${encodeURIComponent(tokenId)}`, token, { method: "DELETE", signal: active.controller.signal });
      if (session.current !== active) return;
      setPersonalTokens(current => current.filter(item => item.token_id !== tokenId));
      if (newPat) setNewPat("");
      setNotice("Token dicabut.");
    } catch (cause) {
      if (session.current === active) setError(cause instanceof Error ? cause.message : "Token tidak dapat dicabut.");
    } finally {
      if (session.current === active) setBusy(false);
    }
  }

  async function copyNewPat() {
    await navigator.clipboard.writeText(newPat);
    setNewPat("");
    setNotice("Secret disalin. Simpan di password manager atau secret lokal CLI.");
  }

  function navigate(view: WorkspaceView) {
    setWorkspaceView(view);
    setSelectedRepository(null);
  }

  if (user && !workspaceReady) return <main className="app-shell is-auth">
    <section className="account-stage">
      <div className="account-card"><p role="status">Memuat workspace…</p><button type="button" className="text-button" onClick={logout}>Keluar</button></div>
    </section>
  </main>;

  return (
    <main className={`app-shell${user ? " is-workspace" : " is-auth"}${selectedRepository ? " has-open-repository" : workspaceView === "docs" ? " is-wide-canvas" : ""}`}>
      <a className="skip-link" href="#workspace-content">Lewati ke konten</a>
      {user && <header className="app-header">
        <a className="brand" href="/" aria-label="FlowState beranda"><span className="brand-mark" aria-hidden="true"><FlowStateMark /></span>flowstate<span className="brand-period">.</span></a>
        <span className="header-context">{user ? (selectedRepository ? `${selectedRepository.owner} / ${selectedRepository.name}` : workspaceView === "access" ? "Token CLI" : workspaceView === "docs" ? "Dokumentasi" : `Halo, ${user.display_name}.`) : "Workspace pribadi"}</span>
        <div className="header-trailing"><span className="self-hosted"><Icon name="shield" /> Self-hosted</span>{user && <button className="text-button" onClick={logout}>Keluar</button>}</div>
      </header>}

      {!user ? <section className="account-stage" id="workspace-content" tabIndex={-1}>
        {setupRequired === null ? <p className="account-loading" role="status">Memeriksa status akun…</p> : <>
          <MotionSection className="account-card" aria-labelledby="account-title">
            <AuthEmblem><FlowStateMark /></AuthEmblem>
            <h1 id="account-title">{setupRequired ? "Siapkan akun pemilik" : showInviteRegistration ? "Daftar dengan undangan" : "Masuk ke FlowState"}</h1>
            {!setupRequired && showInviteRegistration ? <InviteRegistration
              onBack={() => setShowInviteRegistration(false)}
              onCreated={createdUsername => {
                setUsername(createdUsername);
                setShowInviteRegistration(false);
                setNotice("Akun dibuat. Masuk dengan kata sandi yang baru.");
              }}
            /> : <>
            <p className="account-description">{setupRequired ? "Buat akun pertama untuk mengamankan FlowState." : "Ruang privat untuk kodemu."}</p>
            <form onSubmit={submitAccount} className="form" aria-busy={busy}>
              <label htmlFor="username">Username</label>
              <input id="username" value={username} onChange={event => setUsername(event.target.value.toLowerCase())} autoComplete="username" minLength={1} maxLength={63} pattern="[a-z0-9][a-z0-9_-]*" required placeholder="nama-kamu" />
              <label htmlFor="password">Kata sandi</label>
              <input id="password" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={setupRequired ? "new-password" : "current-password"} minLength={setupRequired ? 12 : 1} maxLength={256} required placeholder={setupRequired ? "Minimal 12 karakter" : "Kata sandi akun"} />
              {setupRequired && <><label htmlFor="bootstrap-secret">Secret bootstrap operator</label><input id="bootstrap-secret" type="password" value={bootstrapSecret} onChange={event => setBootstrapSecret(event.target.value)} autoComplete="off" spellCheck={false} autoCapitalize="none" minLength={64} maxLength={64} pattern="[0-9a-f]{64}" required aria-describedby="bootstrap-help" /><p id="bootstrap-help" className="fine-print">Gunakan secret dari operator server, bukan kata sandi akun. Secret hanya dikirim saat setup.</p></>}
              {error && <p className="message error" role="alert">{error}</p>}
              {notice && <p className="message success" role="status">{notice}</p>}
              <MotionButton className="primary-button" type="submit" aria-label={setupRequired ? "Buat akun pemilik" : "Masuk ke FlowState"} disabled={busy}>{busy ? "Memproses…" : setupRequired ? "Buat akun pemilik" : "Masuk"}<Icon name="arrowRight" /></MotionButton>
            </form>
            <p className="account-footnote"><Icon name="shield" />{setupRequired ? "Pendaftaran publik ditutup setelah setup." : "Sesi hanya disimpan di halaman ini."}</p>
            {!setupRequired && <button type="button" className="text-button" disabled={busy} onClick={() => {
              setError(""); setNotice(""); setPassword(""); setShowInviteRegistration(true);
            }}>Daftar dengan undangan</button>}
            </>}
            <p className="account-docs-link"><a href="/docs">Baca dokumentasi</a></p>
          </MotionSection>
        </>}
      </section> : <div className="workspace-layout">
        <aside className="navigation-rail" aria-label="Navigasi utama">
          <nav aria-label="Workspace">
            <button className={`rail-link${workspaceView === "repositories" ? " active" : ""}`} title="Repositori" aria-label="Repositori" aria-current={workspaceView === "repositories" ? "page" : undefined} onClick={() => navigate("repositories")}><Icon name="repository" /><span className="rail-label">Repo</span>{workspaceView === "repositories" && <MotionSelection />}</button>
            <button className={`rail-link${workspaceView === "access" ? " active" : ""}`} title="Akses token CLI" aria-label="Akses token CLI" aria-current={workspaceView === "access" ? "page" : undefined} onClick={() => navigate("access")}><Icon name="key" /><span className="rail-label">Akses</span>{workspaceView === "access" && <MotionSelection />}</button>
            <button className={`rail-link${workspaceView === "docs" ? " active" : ""}`} title="Dokumentasi" aria-label="Dokumentasi" aria-current={workspaceView === "docs" ? "page" : undefined} onClick={() => navigate("docs")}><Icon name="book" /><span className="rail-label">Docs</span>{workspaceView === "docs" && <MotionSelection />}</button>
          </nav>
          <span className="avatar" title={user.username} aria-label={`Pemilik: ${user.username}`}>{user.username.slice(0, 1).toUpperCase()}</span>
        </aside>
        {!selectedRepository && workspaceView !== "docs" && <aside className="library-sidebar" aria-label="Daftar repositori">
          <div className="library-owner"><strong>{user.username}</strong><span>Workspace pribadi</span></div>
          <label className="repository-search"><Icon name="repository" /><span className="sr-only">Cari repositori</span><input value={repositoryFilter} onChange={event => setRepositoryFilter(event.target.value)} placeholder="Cari repositori…" type="search" /></label>
          <div className="library-heading"><span>Repositori</span><span>{repositories.length}</span></div>
          <nav aria-label="Repositori">{filteredRepositories.map(repo => <button className="library-repository" key={`${repo.owner}/${repo.name}`} onClick={() => { setWorkspaceView("repositories"); setSelectedRepository(repo); }} aria-label={`Buka repo ${repo.owner}/${repo.name}`}><Icon name="folder" /><span>{repo.name}</span></button>)}</nav>
          {filteredRepositories.length === 0 && <p className="library-empty">{repositories.length === 0 ? "Belum ada repositori." : "Tidak ada hasil."}</p>}
          <div className="library-foot"><Icon name="shield" /><span>Private workspace</span><code>forge-v1</code></div>
        </aside>}
        <div className="work-area" id="workspace-content" ref={workAreaRef} tabIndex={-1}>
          {error && <p className="message error" role="alert">{error}</p>}
          {notice && <p className="message success" role="status">{notice}</p>}
          {selectedRepository ? <RepoBrowser key={`${selectedRepository.owner}/${selectedRepository.name}`} repository={selectedRepository} token={token} canManage={selectedRepository.owner === user.username} onBack={() => setSelectedRepository(null)} /> : workspaceView === "repositories" ? <MotionSection className="repository-home" aria-labelledby="repositories-title">
            <div className="page-heading"><div><p className="page-eyebrow">WORKSPACE / REPOSITORI</p><h1 id="repositories-title">Repositori</h1><p>Kelola repo privat dan jelajahi kodemu.</p></div><MotionButton className="primary-button compact" ref={repoToggleRef} onClick={() => setShowRepositoryForm(value => !value)} aria-expanded={showRepositoryForm} aria-controls="repo-composer" disabled={busy}>{showRepositoryForm ? "Batal" : "Repo baru"}<Icon name={showRepositoryForm ? "close" : "plus"} /></MotionButton></div>
            {showRepositoryForm && <MotionForm className="repo-composer" id="repo-composer" onSubmit={createRepository}><div><label htmlFor="repo-name">Nama repo baru</label><p>Privat dan hanya dapat diakses olehmu.</p></div><div className="inline-form"><input id="repo-name" value={repoName} onChange={event => setRepoName(event.target.value.toLowerCase())} pattern="[a-z0-9][a-z0-9_-]*" maxLength={63} required placeholder="nama-repo" autoFocus /><MotionButton className="dark-button" disabled={busy}>Buat repo<Icon name="plus" /></MotionButton></div></MotionForm>}
            <div className="mobile-repository-search"><label className="repository-search"><Icon name="repository" /><span className="sr-only">Cari repositori</span><input value={repositoryFilter} onChange={event => setRepositoryFilter(event.target.value)} placeholder="Cari repositori…" type="search" /></label></div>
            <RepoInvitationInbox token={token} onAccepted={() => refreshRepositories(token)} />
            <div className="repository-collection">
              <div className="collection-heading"><h2>Repo yang bisa kamu akses <span>{filteredRepositories.length}</span></h2><div className="view-switch" aria-label="Tampilan repositori"><button aria-pressed={repositoryLayout === "grid"} onClick={() => setRepositoryLayout("grid")}>Grid</button><button aria-pressed={repositoryLayout === "list"} onClick={() => setRepositoryLayout("list")}>Daftar</button></div></div>
              {filteredRepositories.length === 0 ? <div className="repository-empty"><Icon name="folder" /><h2>{repositories.length === 0 ? "Ruang untuk ide pertamamu." : "Belum ketemu."}</h2><p>{repositories.length === 0 ? "Buat repo privat, lalu mulai dari terminal." : "Coba nama repositori yang lain."}</p></div> : <div className={`repository-grid${repositoryLayout === "list" ? " as-list" : ""}`}>{filteredRepositories.map(repo => <RepositoryTile key={`${repo.owner}/${repo.name}`} className="repo-row" onClick={() => setSelectedRepository(repo)} aria-label={`Buka repo ${repo.owner}/${repo.name}`}><span className="folder-glyph" aria-hidden="true"><Icon name="repository" /></span><span className="repo-card-name"><strong>{repo.name}</strong><span>{repo.owner}</span></span><span className="repo-card-branch"><Icon name="branch" /><code>{repo.default_branch}</code></span><span className="repo-card-private"><Icon name="shield" /> Privat</span><span className="repo-card-arrow"><Icon name="arrowUpRight" /></span></RepositoryTile>)}</div>}
            </div>
            <div className="workspace-hint"><Icon name="terminal" /><p>Bangun dari terminal. Jelajahi di sini.</p><button onClick={() => navigate("access")}>Hubungkan CLI <Icon name="arrowUpRight" /></button></div>
          </MotionSection> : workspaceView === "docs" ? <DocsContent headingId="workspace-docs-title" eyebrow="WORKSPACE / DOKUMENTASI" /> : <MotionSection className="access-home" aria-labelledby="cli-title">
            <div className="page-heading"><div><p className="page-eyebrow">WORKSPACE / AKSES</p><h1 id="cli-title">Token CLI</h1><p>Akses yang kamu pilih. Untuk perangkat yang kamu percaya.</p></div></div>
            <div className="access-layout"><div className="access-explainer"><Icon name="terminal" /><h2>Dari terminal ke workspace-mu.</h2><p>Token CLI terpisah dari sesi browser. Setiap token dibatasi ke repo yang kamu pilih, dengan akses baca dan tulis.</p><ol><li>Buat token untuk perangkatmu.</li><li>Simpan sebagai <code>FORGE_TOKEN</code>.</li><li>Clone repo lewat CLI FlowState.</li></ol><p className="fine-print">Secret hanya ditampilkan saat dibuat. Simpan di password manager atau secret lokal, bukan di dalam repo.</p></div>
              <div className="access-controls"><section className="token-composer" aria-labelledby="token-create-title"><h2 id="token-create-title">Buat token baru</h2><form className="form" onSubmit={createPersonalToken}>
                <label htmlFor="pat-name">Nama perangkat</label><input id="pat-name" value={patName} onChange={event => setPatName(event.target.value)} maxLength={64} required placeholder="Laptop utama" />
                <label htmlFor="pat-repo">Repo yang diizinkan</label><span className="select-control"><select id="pat-repo" value={patRepository} onChange={event => { setPatRepository(event.target.value); setPatScope("repo:read"); }} required><option value="">Pilih repo</option>{repositories.map(repo => <option key={`${repo.owner}/${repo.name}`} value={`${repo.owner}/${repo.name}`}>{repo.owner}/{repo.name}</option>)}</select></span>
                <label htmlFor="pat-scope">Izin token</label><span className="select-control"><select id="pat-scope" value={patCanWrite ? patScope : "repo:read"} onChange={event => setPatScope(event.target.value)}><option value="repo:read">Read</option>{patCanWrite && <option value="repo:write">Write</option>}</select></span>
                <label htmlFor="pat-expiry">Masa berlaku</label><span className="select-control"><select id="pat-expiry" value={patLifetime} onChange={event => setPatLifetime(event.target.value)}><option value="7">7 hari</option><option value="30">30 hari</option><option value="90">90 hari</option></select></span>
                <MotionButton className="primary-button" disabled={busy || repositories.length === 0}>Buat token CLI<Icon name="plus" /></MotionButton>
              </form>{repositories.length === 0 && <p className="fine-print">Buat repo dulu untuk menerbitkan token CLI.</p>}</section>
              {newPat && <div className="new-token" role="status"><strong>Salin secret ini sekarang</strong><p>FlowState hanya menampilkannya saat dibuat.</p><code>{newPat}</code><button onClick={copyNewPat}>Salin lalu sembunyikan</button></div>}
              <section className="token-inventory" aria-labelledby="tokens-title"><h2 id="tokens-title">Token aktif <span>{personalTokens.length}</span></h2>{personalTokens.length === 0 ? <p className="token-empty">Belum ada token. Perangkatmu belum memiliki akses CLI.</p> : personalTokens.map(item => <article className="token-row" key={item.token_id}><div><strong>{item.name}</strong><p>{item.repositories.join(", ")} · kedaluwarsa {new Date(item.expires_at).toLocaleDateString("id-ID")}</p></div><button className="revoke-button" disabled={busy} onClick={() => revokePersonalToken(item.token_id)}>Cabut</button></article>)}</section></div>
            </div>
            {canManageInvites && <AccountInvites token={token} />}
          </MotionSection>}
        </div>
      </div>}
    </main>
  );
}
