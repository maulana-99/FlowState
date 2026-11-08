//! Exercises the real executable without contacting any database or inheriting credentials.
use std::process::Command;

#[test]
fn malformed_bootstrap_aborts_before_attempting_database_access() {
    for value in [
        String::new(),
        "invalid-test-fixture".to_owned(),
        "A".repeat(64),
    ] {
        let mut command = Command::new(env!("CARGO_BIN_EXE_forge-server"));
        command
            .env_clear()
            .env("FORGE_BIND", "127.0.0.1:0")
            .env("FORGE_BOOTSTRAP_SECRET", value)
            // Invalid syntax: even a regression must never connect to a real database.
            .env("DATABASE_URL", "not-a-database-url");
        if let Some(root) = std::env::var_os("SystemRoot") {
            command.env("SystemRoot", root);
        }
        let output = command.output().expect("run server executable");
        assert!(!output.status.success());
        assert!(output.stdout.is_empty());
        assert_eq!(
            String::from_utf8(output.stderr).unwrap().trim(),
            "Error: \"invalid FORGE_BOOTSTRAP_SECRET configuration\""
        );
    }
}
