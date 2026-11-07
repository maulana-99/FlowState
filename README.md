# FlowState

FlowState is a self-hosted code forge with a Rust CLI and custom version-control engine, an Axum API, and a PostgreSQL database.

## Workspace

- `crates/core` contains the version-control object model and merge logic.
- `crates/cli` contains the `flow` command-line client.
- `crates/server` contains the Axum API and PostgreSQL migrations.
- `apps/web` will contain the Next.js account and CLI-connection interface.

## Build

Open a Visual Studio Developer PowerShell with the C++ Build Tools and Windows SDK installed, then run `cargo build --workspace`.

The API requires `DATABASE_URL`. Database migrations run when the server starts. Review `docs/` before configuring a deployment.


