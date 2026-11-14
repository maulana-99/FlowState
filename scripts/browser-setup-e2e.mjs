// Dependency-free, real Chrome/CDP -> Next -> fault proxy -> Rust -> disposable PostgreSQL.
// Usage: node scripts/browser-setup-e2e.mjs
// Requires provisioned node_modules, Cargo (offline), Chrome and PostgreSQL. Never installs.
// No .env reads, screenshots, request dumps, traces, auth state or production services.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await mkdtemp(path.join(tmpdir(), 'flowstate-browser-e2e-'));
const reportDir = path.join(repo, 'docs/reports/browser-e2e-' + path.basename(root));
await mkdir(reportDir, { recursive: true });
const pg = process.env.FLOWSTATE_TEST_PG_BIN || 'C:/Program Files/PostgreSQL/18/bin';
const chrome = process.env.FLOWSTATE_TEST_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const env = {};
for (const key of ['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','ProgramFiles','ProgramFiles(x86)','INCLUDE','LIB','LIBPATH','WindowsSdkDir','VCToolsInstallDir']) {
  if (process.env[key]) env[key] = process.env[key];
}
env.NEXT_TELEMETRY_DISABLED = '1';
const secret = randomBytes(32).toString('hex');
const password = randomBytes(24).toString('hex');
const wrongSecret = randomBytes(32).toString('hex');
const redact = text => String(text).replaceAll(secret, '[bootstrap]').replaceAll(wrongSecret, '[wrong-bootstrap]').replaceAll(password, '[password]').replace(/flowstate_(session|pat)_v1_[0-9a-f]+/g, '[token]');
const results = [], checks = [], processes = [], contexts = [], ownedPorts = [];
let pgStarted = false, proxy, browser, api, upstream, mode = 'normal', failStatus = false, events = [], barrier = [];
let assertions = 0;
function check(value, message) { assertions++; assert.ok(value, message); }
function equal(actual, expected, message) { assertions++; assert.deepEqual(actual, expected, message); }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, name, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const value = await fn(); if (value) return value; await delay(80); }
  throw new Error('Timeout: ' + name);
}
function start(file, args, cwd = root, extra = {}) {
  const child = spawn(file, args, { cwd, env: { ...env, ...extra }, windowsHide: true, stdio: ['ignore','pipe','pipe'] });
  let output = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { output += data; });
  child.on('error', () => {});
  child.output = () => redact(output);
  child.done = new Promise(resolve => {
    child.once('error', () => resolve(127));
    child.once('exit', code => resolve(code));
  });
  processes.push(child);
  return child;
}
async function command(label, file, args, cwd = root, extra = {}) {
  const child = start(file, args, cwd, extra);
  const code = await child.done;
  checks.push({ label, exit: code });
  await writeFile(path.join(reportDir, label + '.log'), child.output());
  if (code !== 0) throw new Error(label + ' exited ' + code + '; inspect sanitized log');
  return child.output();
}
async function port() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const result = server.address().port;
  ownedPorts.push(result);
  await new Promise(resolve => server.close(resolve));
  return result;
}
async function ready(url) {
  await until(async () => { try { return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; } }, 'HTTP readiness ' + url, 60000);
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await Promise.race([child.done, delay(5000)]);
  if (child.exitCode === null && child.signalCode === null) throw new Error('Owned PID did not stop: ' + child.pid);
}
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', e => {
      const msg = JSON.parse(e.data);
      const entry = this.pending.get(msg.id);
      if (entry) { this.pending.delete(msg.id); clearTimeout(entry.timer); msg.error ? entry.reject(new Error('CDP ' + msg.error.message)) : entry.resolve(msg.result); }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    return new CDP(ws);
  }
  send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout ' + method)); }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  close() { this.ws.close(); }
}
let cdp, origin;
async function page() {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  contexts.push(browserContextId);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const p = {
    send: (method, params) => cdp.send(method, params, sessionId),
    async eval(expression) {
      const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error('Browser evaluation failed (details intentionally not persisted)');
      return result.result.value;
    },
    async open() { await this.send('Page.navigate', { url: origin }); },
    async text(text) { await until(() => this.eval(`document.body?.innerText.includes(${JSON.stringify(text)})`), 'visible text ' + text); },
    async fill(label, value) {
      // Resolve by visible label; native Input.insertText triggers React's real input handling.
      const id = await this.eval(`(() => { const xs = [...document.querySelectorAll('label')].filter(x => x.textContent === ${JSON.stringify(label)}); return xs.length === 1 ? xs[0].htmlFor : null; })()`);
      check(id, 'unique label ' + label);
      await this.eval(`document.getElementById(${JSON.stringify(id)}).focus()`);
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
      if (value) await this.send('Input.insertText', { text: value });
    },
    async click(name) {
      const box = await this.eval(`(() => { const xs = [...document.querySelectorAll('button')].filter(x => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${JSON.stringify(name)} && !x.disabled); if(xs.length !== 1) return null; xs[0].scrollIntoView(); const r=xs[0].getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
      check(box, 'unique enabled button ' + name);
      await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 });
      await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...box, button: 'left', clickCount: 1 });
    },
    async cleared() {
      check(await this.eval(`!document.getElementById('bootstrap-secret') || document.getElementById('bootstrap-secret').value === ''`), 'bootstrap cleared from DOM');
    },
  };
  await p.send('Page.enable');
  await p.open();
  return p;
}
async function fields(p, name, bootstrap = secret) {
  await p.fill('Username', name); await p.fill('Kata sandi', password); await p.fill('Secret bootstrap operator', bootstrap);
}
async function login(p, name) {
  await p.text('Masuk ke FlowState');
  await p.fill('Username', name); await p.fill('Kata sandi', password);
  await p.click('Masuk ke FlowState'); await p.text('Halo, ' + name + '.');
  await p.text('Repo kamu'); await p.cleared();
}
const setupEvents = () => events.filter(e => e.path === '/api/v1/setup' && e.method === 'POST');
const statusEvents = () => events.filter(e => e.path === '/api/v1/setup/status');
let pgPort;
async function sql(query, db) {
  const child = start(path.join(pg, 'psql.exe'), ['-h','127.0.0.1','-p',String(pgPort),'-U','flowstate_test','-d',db,'-X','-A','-t','-v','ON_ERROR_STOP=1','-c',query]);
  const code = await child.done;
  if (code !== 0) throw new Error('Disposable DB read/write failed');
  return child.output().trim();
}
async function fixture(name) {
  await stop(api);
  const db = 'e2e_' + name;
  await sql('CREATE DATABASE ' + db, 'postgres');
  const apiPort = await port();
  upstream = `http://127.0.0.1:${apiPort}`;
  api = start(path.join(repo, 'target/debug/forge-server.exe'), [], root, {
    DATABASE_URL: `postgres://flowstate_test@127.0.0.1:${pgPort}/${db}`,
    FORGE_BIND: `127.0.0.1:${apiPort}`, FORGE_BOOTSTRAP_SECRET: secret,
  });
  await ready(upstream + '/api/v1/setup/status');
  mode = 'normal'; failStatus = false; events = []; barrier = [];
  equal(await sql('SELECT COUNT(*) FROM accounts', db), '0', 'fresh fixture has zero accounts');
  return db;
}
async function count(db, expected, owner) {
  equal(await sql('SELECT COUNT(*) FROM accounts', db), String(expected), 'exact persisted account count');
  if (owner) equal(await sql('SELECT username FROM accounts ORDER BY username', db), owner, 'persisted owner identity');
}
async function test(id, run) {
  const before = assertions, begin = Date.now();
  try {
    await run();
    check(events.every(e => e.path === '/api/v1/setup' || !e.bootstrapPresent), 'bootstrap never sent outside setup');
    results.push({ id, outcome: 'passed', assertions: assertions-before, durationMs: Date.now()-begin, observations: structuredClone(events) });
    console.log('PASS ' + id);
  }
  catch (error) { results.push({ id, outcome: 'failed', error: redact(error.message), assertions: assertions-before, observations: structuredClone(events) }); throw error; }
}
const required = ['native-validation','wrong-bootstrap','missing-header','valid-setup','login-rejection-and-success','stale-repeat-setup','lost-response-recovery','status-failure-recovery','concurrent-claims'];
await writeFile(path.join(reportDir, 'contract.json'), JSON.stringify({ commit: '2d8aa48241583ec6d608f18ff3e7f447cb469c6c', required, oracles: 'DOM transitions/clearing; proxy status, counts, header-presence only; SQL exact count/owner; real login identity. No automatic POST retry.', maxRuntimeMinutes: 15, independentReview: false }, null, 2));
let failure;
const metadata = { root, reportDir, tool: 'Native Chrome DevTools Protocol / Node WebSocket (no Playwright installed)', node: process.version };
try {
  await command('rust-build', 'cargo', ['build','--workspace','--locked','--offline'], repo);
  const proxyPort = await port();
  proxy = http.createServer(async (req, res) => {
    const event = { path: req.url, method: req.method, bootstrapPresent: Object.hasOwn(req.headers, 'x-flowstate-bootstrap-secret') };
    events.push(event);
    if (req.url === '/api/v1/setup/status' && failStatus) { event.status = 503; res.writeHead(503, { 'content-type':'application/json' }); res.end('{}'); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    if (mode === 'barrier' && req.method === 'POST' && req.url === '/api/v1/setup') {
      await new Promise(resolve => { barrier.push(resolve); if (barrier.length === 2) barrier.splice(0).forEach(x => x()); });
    }
    const headers = { ...req.headers }; delete headers.host;
    if (mode === 'missing' && req.url === '/api/v1/setup') delete headers['x-flowstate-bootstrap-secret'];
    event.forwardedBootstrapPresent = Object.hasOwn(headers, 'x-flowstate-bootstrap-secret');
    const forward = http.request(upstream + req.url, { method: req.method, headers }, backend => {
      event.status = backend.statusCode;
      const responseChunks = [];
      backend.on('data', chunk => responseChunks.push(chunk));
      backend.on('end', () => {
        if ((mode === 'lost' || mode === 'uncertain') && req.method === 'POST' && req.url === '/api/v1/setup' && backend.statusCode === 201) {
          event.responseDroppedAfterCommit = true;
          if (mode === 'uncertain') failStatus = true;
          res.destroy(); return;
        }
        res.writeHead(backend.statusCode, backend.headers); res.end(Buffer.concat(responseChunks));
      });
    });
    forward.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    forward.end(body);
  });
  await new Promise(resolve => proxy.listen(proxyPort, '127.0.0.1', resolve));
  const web = path.join(root, 'web'); await mkdir(web);
  const tracked = await command('tracked-web-files', 'git', ['ls-files','--','apps/web'], repo);
  const manifest = [];
  for (const file of tracked.split(/\r?\n/).filter(Boolean)) {
    const relative = file.slice('apps/web/'.length);
    // Reject environment filenames BEFORE any file read/copy (including example).
    if (relative.split('/').some(part => part.startsWith('.env') || part === 'node_modules' || part === '.next')) continue;
    const destination = path.join(web, relative); await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(repo, file), destination);
    const hash = createHash('sha256').update(await readFile(destination)).digest('hex');
    equal(hash, createHash('sha256').update(await readFile(path.join(repo,file))).digest('hex'), 'sanitized copy source hash');
    manifest.push({ file, hash });
  }
  await writeFile(path.join(reportDir, 'source-manifest.json'), JSON.stringify(manifest, null, 2));
  const { symlink } = await import('node:fs/promises');
  await symlink(path.join(repo,'apps/web/node_modules'), path.join(web,'node_modules'), 'junction');
  const webEnv = { FLOWSTATE_API_URL: `http://127.0.0.1:${proxyPort}` };
  await command('next-build', process.execPath, [path.join(web,'node_modules/next/dist/bin/next'),'build'], web, webEnv);
  const webPort = await port(); origin = `http://127.0.0.1:${webPort}`;
  start(process.execPath, [path.join(web,'node_modules/next/dist/bin/next'),'start','--hostname','127.0.0.1','-p',String(webPort)], web, webEnv);
  await ready(origin);
  pgPort = await port();
  await command('initdb', path.join(pg,'initdb.exe'), ['-D',path.join(root,'data'),'-U','flowstate_test','--auth=trust','--no-locale','-E','UTF8']);
  pgStarted = true; // Even a partially failed start must attempt teardown of this owned cluster.
  await command('pg-start', path.join(pg,'pg_ctl.exe'), ['-D',path.join(root,'data'),'-l',path.join(root,'postgres.log'),'-o',`-h 127.0.0.1 -p ${pgPort}`,'-w','start']);
  const profile = path.join(root, 'chrome'); await mkdir(path.join(profile,'Default'), { recursive:true });
  await writeFile(path.join(profile,'Default/Preferences'), JSON.stringify({ credentials_enable_service:false, profile:{password_manager_enabled:false}, autofill:{profile_enabled:false,credit_card_enabled:false} }));
  browser = start(chrome, ['--headless=new','--remote-debugging-port=0',`--user-data-dir=${profile}`,'--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-save-password-bubble','--disable-features=PasswordLeakDetection','about:blank']);
  const active = await until(async () => { try { return await readFile(path.join(profile,'DevToolsActivePort'),'utf8'); } catch { return false; } }, 'owned Chrome CDP launch');
  const [debugPort, wsPath] = active.trim().split(/\r?\n/);
  cdp = await CDP.connect(`ws://127.0.0.1:${debugPort}${wsPath}`);
  metadata.browser = await cdp.send('Browser.getVersion');
  const db = await fixture('baseline');
  const p = await page(); await p.text('Siapkan akun pemilik');
  const stale = await page(); await stale.text('Siapkan akun pemilik');
  await test('native-validation', async () => {
    await fields(p, 'owner', ''); await p.click('Buat akun pemilik');
    equal(await p.eval(`document.getElementById('bootstrap-secret').validity.valueMissing`), true, 'empty native validation');
    equal(setupEvents().length, 0, 'empty secret sends no POST');
    await p.fill('Secret bootstrap operator', 'z'.repeat(64)); await p.click('Buat akun pemilik');
    equal(await p.eval(`document.getElementById('bootstrap-secret').validity.patternMismatch`), true, 'malformed native validation');
    equal(setupEvents().length, 0, 'malformed secret sends no POST'); await count(db,0);
  });
  let genericError;
  await test('wrong-bootstrap', async () => {
    await p.fill('Secret bootstrap operator',wrongSecret); await p.click('Buat akun pemilik');
    await until(() => p.eval(`document.querySelector('[role=alert]')?.textContent`), 'generic 403 alert'); await p.cleared();
    genericError = await p.eval(`document.querySelector('[role=alert]').textContent`);
    equal(setupEvents().map(e=>e.status), [403], 'wrong secret status'); await count(db,0);
  });
  await test('missing-header', async () => {
    mode = 'missing'; await p.fill('Secret bootstrap operator',secret); await p.click('Buat akun pemilik');
    await until(() => p.eval(`document.getElementById('bootstrap-secret').value === '' && !document.querySelector('button[type=submit]').disabled`), 'missing header attempt settled');
    await p.cleared(); equal(await p.eval(`document.querySelector('[role=alert]').textContent`), genericError, 'same generic denial');
    equal(setupEvents().at(-1).status,403,'header stripped backend403'); equal(setupEvents().at(-1).forwardedBootstrapPresent,false,'header really absent'); await count(db,0); mode='normal';
  });
  await test('valid-setup', async () => {
    await p.fill('Secret bootstrap operator',secret); await p.click('Buat akun pemilik'); await p.text('Akun pemilik FlowState dibuat.');
    await p.text('Masuk ke FlowState'); await p.cleared(); equal(await p.eval(`document.getElementById('password').value`),'','setup password cleared');
    equal(setupEvents().at(-1).status,201,'setup201'); await count(db,1,'owner');
  });
  await test('login-rejection-and-success', async () => {
    await p.fill('Kata sandi','incorrect-disposable-password'); await p.click('Masuk ke FlowState');
    await until(() => p.eval(`document.querySelector('[role=alert]')?.textContent`), 'wrong login rejected');
    equal(events.filter(e=>e.path==='/api/v1/session').at(-1).status,401,'wrong login401');
    await login(p,'owner');
    check(events.filter(e=>e.path==='/api/v1/session').every(e=>!e.bootstrapPresent), 'bootstrap absent on all login requests');
    await count(db,1,'owner');
  });
  await test('stale-repeat-setup', async () => {
    const before=statusEvents().length; await fields(stale,'second'); await stale.click('Buat akun pemilik');
    await stale.text('Setup sudah selesai.'); await stale.text('Masuk ke FlowState'); await stale.cleared();
    equal(setupEvents().at(-1).status,409,'initialized409'); equal(statusEvents().length-before,1,'one conflict status refresh');
    await count(db,1,'owner');
  });
  await test('lost-response-recovery', async () => {
    const fresh = await fixture('lost'); const q=await page(); await q.text('Siapkan akun pemilik'); const before=statusEvents().length;
    mode='lost'; await fields(q,'lostowner'); await q.click('Buat akun pemilik'); await q.text('Setup sudah selesai.');
    await q.cleared(); equal(setupEvents().length,1,'no automatic setup retry'); equal(setupEvents()[0].status,201,'commit201');
    equal(setupEvents()[0].responseDroppedAfterCommit,true,'response actually dropped'); equal(statusEvents().length-before,1,'one recovery status request');
    await count(fresh,1,'lostowner'); await login(q,'lostowner');
    check(events.filter(e=>e.path==='/api/v1/session').every(e=>!e.bootstrapPresent),'recovery login has no bootstrap');
  });
  await test('status-failure-recovery', async () => {
    const fresh=await fixture('uncertain'); const q=await page(); await q.text('Siapkan akun pemilik'); const before=statusEvents().length;
    mode='uncertain'; await fields(q,'uncertainowner'); await q.click('Buat akun pemilik');
    await q.text('Hasil setup belum dapat dipastikan.'); await q.text('Muat ulang untuk memeriksa status'); await q.cleared();
    equal(setupEvents().length,1,'uncertainty no automatic POST retry'); equal(setupEvents()[0].status,201,'uncertain commit201');
    equal(setupEvents()[0].responseDroppedAfterCommit,true,'uncertain response actually dropped');
    equal(statusEvents().length-before,1,'one failed refresh'); equal(statusEvents().at(-1).status,503,'fault injected503'); await count(fresh,1,'uncertainowner');
    failStatus=false; mode='normal'; await q.send('Page.reload'); await q.text('Masuk ke FlowState');
    await q.cleared(); equal(setupEvents().length,1,'reload did not repeat setup'); await login(q,'uncertainowner');
  });
  await test('concurrent-claims', async () => {
    const fresh=await fixture('concurrent'); const a=await page(), b=await page();
    await a.text('Siapkan akun pemilik'); await b.text('Siapkan akun pemilik');
    await fields(a,'claim_a'); await fields(b,'claim_b'); mode='barrier';
    await Promise.all([a.click('Buat akun pemilik'),b.click('Buat akun pemilik')]);
    await a.text('Masuk ke FlowState'); await b.text('Masuk ke FlowState'); await a.cleared(); await b.cleared();
    equal(setupEvents().map(e=>e.status).sort(),[201,409],'one winner one conflict');
    equal(await sql('SELECT COUNT(*) FROM accounts',fresh),'1','concurrent exact one account');
    const winner=await sql('SELECT username FROM accounts',fresh); check(['claim_a','claim_b'].includes(winner),'known winning identity');
    await login(winner==='claim_a'?a:b,winner);
    const loser=winner==='claim_a'?b:a; await loser.fill('Kata sandi',password); await loser.click('Masuk ke FlowState');
    await until(()=>loser.eval(`document.querySelector('[role=alert]')?.textContent`),'loser login rejected');
    equal(events.filter(e=>e.path==='/api/v1/session').at(-1).status,401,'loser account absent'); await count(fresh,1,winner);
  });
} catch (error) { failure=redact(error.message); console.log('FAIL ' + failure); }
finally {
  metadata.events = events; // status, route and booleans only; no bodies or values.
  const cleanup=[];
  if (cdp) {
    for (const id of contexts) { try { await cdp.send('Target.disposeBrowserContext',{browserContextId:id}); } catch { /* browser shutdown below */ } }
    try { await cdp.send('Browser.close'); } catch { /* Chrome closes transport */ } cdp.close();
  }
  for (const child of [...processes].reverse()) { try { await stop(child); } catch(e) { cleanup.push(redact(e.message)); } }
  if (proxy) { proxy.closeAllConnections(); await new Promise(resolve=>proxy.close(resolve)); }
  if (pgStarted) {
    try { await command('pg-stop',path.join(pg,'pg_ctl.exe'),['-D',path.join(root,'data'),'-m','fast','-w','stop']); }
    catch(e) { cleanup.push(redact(e.message)); }
    try { const socket=net.connect({host:'127.0.0.1',port:pgPort}); const listening=await new Promise(resolve=>{socket.once('connect',()=>{socket.destroy();resolve(true);});socket.once('error',()=>resolve(false));}); if(listening) cleanup.push('PostgreSQL port still listening'); }
    catch { cleanup.push('PostgreSQL closure verification failed'); }
  }
  const missing=required.filter(id=>!results.some(r=>r.id===id));
  const ports = [];
  for (const value of new Set(ownedPorts)) {
    const socket = net.connect({host:'127.0.0.1',port:value});
    const listening = await new Promise(resolve => {
      socket.setTimeout(1500, () => { socket.destroy(); resolve('unknown'); });
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => resolve(false));
    });
    ports.push({port:value,listening});
    if (listening !== false) cleanup.push('Owned fixture port not confirmed closed: ' + value);
  }
  metadata.cleanup={ errors:cleanup, ports, ownedProcesses:processes.filter(p=>p.pid).map(p=>({pid:p.pid,exit:p.exitCode,signal:p.signalCode})), retainedTemporaryDirectory:true };
  const summary={...metadata,checks,results,assertions,missing,failure:failure||null,exit:failure||cleanup.length||missing.length?1:0};
  await writeFile(path.join(reportDir,'result.json'),JSON.stringify(summary,null,2));
  console.log(JSON.stringify({reportDir,passed:results.filter(r=>r.outcome==='passed').length,failed:results.filter(r=>r.outcome==='failed').length,missing,assertions,cleanupErrors:cleanup,exit:summary.exit}));
  process.exitCode=summary.exit;
}
