"use client";

import type { ReactNode, Ref } from "react";
import Icon from "./Icon";
import { MotionButton, MotionSection, RepositoryTile } from "./MotionEffects";

type Repository = { owner: string; name: string; default_branch: string; role?: "owner" | "read" | "write" };
type Props = {
  repositories: Repository[];
  username: string;
  tokenCount: number;
  filter: string;
  onFilterChange: (value: string) => void;
  layout: "grid" | "list";
  onLayoutChange: (value: "grid" | "list") => void;
  onOpen: (repository: Repository) => void;
  onCreate: () => void;
  onAccess: () => void;
  onDocs: () => void;
  creating: boolean;
  busy: boolean;
  createButtonRef: Ref<HTMLButtonElement>;
  children: ReactNode;
};

const roleLabel = (repo: Repository, username: string) => repo.owner === username || repo.role === "owner" ? "Pemilik" : repo.role === "write" ? "Write" : repo.role === "read" ? "Read" : "";

export default function RepositoryOverview({ repositories, username, tokenCount, filter, onFilterChange, layout, onLayoutChange, onOpen, onCreate, onAccess, onDocs, creating, busy, createButtonRef, children }: Props) {
  const owned = repositories.filter(repo => repo.owner === username).length;
  const filtered = repositories.filter(repo => `${repo.owner}/${repo.name}`.toLowerCase().includes(filter.toLowerCase()));
  const first = repositories[0];
  const cloneCommand = first ? `flow clone ${first.owner}/${first.name} ${first.name}` : "flow --help";

  return <MotionSection className="repository-home" aria-labelledby="repositories-title">
    <div className="page-heading overview-heading">
      <div><h1 id="repositories-title">Repositori</h1><p>Kelola repo privat dan jelajahi kodemu.</p></div>
      <span className="workspace-format"><Icon name="repository" /> forge-v1</span>
    </div>
    <dl className="overview-summary" aria-label="Ringkasan workspace">
      <div><dt><Icon name="repository" /> Total repositori</dt><dd>{repositories.length}</dd></div>
      <div><dt><Icon name="folder" /> Milikmu</dt><dd>{owned}</dd></div>
      <div><dt><Icon name="inbox" /> Dibagikan kepadamu</dt><dd>{repositories.length - owned}</dd></div>
      <div><dt><Icon name="key" /> Token CLI</dt><dd>{tokenCount}</dd></div>
    </dl>
    <div className="overview-columns">
      <div className="overview-main">
        <section className="quick-actions" aria-labelledby="quick-actions-title">
          <h2 className="panel-heading" id="quick-actions-title"><Icon name="terminal" /> Aksi cepat</h2>
          <div className="quick-action-list">
            <MotionButton ref={createButtonRef} className={`quick-action${creating ? " is-selected" : ""}`} onClick={onCreate} aria-expanded={creating} aria-controls="repo-composer" disabled={busy}><Icon name={creating ? "close" : "plus"} /><span><strong>{creating ? "Batal membuat repo" : "Repo baru"}</strong><small>Buat repositori privat</small></span></MotionButton>
            <button type="button" className="quick-action" onClick={onAccess}><Icon name="key" /><span><strong>Token CLI</strong><small>Hubungkan perangkatmu</small></span></button>
          </div>
        </section>
        {children}
        <section className="repository-collection" aria-labelledby="collection-title">
          <div className="collection-heading"><h2 id="collection-title"><Icon name="repository" /> Semua repositori <span>{filtered.length}</span></h2><div className="view-switch" aria-label="Tampilan repositori"><button type="button" title="Grid" aria-label="Tampilan grid" aria-pressed={layout === "grid"} onClick={() => onLayoutChange("grid")}><Icon name="grid" /></button><button type="button" title="Daftar" aria-label="Tampilan daftar" aria-pressed={layout === "list"} onClick={() => onLayoutChange("list")}><Icon name="list" /></button></div></div>
          <div className="mobile-repository-search"><label className="repository-search"><Icon name="search" /><span className="sr-only">Cari repositori</span><input value={filter} onChange={event => onFilterChange(event.target.value)} placeholder="Cari repositori…" type="search" /></label></div>
          {filtered.length === 0 ? <div className="repository-empty"><Icon name="folder" /><h3>{repositories.length === 0 ? "Belum ada repositori." : "Tidak ada hasil."}</h3><p>{repositories.length === 0 ? "Buat repo privat, lalu mulai dari terminal." : "Coba nama repositori yang lain."}</p>{filter && <button type="button" className="text-button" onClick={() => onFilterChange("")}>Hapus pencarian</button>}</div> : <div className={`repository-grid${layout === "list" ? " as-list" : ""}`}>
            {filtered.map(repo => <RepositoryTile key={`${repo.owner}/${repo.name}`} className="repo-row" onClick={() => onOpen(repo)} aria-label={`Buka repo ${repo.owner}/${repo.name}`}><span className="folder-glyph" aria-hidden="true"><Icon name="repository" /></span><span className="repo-card-name"><strong>{repo.name}</strong><span>{repo.owner}{roleLabel(repo, username) && ` · ${roleLabel(repo, username)}`}</span></span><span className="repo-card-branch"><Icon name="branch" /><code>{repo.default_branch}</code></span><span className="repo-card-private"><Icon name="shield" /> Privat</span><span className="repo-card-arrow"><Icon name="chevronRight" /></span></RepositoryTile>)}
          </div>}
          <div className="collection-footer"><span>{filtered.length} dari {repositories.length} repositori</span><span><Icon name="shield" /> Privat</span></div>
        </section>
      </div>
      <aside className="overview-aside" aria-label="Panduan workspace">
        <section className="terminal-guide">
          <h2 className="panel-heading"><Icon name="terminal" /> Mulai dari terminal</h2>
          <div className="terminal-guide-body"><p>{first ? "Clone repo dengan CLI FlowState." : "Kenali perintah CLI FlowState."}</p><pre tabIndex={0} aria-label="Contoh perintah CLI"><code><span aria-hidden="true">$ </span>{cloneCommand}</code></pre><p className="fine-print">{first ? "Konfigurasikan server dan FORGE_TOKEN terlebih dahulu. Jangan simpan token di dalam repo." : "Buat repo dan token CLI untuk mulai bekerja dari perangkatmu."}</p><button type="button" className="guide-link" onClick={onDocs}>Buka dokumentasi <Icon name="arrowUpRight" /></button></div>
        </section>
        <section className="workspace-details">
          <h2 className="panel-heading"><Icon name="shield" /> Workspace</h2>
          <dl><div><dt>Akun</dt><dd>{username}</dd></div><div><dt>Format VCS</dt><dd>forge-v1</dd></div><div><dt>Visibilitas repo</dt><dd>Privat</dd></div></dl>
          <p>Akses kolaborator dikelola melalui undangan di pengaturan masing-masing repo.</p>
        </section>
      </aside>
    </div>
  </MotionSection>;
}
