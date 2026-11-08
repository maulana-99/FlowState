# Browser setup/login E2E (Windows, no new dependencies)

Run from the repository root:

```powershell
node --check scripts/browser-setup-e2e.mjs
node scripts/browser-setup-e2e.mjs
```

Requires provisioned Rust/MSVC, offline Cargo dependencies, `apps/web/node_modules`, Node with native `fetch`/`WebSocket` (verified on 26), Chrome, and PostgreSQL 18 binaries. Defaults are the standard Windows Chrome/PostgreSQL installation paths; optional `FLOWSTATE_TEST_CHROME` and `FLOWSTATE_TEST_PG_BIN` override **executable paths only**. No installation, browser download, external database URL, existing profile, or existing service is used.

The runner builds the workspace, copies tracked web sources to a unique OS-temp directory (rejecting every `.env*` filename before reading/copying), junctions the provisioned modules, and performs an actual production Next build with the fault proxy origin configured. Children receive an environment allowlist, not inherited database, bootstrap, token or proxy configuration. PostgreSQL is a newly initialized loopback-only cluster with disposable databases. Chrome uses a new profile and off-the-record browser contexts, driven through native CDP. Inputs use visible labels and native keyboard/mouse events; buttons use their visible names. No controller is replaced or mocked.

Nine required cases cover empty/malformed browser validation, wrong proof, header stripped at the proxy, valid setup, rejected/successful login, stale repeat setup, lost setup response after backend 201, failed reconciliation followed by reload, and simultaneous claims from two isolated contexts. The concurrency barrier releases two real requests together; it does not assert any particular scheduling order or lock contention.

Oracles combine rendered DOM, actual forwarded HTTP status/header-presence booleans, direct SQL account count/identity, and login. Fault injection only affects the transport boundary. A lost backend response may surface as a Next rewrite 5xx rather than a browser-level network error; both trigger the application's one-shot reconciliation. This is not a Playwright suite, browser compatibility matrix, accessibility audit, production security acceptance, or crash-recovery test.

Sanitized build logs, source hashes, frozen required IDs, observations and exit status are written under ignored `docs/reports/browser-e2e-*`. No headers/body values, tokens, screenshots, video, HAR, trace or saved authentication are recorded. Temporary directories are retained (including disposable hashes in PostgreSQL); the runner stops only owned processes/cluster, closes its contexts and proxy, and verifies allocated fixture ports closed in `finally`. A failure stops the remaining cases and reports missing IDs rather than silently skipping them. No Git writes are performed. To roll back test additions, remove only these two newly added files after review; no application/schema rollback is needed.
