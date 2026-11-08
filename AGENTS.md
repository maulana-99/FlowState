# Project instructions

FlowState is a self-hosted code forge with a deliberately non-Git custom VCS, `forge-v1`. The active implementation is Rust/Axum/SQLx/PostgreSQL plus Next.js/React and the `flow` CLI. Go/static-UI code is retained legacy, not the active server.

This file and README.md must work on a fresh clone. `docs/` is intentionally ignored and local-only; do not force-add it. When available, read `docs/plan.md`, `docs/api.md`, `docs/db.md`, and `docs/prep06/BASELINE.md` before implementation. If absent, inspect the source and migrations below and record missing contract decisions before changing behavior; do not assume historical Go contracts apply.

## Architecture and ownership

- Active folders: `crates/core/` (package `forge-core`, objects/validation/merge); `crates/cli/` (package `flowstate-cli`, binary `flow`); `crates/server/` (binary `forge-server`, Axum API/SQLx); `crates/server/migrations/` (PostgreSQL schema); `apps/web/` (Next 15/React 19); `scripts/` (optional local helper).
- The core, CLI and server logic currently live in `crates/core/src/lib.rs`, `crates/cli/src/main.rs`, and `crates/server/src/main.rs`. Give each monolith one writer at a time; parallelize read-only review or non-overlapping files, not competing edits. A future feature split needs explicit scope, not an incidental documentation refactor.
- `cmd/`, `internal/`, `web/`, and `go.mod` are HISTORICAL Go/static-UI artifacts. Retain them; do not treat their folder layout, PBKDF2/cookie auth or file-backed server store as the current contract. Prefer existing dependencies; justify additions by concrete correctness/security needs. Shared API fields and persistence rules change only with matching contract updates.
- Perform repository authorization in service code on every operation. Private repo misses and access denials return the same 404. UI hiding is not authorization.
- The VCS format is not Git-compatible. Never advertise Git clone/push, invoke Git implicitly, execute hooks, or run repository content on the server.
- CLI credentials are scoped personal access tokens. Follow the token creation, storage, expiry, and revocation contract; never put credentials in a workspace or log.
- Treat filesystem paths, archives, uploaded objects, refs, and proxy headers as untrusted. Validate sizes and normalized paths; atomically update refs; do not follow symlinks under the data root.
- Bind to loopback by default. No permissive CORS. Require configured external origin and HTTPS in production. Keep session secrets and repository data out of logs and Git.

## Current essentials (static source facts, not readiness guarantees)

- Server requires `DATABASE_URL`; `FORGE_BIND` defaults to `127.0.0.1:8080` and non-loopback is refused. SQLx migrations run before listening. **0002 deletes all existing session rows** on first application. Do not start against valuable data without reviewed migration/backup/recovery arrangements. Back up PostgreSQL consistently, not the legacy Go data folder.
- Both sessions and PATs use `Authorization: Bearer`. Session wire form is `flowstate_session_v1_` + 64 lowercase hex; PAT is `flowstate_pat_v1_` + 64 lowercase hex. Server stores SHA-256 token hashes. Session expiry is 12 hours; PAT expiry 1–90 days, scopes `repo:read`/`repo:write` (write implies read), exact `owner/name` allowlist. PAT metadata ID is separate 32-hex, not embedded in its secret. PAT lifecycle and repo creation require a session. Repo resource reads/writes are owner-only; no membership/RBAC API.
- Browser holds session in React memory and sends Bearer; no cookie/CSRF/Origin enforcement is implemented here. Future browser-session design is OPEN, not approval to weaken production requirements. CLI reads only `FORGE_TOKEN`; no login/logout/global credential-store commands exist. Do not put tokens in command examples, files, screenshots or logs.
- Router in `crates/server/src/main.rs::main` registers setup/status, setup, session, me, tokens, repos, refs, browse/blob, PRs and sync fetch/push. Browser uses query `ref`, not `branch`; previews return text or metadata with unavailable reason, not binary HTTP 415. HTTP history/archive/sync-info routes are absent. PR/merge code exists but is not an approved complete workflow.
- Freeze existing object bytes, hash domain and workspace layout until an explicit reviewed compatibility decision. Commits accept 0/1/2 parents under the same v1 label; 2-parent commits require supporting readers. 0/1 bytes are preserved, but old binaries are untested; no negotiation endpoint or unrestricted backward-compatibility claim. Workspace is `.forge/state.json`, `.forge/objects/<id>` JSON records and `.forge/workspace.lock`, not the old format/config/index layout.
- OPEN defects include aggregate/expanded resource bounds, checkout interruption recovery, and server object lookup not binding requested row ID to payload ID. Canonical payload validation is not proof all corrupt rows fail closed. Static review cannot establish runtime, security or production readiness.

## Commands and optional tooling

With provisioned dependencies/toolchains, from the repository root: `cargo build --workspace`. Rust CLI declares minimum 1.89; Windows builds need MSVC C++ Build Tools/Windows SDK. From `apps/web/`: `npm run build`. These are instructions, not evidence a build ran. Server development command is `cargo run -p forge-server` after securely supplying a development `DATABASE_URL`; web development is `npm run dev -- -p 3100` from `apps/web/`. `FLOWSTATE_API_URL` controls the Next rewrite (default API loopback); treat as build configuration until verified. CLI origin comes from `--server`/`FORGE_SERVER`, default API loopback. Avoid running services or installing packages without task authorization.

`scripts/Invoke-TeamAgent.ps1` is optional and not self-contained on clone: it requires local `docs/team-models.json`, its configured worker-instructions file, installed mapped skills, Pi CLI, and verified provider/model access. Even dry-run reads local mapping. Do not run it if prerequisites are absent; do not invent/recreate model configuration. `-Run` triggers inference, GPT needs explicit `-AllowGpt`, and there is no automatic fallback. Provider availability and usage limits must be checked at dispatch time. Helper flags are not an enforced sandbox.

## Change risk and review

- Authentication, sessions, personal access tokens, authorization, object validation, filesystem persistence/atomicity, archives, and any migration/import/export boundary are L2 security-sensitive. Require a self-review and a separate security-focused review before calling them complete; open S1/S2 findings block completion.
- For each change ask what could fail and which build/test/review catches it. Do not add tests unless the user asks to test, but preserve validation and run checks when requested.
- For development work authorized by the user, create a descriptively named branch off main, commit with a clear explanation, push that branch, and open a PR targeting main. Include the change summary, verification actually performed, limitations, and rollback in the PR description. Preserve branches; do not delete them after review or merge. Do not merge or deploy without separate explicit authorization. Never add AI attribution or co-author trailers.
- Use only the user's verified Git identity; do not alter author identity. Workers must follow their bounded task authorization; the lead owns integration, acceptance, dated reports, and TODO updates. Do not turn temporary worker restrictions into permanent project-wide prohibitions.

## Milestone boundary

The original Go first-slice plan is HISTORICAL, not an implementation instruction. Current scope is to stabilize the Rust/Next owner-only slice (setup/login, private repos, custom VCS, CLI sync, browser tree/preview and access-control checks). Browser history, archives, collaboration/membership, public repos, issues, Git protocol compatibility and multi-server operation remain PLANNED/deferred. Existing PR/merge endpoints do not approve a larger completed workflow. Production safety, browser-session design, capacity target, RPO/RTO and test authorization remain OPEN; documentation integration does not close these gates.
