# Project instructions

This project is a self-hosted code forge with a deliberately non-Git custom VCS in format `forge-v1`. Read `docs/plan.md`, `docs/api.md`, and `docs/db.md` before implementation; they define the goal, contracts, and persistence invariants.

## Architecture

- Keep the first slice in Go with standard-library HTTP and a static web UI. Avoid new dependencies unless a concrete security or correctness need justifies one.
- Features own separate folders: `internal/auth/`, `internal/repos/`, `internal/vcs/`, `internal/archive/`, `cmd/forge/`, and `web/` subfolders as described by the plan. Shared API fields and persistence rules change only with matching contract updates.
- Perform repository authorization in service code on every operation. Private repo misses and access denials return the same 404. UI hiding is not authorization.
- The VCS format is not Git-compatible. Never advertise Git clone/push, invoke Git implicitly, execute hooks, or run repository content on the server.
- CLI credentials are scoped personal access tokens. Follow the token creation, storage, expiry, and revocation contract; never put credentials in a workspace or log.
- Treat filesystem paths, archives, uploaded objects, refs, and proxy headers as untrusted. Validate sizes and normalized paths; atomically update refs; do not follow symlinks under the data root.
- Bind to loopback by default. No permissive CORS. Require configured external origin and HTTPS in production. Keep session secrets and repository data out of logs and Git.

## Change risk and review

- Authentication, sessions, personal access tokens, authorization, object validation, filesystem persistence/atomicity, archives, and any migration/import/export boundary are L2 security-sensitive. Require a self-review and a separate security-focused review before calling them complete; open S1/S2 findings block completion.
- For each change ask what could fail and which build/test/review catches it. Do not add tests unless the user asks to test, but preserve validation and run checks when requested.
- For development work authorized by the user, create a descriptively named branch off main, commit with a clear explanation, push that branch, and open a PR targeting main. Include the change summary, verification actually performed, limitations, and rollback in the PR description. Preserve branches; do not delete them after review or merge. Do not merge or deploy without separate explicit authorization. Never add AI attribution or co-author trailers.

## Initial milestone

Implement only the vertical slice in `docs/plan.md` first: first-run setup and login, private repository creation, custom format-v1 storage and one-branch push/pull, browser tree/history, and access-control checks. Defer issues, pull requests, public repositories, Git protocol compatibility, and multi-server operation.
