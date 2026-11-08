(() => {
  'use strict';

  const API = '/api/v1';
  const app = document.querySelector('#app');
  const state = {
    user: null,
    csrf: sessionStorage.getItem('forge.csrf') || '',
    authMode: 'login',
    authMessage: '',
    authError: '',
    view: 'repos',
    repos: [],
    tokens: [],
    repoKey: null,
    repo: null,
    branches: [],
    branch: '',
    repoTab: 'code',
    path: '',
    file: null,
    pageError: '',
    busy: false,
    modal: '',
    secret: '',
    toast: ''
  };

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const initials = name => (String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('') || '?').toUpperCase();
  const humanDate = value => {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
  };
  const shortHash = value => value ? String(value).slice(0, 10) : 'unborn';
  const qs = value => encodeURIComponent(value || '');

  async function api(path, options = {}) {
    const method = options.method || 'GET';
    const headers = new Headers(options.headers || {});
    headers.set('Accept', 'application/json');
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    if (mutating && state.csrf) headers.set('X-CSRF-Token', state.csrf);
    const response = await fetch(`${API}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    if (response.status === 204) return null;
    const text = await response.text();
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); } catch { payload = null; }
    }
    if (!response.ok) {
      const error = new Error(payload?.error?.message || `Request failed (${response.status}).`);
      error.status = response.status;
      error.code = payload?.error?.code || '';
      if (response.status === 401) {
        state.user = null;
        state.csrf = '';
        sessionStorage.removeItem('forge.csrf');
      }
      throw error;
    }
    return payload;
  }

  function toast(message, error = false) {
    state.toast = message;
    render();
    const region = document.querySelector('.toast-region');
    if (region) region.innerHTML = `<div class="toast${error ? ' error' : ''}" role="status">${esc(message)}</div>`;
    window.setTimeout(() => {
      state.toast = '';
      const current = document.querySelector('.toast-region');
      if (current) current.innerHTML = '';
    }, 3500);
  }

  function setError(message) {
    state.pageError = message || '';
    render();
  }

  function errorNotice() {
    return state.pageError ? `<div class="notice error" role="alert">${esc(state.pageError)}</div>` : '';
  }

  function button(action, label, cls = 'button', extra = '') {
    return `<button type="button" class="${cls}" data-action="${esc(action)}" ${extra}>${label}</button>`;
  }

  function renderAuth() {
    const setup = state.authMode === 'setup';
    app.innerHTML = `
      <div class="auth-shell">
        <aside class="auth-aside">
          <a class="brand" href="#" aria-label="Forge home"><span class="brand-mark small" aria-hidden="true">F</span><span>forge</span></a>
          <div class="auth-copy">
            <p class="eyebrow">Your code, your rules</p>
            <h1>A private home for the things you build.</h1>
            <p>Keep your repositories on your own server. Forge uses its own versioned format, <code>forge-v1</code>; it does not claim Git compatibility.</p>
          </div>
          <div class="auth-foot">Self-hosted · Private by default · Built for small teams</div>
        </aside>
        <main class="auth-panel-wrap" id="main">
          <section class="auth-panel" aria-labelledby="auth-title">
            <p class="eyebrow">${setup ? 'First run' : 'Welcome back'}</p>
            <h2 id="auth-title">${setup ? 'Set up your forge' : 'Sign in to Forge'}</h2>
            <p>${setup ? 'Create the first owner account. Setup closes after this account is created.' : 'Sign in to open your private repositories.'}</p>
            <div class="auth-switch" role="group" aria-label="Authentication mode">
              <button type="button" data-action="auth-mode" data-mode="login" aria-pressed="${!setup}">Sign in</button>
              <button type="button" data-action="auth-mode" data-mode="setup" aria-pressed="${setup}">First-time setup</button>
            </div>
            ${state.authMessage ? `<div class="notice" role="status">${esc(state.authMessage)}</div>` : ''}
            ${state.authError ? `<div class="notice error" role="alert">${esc(state.authError)}</div>` : ''}
            <form class="form-stack" data-form="${setup ? 'setup' : 'login'}" novalidate>
              ${setup ? `<div class="field"><label for="display-name">Display name</label><input id="display-name" name="display_name" autocomplete="name" required maxlength="80" placeholder="Your name"></div>` : ''}
              <div class="field"><label for="username">Username</label><input id="username" name="username" autocomplete="username" required maxlength="39" autocapitalize="none" spellcheck="false" placeholder="e.g. maulana"></div>
              <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="12" ${setup ? 'minlength="12"' : ''} placeholder="${setup ? 'At least 12 characters' : 'Your password'}"></div>
              <p class="message" data-message></p>
              <button class="button full" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? 'Please wait…' : setup ? 'Create owner account' : 'Sign in'} <span aria-hidden="true">→</span></button>
            </form>
          </section>
        </main>
      </div>`;
    app.setAttribute('aria-busy', 'false');
  }

  function renderShell() {
    const active = state.view;
    const title = active === 'tokens' ? 'Access tokens' : active === 'repo' ? (state.repo?.name || 'Repository') : 'Repositories';
    app.innerHTML = `
      <div class="app-shell">
        <aside class="sidebar" aria-label="Main navigation">
          <a class="brand" href="#" data-action="go-repos"><span class="brand-mark small" aria-hidden="true">F</span><span class="brand-word">forge</span></a>
          <p class="nav-label">Workspace</p>
          <nav class="side-nav">
            <button data-action="go-repos" aria-current="${active === 'repos' || active === 'repo' ? 'page' : 'false'}"><span class="nav-icon" aria-hidden="true">▦</span><span class="nav-text">Repositories</span></button>
            <button data-action="go-tokens" aria-current="${active === 'tokens' ? 'page' : 'false'}"><span class="nav-icon" aria-hidden="true">⌘</span><span class="nav-text">Access tokens</span></button>
          </nav>
          <div class="sidebar-bottom">
            <div class="format-card"><strong>forge-v1</strong><p>Forge's own version control format. Git clone and push are not supported.</p></div>
            <div class="user-card"><span class="avatar" aria-hidden="true">${esc(initials(state.user?.display_name || state.user?.username))}</span><div class="user-meta"><strong>${esc(state.user?.display_name || state.user?.username)}</strong><span>@${esc(state.user?.username)}</span></div><button class="signout" type="button" data-action="logout" aria-label="Sign out" title="Sign out">↗</button></div>
          </div>
        </aside>
        <div class="main-wrap">
          <header class="topbar"><div class="breadcrumb"><span>Forge</span><span aria-hidden="true">/</span><strong>${esc(title)}</strong></div><span class="topbar-note">Private workspace</span></header>
          <main id="main" class="content">${renderContent()}</main>
        </div>
      </div>
      <div class="toast-region" aria-live="polite" aria-atomic="true">${state.toast ? `<div class="toast" role="status">${esc(state.toast)}</div>` : ''}</div>
      ${renderModal()}`;
    app.setAttribute('aria-busy', state.busy ? 'true' : 'false');
    if (state.modal) {
      requestAnimationFrame(() => document.querySelector('.modal-close, .token-secret')?.focus());
    }
  }

  function renderContent() {
    if (state.view === 'tokens') return renderTokens();
    if (state.view === 'repo') return renderRepo();
    return renderRepos();
  }

  function renderRepos() {
    const total = state.repos.length;
    return `
      <div class="page-head"><div><p class="eyebrow">Your workspace</p><h1>Repositories</h1><p>Private code spaces, stored on your own Forge server.</p></div><div class="page-actions">${button('new-repo', '<span aria-hidden="true">＋</span> New repository', 'button')}</div></div>
      ${errorNotice()}
      <div class="stat-strip" aria-label="Workspace summary"><div class="stat"><span>Your repositories</span><strong>${total}</strong></div><div class="stat"><span>Visibility</span><strong>Private</strong></div><div class="stat"><span>Version format</span><strong>forge-v1</strong></div></div>
      <div class="section-heading"><h2>All repositories</h2><span>${total} ${total === 1 ? 'repository' : 'repositories'}</span></div>
      ${total ? `<div class="repo-list">${state.repos.map(repo => repoRow(repo)).join('')}</div>` : `<section class="empty-state"><div class="empty-art" aria-hidden="true">⌘</div><h2>Your workspace is ready</h2><p>Create a private repository to start keeping track of your code with Forge's own version control format.</p>${button('new-repo', 'Create your first repository', 'button')}</section>`}`;
  }

  function repoRow(repo) {
    return `<article class="repo-row"><div class="repo-glyph" aria-hidden="true">⌘</div><div class="repo-info"><div class="repo-title"><button type="button" data-action="open-repo" data-owner="${esc(repo.owner?.username || state.user?.username)}" data-name="${esc(repo.name)}">${esc(repo.owner?.username || state.user?.username)} / ${esc(repo.name)}</button><span class="pill private">private</span></div><p class="repo-desc">${esc(repo.description || 'No description yet.')}</p></div><div class="repo-meta"><span>${esc(repo.default_branch || 'main')}</span><span>Updated ${esc(humanDate(repo.updated_at))}</span></div></article>`;
  }

  function renderTokens() {
    return `
      <div class="page-head"><div><p class="eyebrow">Command line access</p><h1>Access tokens</h1><p>Scoped credentials for the Forge CLI. Each token is shown once.</p></div><div class="page-actions">${button('new-token', '<span aria-hidden="true">＋</span> New token', 'button')}</div></div>
      ${errorNotice()}
      <div class="notice warning" style="margin-bottom:20px">Treat tokens like passwords. Limit each token to the repositories and permissions it needs; revoke it if it is lost.</div>
      ${state.tokens.length ? `<div class="token-list">${state.tokens.map(token => tokenRow(token)).join('')}</div>` : `<section class="empty-state"><div class="empty-art" aria-hidden="true">⌘</div><h2>No access tokens yet</h2><p>Create a short-lived token to authenticate the <code>forge</code> command line with selected repositories.</p>${button('new-token', 'Create an access token', 'button')}</section>`}`;
  }

  function tokenRow(token) {
    const revoked = Boolean(token.revoked_at);
    return `<article class="token-row"><div class="token-icon" aria-hidden="true">⌘</div><div class="token-main"><strong>${esc(token.name)} ${revoked ? '<span class="pill">revoked</span>' : ''}</strong><span>Expires ${esc(humanDate(token.expires_at))} · Created ${esc(humanDate(token.created_at))}</span><div class="token-scope">${(token.scopes || []).map(scope => `<span class="pill">${esc(scope)}</span>`).join('')}${(token.repositories || []).map(repo => `<span class="pill">${esc(repo)}</span>`).join('')}</div></div>${!revoked ? button('revoke-token', 'Revoke', 'button danger', `data-id="${esc(token.token_id)}" data-name="${esc(token.name)}"`) : ''}</article>`;
  }

  function renderRepo() {
    if (!state.repo) return `<div class="page-head"><div><p class="eyebrow">Repository</p><h1>Loading repository…</h1></div></div>${errorNotice()}<div class="panel panel-pad">Please wait while Forge opens this private repository.</div>`;
    const repo = state.repo;
    const branchOptions = (state.branches.length ? state.branches : [{ name: repo.default_branch || 'main' }]).map(branch => `<option value="${esc(branch.name)}" ${branch.name === state.branch ? 'selected' : ''}>${esc(branch.name)}</option>`).join('');
    return `
      <div class="repo-hero"><div class="repo-glyph" aria-hidden="true">⌘</div><div class="repo-hero-main"><h1><span>${esc(repo.owner?.username || state.user?.username)} /</span> ${esc(repo.name)}</h1><p>${esc(repo.description || 'A private repository on Forge.')}</p></div><div class="repo-hero-actions"><span class="pill private">private</span></div></div>
      ${errorNotice()}
      <div class="repo-toolbar"><div class="tabs" role="tablist" aria-label="Repository views"><button role="tab" aria-selected="${state.repoTab === 'code'}" data-action="repo-tab" data-tab="code">Code</button><button role="tab" aria-selected="${state.repoTab === 'history'}" data-action="repo-tab" data-tab="history">History</button><button role="tab" aria-selected="${state.repoTab === 'settings'}" data-action="repo-tab" data-tab="settings">Settings</button></div>${state.repoTab !== 'settings' ? `<label class="sr-only" for="branch-picker">Branch</label><select class="branch-select" id="branch-picker" data-change="branch">${branchOptions}</select>` : ''}</div>
      ${state.repoTab === 'code' ? renderTree() : state.repoTab === 'history' ? renderHistory() : renderRepoSettings()}`;
  }

  function renderTree() {
    if (state.file) {
      return `<div class="crumbs"><button type="button" data-action="repo-root">${esc(state.repo.name)}</button> / ${esc(state.file.path)}</div><pre class="code-view" tabindex="0" aria-label="File contents">${esc(state.file.content)}</pre>`;
    }
    if (!state.tree) return `<div class="panel panel-pad">${state.loadingRepo ? 'Loading files…' : 'This branch has no commits yet. Push a snapshot with the Forge CLI to see files here.'}</div>`;
    const entries = state.tree.entries || [];
    return `${state.path ? `<div class="crumbs"><button type="button" data-action="repo-root">${esc(state.repo.name)}</button> / ${esc(state.path)}</div>` : ''}
      ${entries.length ? `<div class="file-table"><div class="file-table-head"><span>Name</span><span class="file-kind">Details</span></div>${entries.map(entry => `<div class="file-row">${entry.type === 'directory' ? `<button type="button" data-action="open-dir" data-path="${esc(entry.path)}"><span aria-hidden="true">▰</span><span class="file-name">${esc(entry.name)}</span></button>` : `<button type="button" data-action="open-file" data-path="${esc(entry.path)}"><span aria-hidden="true">▤</span><span class="file-name">${esc(entry.name)}</span></button>`}<span class="file-kind">${entry.type === 'directory' ? 'directory' : `${Number(entry.size || 0).toLocaleString()} bytes`}</span></div>`).join('')}</div>` : `<div class="panel panel-pad">No files in this folder.</div>`}`;
  }

  function renderHistory() {
    if (state.loadingHistory) return `<div class="panel panel-pad">Loading commit history…</div>`;
    const commits = state.commits || [];
    return commits.length ? `<div class="panel"><div class="commit-list">${commits.map(commit => `<article class="commit-row"><span class="commit-dot" aria-hidden="true"></span><div><p class="commit-message">${esc(commit.message)}</p><span class="commit-meta">${esc(commit.author?.display_name || commit.author?.username || 'Unknown author')} · ${esc(humanDate(commit.created_at))}</span></div><code class="commit-hash">${esc(shortHash(commit.id))}</code></article>`).join('')}</div></div>` : `<div class="panel panel-pad">No commits yet. Your history will appear here after the first push.</div>`;
  }

  function renderRepoSettings() {
    const repo = state.repo;
    return `<div class="panel panel-pad"><p class="eyebrow">Repository settings</p><h2 style="margin:0 0 8px;font:700 18px Manrope,sans-serif">General</h2><p class="help-text" style="margin:0 0 20px">This repository is private and only its owner can access it in this first release.</p><form data-form="update-repo"><div class="form-grid"><div class="field wide"><label for="repo-description">Description</label><textarea id="repo-description" name="description" maxlength="500">${esc(repo.description || '')}</textarea></div><div class="field"><label for="repo-default-branch">Default branch</label><input id="repo-default-branch" name="default_branch" value="${esc(repo.default_branch || 'main')}" maxlength="128" required></div><div class="field"><span class="field-label">Visibility</span><span class="pill private" style="width:max-content">private</span><small>Public repositories are not available yet.</small></div></div><div class="form-foot"><button class="button" type="submit">Save changes</button></div></form></div>
      <div class="panel panel-pad" style="margin-top:16px"><p class="eyebrow">Danger zone</p><h2 style="margin:0 0 8px;font:700 16px Manrope,sans-serif">Delete repository</h2><p class="help-text">This hides the repository and disables access. The server does not immediately purge stored objects.</p><div class="form-foot">${button('delete-repo', 'Delete repository', 'button danger')}</div></div>`;
  }

  function renderModal() {
    if (state.modal === 'new-repo') {
      return `<div class="modal-backdrop" data-action="dismiss-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><p class="eyebrow">New private space</p><h2 id="modal-title">Create repository</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div><form class="form-stack" data-form="create-repo"><div class="field"><label for="new-repo-name">Repository name</label><input id="new-repo-name" name="name" required minlength="1" maxlength="100" pattern="[A-Za-z0-9][A-Za-z0-9._-]*" placeholder="e.g. weekend-planner"><small>Use letters, numbers, dots, underscores, or hyphens.</small></div><div class="field"><label for="new-repo-description">Description <span class="help-text">(optional)</span></label><textarea id="new-repo-description" name="description" maxlength="500" placeholder="What are you building?"></textarea></div><div class="field"><label for="new-repo-branch">Default branch</label><input id="new-repo-branch" name="default_branch" value="main" required maxlength="128"></div><p class="message" data-message></p><div class="form-foot"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button" type="submit">Create repository</button></div></form></section></div>`;
    }
    if (state.modal === 'new-token') {
      const choices = state.repos.map(repo => `<label class="check-row"><input type="checkbox" name="repositories" value="${esc(`${repo.owner?.username || state.user?.username}/${repo.name}`)}"><span>${esc(repo.owner?.username || state.user?.username)} / ${esc(repo.name)}</span></label>`).join('');
      return `<div class="modal-backdrop" data-action="dismiss-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><p class="eyebrow">Command line access</p><h2 id="modal-title">Create access token</h2></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button></div>${state.repos.length ? `<form class="form-stack" data-form="create-token"><div class="field"><label for="token-name">Token name</label><input id="token-name" name="name" required maxlength="64" placeholder="e.g. laptop"></div><div class="field"><span class="field-label">Permissions</span><label class="check-row"><input type="checkbox" name="scopes" value="repo:read" checked><span>Read and clone selected repositories</span></label><label class="check-row"><input type="checkbox" name="scopes" value="repo:write"><span>Write and push changes <small class="help-text">Includes read access.</small></span></label></div><div class="field"><span class="field-label">Repositories</span>${choices}</div><div class="field"><label for="token-expiry">Expires in</label><select id="token-expiry" name="expires_in_days"><option value="30">30 days</option><option value="7">7 days</option><option value="90">90 days</option></select></div><p class="message" data-message></p><div class="form-foot"><button class="button secondary" type="button" data-action="close-modal">Cancel</button><button class="button" type="submit">Create token</button></div></form>` : `<div class="empty-state"><h2>Create a repository first</h2><p>Tokens are limited to one or more repositories, so create a private repository before making a CLI token.</p>${button('close-modal', 'Got it', 'button')}</div>`}</section></div>`;
    }
    if (state.modal === 'secret') {
      return `<div class="modal-backdrop" data-action="dismiss-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><p class="eyebrow">Copy now</p><h2 id="modal-title">Your token is ready</h2></div><button class="modal-close" type="button" data-action="close-secret" aria-label="Close dialog">×</button></div><div class="notice warning">This secret is shown once. Copy it now and store it with the Forge CLI. It will not be shown again.</div><code class="token-secret" tabindex="0">${esc(state.secret)}</code><div class="form-foot"><button class="button secondary" type="button" data-action="copy-token">Copy token</button><button class="button" type="button" data-action="close-secret">Done</button></div></section></div>`;
    }
    return '';
  }

  function render() {
    if (!state.user) renderAuth();
    else renderShell();
  }

  async function loadRepos() {
    const payload = await api('/repos');
    state.repos = payload?.items || [];
  }

  async function loadTokens() {
    const payload = await api('/tokens');
    state.tokens = payload?.items || [];
  }

  async function go(view) {
    state.view = view;
    state.pageError = '';
    state.file = null;
    state.modal = '';
    if (view === 'repos') state.repo = null;
    render();
    try {
      if (view === 'repos') await loadRepos();
      if (view === 'tokens') await Promise.all([loadTokens(), loadRepos()]);
      render();
    } catch (error) {
      if (!state.user) return render();
      state.pageError = error.message;
      render();
    }
  }

  async function openRepo(owner, name) {
    state.view = 'repo';
    state.repoKey = { owner, name };
    state.repo = null;
    state.branches = [];
    state.branch = '';
    state.repoTab = 'code';
    state.path = '';
    state.file = null;
    state.tree = null;
    state.commits = null;
    state.pageError = '';
    state.loadingRepo = true;
    render();
    try {
      const base = `/repos/${qs(owner)}/${qs(name)}`;
      const result = await api(base);
      state.repo = result.repository;
      const refs = await api(`${base}/refs`);
      state.branches = refs.branches || [];
      state.branch = refs.default_branch || state.repo.default_branch || state.branches[0]?.name || 'main';
      await loadTree();
    } catch (error) {
      state.pageError = error.message;
    } finally {
      state.loadingRepo = false;
      render();
    }
  }

  async function loadTree(path = '') {
    state.path = path;
    state.file = null;
    state.tree = null;
    state.pageError = '';
    render();
    try {
      const base = `/repos/${qs(state.repoKey.owner)}/${qs(state.repoKey.name)}`;
      state.tree = await api(`${base}/tree/${qs(state.branch)}${path ? `?path=${qs(path)}` : ''}`);
    } catch (error) {
      state.pageError = error.message;
    }
    render();
  }

  async function loadFile(path) {
    state.pageError = '';
    state.file = null;
    render();
    try {
      const base = `/repos/${qs(state.repoKey.owner)}/${qs(state.repoKey.name)}`;
      state.file = await api(`${base}/blob/${qs(state.branch)}?path=${qs(path)}`);
    } catch (error) {
      state.pageError = error.message;
    }
    render();
  }

  async function loadHistory() {
    state.loadingHistory = true;
    state.commits = null;
    render();
    try {
      const base = `/repos/${qs(state.repoKey.owner)}/${qs(state.repoKey.name)}`;
      const payload = await api(`${base}/commits/${qs(state.branch)}?limit=50`);
      state.commits = payload.items || [];
    } catch (error) {
      state.pageError = error.message;
      state.commits = [];
    } finally {
      state.loadingHistory = false;
      render();
    }
  }

  function messageFor(form, text) {
    const target = form.querySelector('[data-message]');
    if (target) target.textContent = text || '';
  }

  async function submit(form) {
    const data = new FormData(form);
    const kind = form.dataset.form;
    const submitButton = form.querySelector('[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    messageFor(form, '');
    try {
      if (kind === 'login') {
        state.busy = true; render();
        const payload = await api('/session', { method: 'POST', body: { username: data.get('username').trim(), password: data.get('password') } });
        state.csrf = payload.csrf_token;
        sessionStorage.setItem('forge.csrf', state.csrf);
        state.user = payload.user;
        state.authError = '';
        state.authMessage = '';
        state.busy = false;
        await go('repos');
      } else if (kind === 'setup') {
        state.busy = true; render();
        await api('/setup', { method: 'POST', body: { username: data.get('username').trim(), display_name: data.get('display_name').trim(), password: data.get('password') } });
        state.busy = false;
        state.authMode = 'login';
        state.authError = '';
        state.authMessage = 'Owner account created. Sign in to start using your Forge.';
        render();
        document.querySelector('#username')?.focus();
      } else if (kind === 'create-repo') {
        const payload = await api('/repos', { method: 'POST', body: { name: data.get('name').trim(), description: data.get('description').trim(), default_branch: data.get('default_branch').trim() } });
        state.modal = '';
        state.repos.unshift(payload.repository);
        await openRepo(payload.repository.owner?.username || state.user.username, payload.repository.name);
      } else if (kind === 'update-repo') {
        const base = `/repos/${qs(state.repoKey.owner)}/${qs(state.repoKey.name)}`;
        const payload = await api(base, { method: 'PATCH', body: { description: data.get('description').trim(), default_branch: data.get('default_branch').trim() } });
        state.repo = payload.repository;
        toast('Repository settings saved.');
      } else if (kind === 'create-token') {
        const scopes = data.getAll('scopes');
        const repositories = data.getAll('repositories');
        if (!repositories.length) throw new Error('Select at least one repository.');
        if (!scopes.length) throw new Error('Select at least one permission.');
        const payload = await api('/tokens', { method: 'POST', body: { name: data.get('name').trim(), scopes, repositories, expires_in_days: Number(data.get('expires_in_days')) } });
        state.tokens.unshift(payload.token);
        state.secret = payload.token_value || '';
        state.modal = 'secret';
        render();
      }
    } catch (error) {
      if (kind === 'login' || kind === 'setup') {
        state.busy = false;
        state.authError = kind === 'setup' && (error.status === 409 || error.status === 403) ? 'Setup is already complete. Sign in with the owner account.' : error.message;
        if (kind === 'setup' && (error.status === 409 || error.status === 403)) state.authMode = 'login';
        render();
      } else if (state.user) {
        messageFor(form, error.message);
        if (error.status === 401) render();
      }
    } finally {
      if (submitButton?.isConnected) submitButton.disabled = false;
    }
  }

  async function logout() {
    if (!state.csrf) {
      state.authMode = 'login';
      state.user = null;
      state.authError = 'Sign in again to refresh your security token before signing out.';
      render();
      return;
    }
    try {
      await api('/session', { method: 'DELETE' });
    } catch (error) {
      if (error.status !== 401) return toast(error.message, true);
    }
    state.user = null;
    state.csrf = '';
    sessionStorage.removeItem('forge.csrf');
    state.authMode = 'login';
    state.authMessage = '';
    render();
  }

  async function handleClick(event) {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    if (action === 'dismiss-modal' && event.target !== el) return;
    if (action === 'auth-mode') { state.authMode = el.dataset.mode; state.authError = ''; state.authMessage = ''; render(); document.querySelector('#username')?.focus(); }
    else if (action === 'go-repos') await go('repos');
    else if (action === 'go-tokens') await go('tokens');
    else if (action === 'logout') await logout();
    else if (action === 'new-repo') { state.modal = 'new-repo'; render(); document.querySelector('#new-repo-name')?.focus(); }
    else if (action === 'new-token') { state.modal = 'new-token'; render(); document.querySelector('#token-name')?.focus(); }
    else if (action === 'close-modal' || action === 'dismiss-modal') { state.modal = ''; render(); }
    else if (action === 'close-secret') { state.modal = ''; state.secret = ''; render(); }
    else if (action === 'open-repo') await openRepo(el.dataset.owner, el.dataset.name);
    else if (action === 'repo-tab') {
      state.repoTab = el.dataset.tab;
      state.pageError = '';
      if (state.repoTab !== 'code') state.file = null;
      render();
      if (state.repoTab === 'history') await loadHistory();
    }
    else if (action === 'repo-root') await loadTree('');
    else if (action === 'open-dir') await loadTree(el.dataset.path);
    else if (action === 'open-file') await loadFile(el.dataset.path);
    else if (action === 'revoke-token') {
      if (!window.confirm(`Revoke the token “${el.dataset.name}”? Any client using it will lose access.`)) return;
      try {
        await api(`/tokens/${qs(el.dataset.id)}`, { method: 'DELETE' });
        await loadTokens(); render(); toast('Token revoked.');
      } catch (error) { setError(error.message); }
    }
    else if (action === 'delete-repo') {
      const key = `${state.repoKey.owner}/${state.repoKey.name}`;
      if (!window.confirm(`Hide ${key}? This disables access to the repository.`)) return;
      try {
        await api(`/repos/${qs(state.repoKey.owner)}/${qs(state.repoKey.name)}`, { method: 'DELETE', body: { confirmation: key } });
        state.repo = null;
        await go('repos');
        toast('Repository deleted.');
      } catch (error) { setError(error.message); }
    }
    else if (action === 'copy-token') {
      try { await navigator.clipboard.writeText(state.secret); toast('Token copied.'); }
      catch { toast('Copy failed. Select the token and copy it manually.', true); }
    }
  }

  function handleChange(event) {
    const el = event.target;
    if (el.dataset.change === 'branch' && el.value) {
      state.branch = el.value;
      state.path = '';
      if (state.repoTab === 'history') loadHistory();
      else loadTree('');
    }
  }

  app.addEventListener('submit', event => {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    if (!form.reportValidity()) return;
    submit(form);
  });
  app.addEventListener('click', event => { handleClick(event); });
  app.addEventListener('change', handleChange);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.modal) { state.modal = ''; state.secret = ''; render(); }
  });

  async function boot() {
    try {
      const payload = await api('/me');
      state.user = payload.user;
      if (!state.csrf) {
        state.authError = 'Your session is active but this browser needs a fresh sign-in to manage it securely.';
        state.user = null;
      }
      if (state.user) await go('repos');
      else render();
    } catch (error) {
      state.user = null;
      state.authError = error.status === 401 ? '' : 'Could not reach this Forge server. Check the connection and try again.';
      render();
    }
  }

  boot();
})();
