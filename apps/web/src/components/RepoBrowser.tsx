"use client";

import { useEffect, useState } from "react";
import Icon from "./Icon";

type Repository = { owner: string; name: string; default_branch: string };
type Entry = { name: string; path: string; type: "directory" | "file"; blob: string | null };
type Crumb = { name: string; path: string };
type Browse = { repository: { owner: string; name: string }; branch: string; head: string | null; path: string; breadcrumbs: Crumb[]; entries: Entry[] };
type Blob = { path: string; size: number; preview: { kind: "text"; encoding: "utf-8"; content: string } | { kind: "unavailable"; reason: "binary" | "too_large" } };

type Props = { repository: Repository; token: string; onBack: () => void };

async function getJson<T>(url: string, token: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, cache: "no-store", signal });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new Error(payload?.error?.message ?? `Gagal memuat repo (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

export default function RepoBrowser({ repository, token, onBack }: Props) {
  const [branch, setBranch] = useState(repository.default_branch);
  const [branches, setBranches] = useState<string[]>([repository.default_branch]);
  const [path, setPath] = useState("");
  const [selectedFile, setSelectedFile] = useState("");
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [error, setError] = useState("");
  const [fileError, setFileError] = useState("");
  const base = `/api/v1/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}`;

  useEffect(() => {
    const controller = new AbortController();
    getJson<{ refs: Record<string, string | null> }>(`${base}/refs`, token, controller.signal)
      .then(result => setBranches(Object.keys(result.refs)))
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Branch tidak dapat dibaca."); });
    return () => controller.abort();
  }, [base, token]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setBrowse(null);
    const query = new URLSearchParams({ ref: branch, path });
    getJson<Browse>(`${base}/browse?${query}`, token, controller.signal)
      .then(setBrowse)
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Isi repo tidak dapat dibaca."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [base, token, branch, path]);

  useEffect(() => {
    if (!selectedFile) return;
    const controller = new AbortController();
    setFileLoading(true);
    setFileError("");
    setBlob(null);
    const query = new URLSearchParams({ ref: branch, path: selectedFile });
    getJson<Blob>(`${base}/blob?${query}`, token, controller.signal)
      .then(setBlob)
      .catch(cause => { if (!controller.signal.aborted) setFileError(cause instanceof Error ? cause.message : "File tidak dapat dibaca."); })
      .finally(() => { if (!controller.signal.aborted) setFileLoading(false); });
    return () => controller.abort();
  }, [base, token, branch, selectedFile]);

  function openDirectory(nextPath: string) {
    setSelectedFile("");
    setBlob(null);
    setPath(nextPath);
  }

  function chooseBranch(nextBranch: string) {
    setSelectedFile("");
    setBlob(null);
    setPath("");
    setBranch(nextBranch);
  }

  return (
    <section className="repo-browser" aria-label={`Isi repo ${repository.owner}/${repository.name}`}>
      <div className="repo-browser-top">
        <button type="button" className="browser-back" onClick={onBack}><Icon name="arrowLeft" /> Semua repo</button>
        <span className="browser-private"><Icon name="shield" /> Repo privat</span>
      </div>
      <div className="browser-title-row">
        <div><p className="repository-owner">{repository.owner} /</p><h1>{repository.name}</h1><p className="browser-subtitle">Jelajahi folder dan file pada snapshot branch yang dipilih.</p></div>
        <label className="branch-picker">Branch <select value={branch} onChange={event => chooseBranch(event.target.value)}>{branches.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
      </div>
      <div className="explorer-workbench">
      <div className="browser-shell">
        <div className="browser-toolbar">
          <nav aria-label="Lokasi folder" className="browser-crumbs">
            {(browse?.breadcrumbs ?? [{ name: "root", path: "" }]).map((crumb, index, all) => <span key={crumb.path || "root"}><button type="button" onClick={() => openDirectory(crumb.path)} aria-current={index === all.length - 1 ? "page" : undefined}>{crumb.name}</button>{index < all.length - 1 && <span aria-hidden="true">/</span>}</span>)}
          </nav>
          {browse?.head && <span className="browser-head" title={browse.head}>HEAD {browse.head.slice(0, 8)}</span>}
        </div>
        {error && <p className="browser-message browser-error" role="alert">{error}</p>}
        {loading && <p className="browser-message" role="status">Memuat isi repo…</p>}
        {!loading && browse && (browse.head === null ? <div className="browser-empty"><Icon name="folder" /><h2>Repo ini masih kosong.</h2><p>Buat commit pertama lewat CLI, lalu push ke branch {branch}.</p></div> : browse.entries.length === 0 ? <div className="browser-empty"><Icon name="folder" /><h2>Folder kosong.</h2><p>Belum ada file di lokasi ini.</p></div> : <div className="browser-entries" role="list">{browse.entries.map(entry => <div role="listitem" key={entry.path}><button type="button" className={`browser-entry ${selectedFile === entry.path ? "selected" : ""}`} aria-label={`${entry.type === "directory" ? "Buka folder" : "Buka pratinjau"} ${entry.name}`} aria-current={selectedFile === entry.path ? "true" : undefined} onClick={() => entry.type === "directory" ? openDirectory(entry.path) : setSelectedFile(entry.path)}><span className={`browser-entry-icon ${entry.type}`} aria-hidden="true"><Icon name={entry.type === "directory" ? "folder" : "file"} /></span><span className="browser-entry-name">{entry.name}</span><span className="browser-entry-type">{entry.type === "directory" ? "FOLDER" : "FILE"}</span><span className="browser-entry-arrow"><Icon name="arrowUpRight" /></span></button></div>)}</div>)}
      </div>
      {selectedFile && <section className="file-preview" aria-label={`Pratinjau ${selectedFile}`}>
        <div className="file-preview-heading"><div><p className="preview-label">Pratinjau file</p><h2>{selectedFile}</h2></div><button type="button" onClick={() => { setSelectedFile(""); setBlob(null); }} aria-label="Tutup pratinjau"><Icon name="close" /></button></div>
        {fileLoading && <p className="browser-message" role="status">Memuat file…</p>}
        {fileError && <p className="browser-message browser-error" role="alert">{fileError}</p>}
        {blob?.preview.kind === "text" && <pre className="file-content" tabIndex={0} aria-label={`Isi file ${selectedFile}`}><code>{blob.preview.content}</code></pre>}
        {blob?.preview.kind === "unavailable" && <p className="browser-message">{blob.preview.reason === "binary" ? "File biner tidak bisa ditampilkan sebagai teks." : "File terlalu besar untuk pratinjau."}</p>}
        {blob && <p className="file-size">{new Intl.NumberFormat("id-ID").format(blob.size)} byte</p>}
      </section>}
      {!selectedFile && <section className="preview-placeholder" aria-label="Pratinjau file"><Icon name="file" /><h2>Pilih file untuk mulai membaca.</h2><p>Buka file dari daftar untuk melihat isinya.<br />Preview teks akan terbuka di sini.</p><span>Snapshot branch <code>{branch}</code></span></section>}
      </div>
    </section>
  );
}
