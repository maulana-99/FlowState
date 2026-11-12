use super::*;
use std::cell::RefCell;

thread_local! { static FAULT: RefCell<Option<(String, usize, bool)>> = const { RefCell::new(None) }; }
fn fault(label: &str, nth: usize, exit: bool) {
    FAULT.with(|f| *f.borrow_mut() = Some((label.into(), nth, exit)));
}
pub(super) fn checkpoint(label: &str) -> Result<()> {
    FAULT.with(|f| {
        let mut f = f.borrow_mut();
        if let Some((at, remaining, exit)) = f.as_mut() {
            if at == label {
                if *remaining == 0 {
                    let exit = *exit;
                    *f = None;
                    if exit {
                        std::process::exit(73);
                    }
                    bail!("injected I/O error at {label}");
                }
                *remaining -= 1;
            }
        }
        Ok(())
    })
}

fn child(root: &Path, mode: &str) -> std::process::Output {
    std::process::Command::new(env::current_exe().unwrap())
        .args(["--exact", "recovery_tests::recovery_child", "--nocapture"])
        .current_dir(root)
        .env("FLOW_TEST_CHILD", mode)
        .output()
        .unwrap()
}

#[test]
fn recovery_child() {
    let Ok(mode) = env::var("FLOW_TEST_CHILD") else {
        return;
    };
    match mode.as_str() {
        "pending" => {
            let error = Workspace::open()
                .err()
                .expect("pending checkout must refuse ordinary open");
            assert!(format!("{error:#}").contains("flow recover"));
        }
        m if m.starts_with("crash:") || m.starts_with("replay-crash:") => {
            let parts: Vec<_> = m.split(':').collect();
            let mut w = if parts[0] == "crash" {
                Workspace::open().unwrap()
            } else {
                Workspace::open_recovery().unwrap()
            };
            let mut after = w.state.clone();
            after.branch = "next".into();
            fault(parts[1], parts[2].parse().unwrap(), true);
            if parts[0] == "crash" {
                w.checkout_transaction(recovery::Operation::Switch, after)
                    .unwrap();
            } else {
                w.recover_pending().unwrap();
            }
            panic!("fault did not exit");
        }
        "ordinary" => {
            for args in [
                vec!["status"],
                vec!["init"],
                vec!["add", "a"],
                vec!["commit", "-m", "fixture"],
                vec!["log"],
                vec!["branch"],
                vec!["switch", "next"],
                vec!["push"],
                vec!["pull"],
                vec!["pr", "list"],
            ] {
                let parsed = Args::try_parse_from(std::iter::once("flow").chain(args)).unwrap();
                let err = run(parsed).unwrap_err();
                assert!(format!("{err:#}").contains("flow recover"), "{err:#}");
            }
        }
        "clone-caller" | "pull-caller" | "switch-caller" => {
            let server =
                env::var("FLOW_TEST_ORIGIN").unwrap_or_else(|_| "http://127.0.0.1:8080/".into());
            let args = match mode.as_str() {
                "clone-caller" => vec!["flow", "--server", &server, "clone", "owner/repo", "clone"],
                "pull-caller" => vec!["flow", "--server", &server, "pull"],
                _ => vec!["flow", "switch", "next"],
            };
            fault("write-after", 0, true);
            run(Args::try_parse_from(args).unwrap()).unwrap();
            panic!("caller fault did not exit");
        }
        "locked" => {
            let err = Workspace::open()
                .err()
                .expect("another process holds the OS lock");
            assert!(format!("{err:#}").contains("cannot lock workspace"));
        }
        "recover" => {
            let mut w = Workspace::open_recovery().unwrap();
            w.recover_pending().unwrap();
        }
        _ => panic!("unknown test mode"),
    }
}

fn snapshot(w: &Workspace, entries: &[(&str, &str)]) -> String {
    let tree = entries
        .iter()
        .map(|(p, data)| {
            (
                p.to_string(),
                w.write_object(&Object::Blob(data.as_bytes().to_vec()))
                    .unwrap(),
            )
        })
        .collect();
    let tree = w.write_object(&Object::Tree(tree)).unwrap();
    w.write_object(&Object::Commit(Commit {
        tree,
        parents: vec![],
        author_id: "0".repeat(32),
        username: "local".into(),
        display_name: "Local".into(),
        timestamp: 0,
        message: "fixture".into(),
    }))
    .unwrap()
}
fn fixture() -> (tempfile::TempDir, Workspace, State) {
    let dir = tempfile::tempdir().unwrap();
    let mut w = Workspace::init(dir.path(), None, None).unwrap();
    let old = [
        ("a", "old-a"),
        ("b", "old-b"),
        ("deleted-a", "gone-a"),
        ("deleted-b", "gone-b"),
        ("stable", "same"),
    ];
    let new = [
        ("a", "new-a"),
        ("b", "new-b"),
        ("created-a", "create-a"),
        ("nested/created-b", "create-b"),
        ("stable", "same"),
    ];
    let old_head = snapshot(&w, &old);
    let new_head = snapshot(&w, &new);
    for (p, data) in old {
        fs::write(w.root.join(p), data).unwrap();
    }
    w.state.heads.insert("main".into(), Some(old_head));
    w.state.heads.insert("next".into(), Some(new_head));
    w.save().unwrap();
    let mut after = w.state.clone();
    after.branch = "next".into();
    (dir, w, after)
}
// Independent literal manifest oracle; it never calls the replay/tree planner.
fn assert_target(w: &Workspace, after: &State) {
    for (p, bytes) in [
        ("a", "new-a"),
        ("b", "new-b"),
        ("created-a", "create-a"),
        ("nested/created-b", "create-b"),
        ("stable", "same"),
    ] {
        assert_eq!(fs::read(w.root.join(p)).unwrap(), bytes.as_bytes(), "{p}");
    }
    for p in ["deleted-a", "deleted-b"] {
        assert!(!w.root.join(p).exists());
    }
    assert_eq!(
        serde_json::from_slice::<State>(&fs::read(w.meta.join("state.json")).unwrap()).unwrap(),
        *after
    );
    assert!(!w.meta.join("checkout.json").exists());
}
fn all_files(w: &Workspace) -> BTreeMap<String, Vec<u8>> {
    fn walk(root: &Path, at: &Path, out: &mut BTreeMap<String, Vec<u8>>) {
        for e in fs::read_dir(at).unwrap() {
            let p = e.unwrap().path();
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                let data = if p.file_name().unwrap() == "workspace.lock" {
                    vec![]
                } else {
                    fs::read(&p).unwrap()
                };
                out.insert(p.strip_prefix(root).unwrap().to_string_lossy().into(), data);
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(&w.root, &w.root, &mut out);
    out
}

#[test]
fn pending_journal_blocks_ordinary_workspace_open() {
    let dir = tempfile::tempdir().unwrap();
    let w = Workspace::init(dir.path(), None, None).unwrap();
    fs::write(w.meta.join("checkout.json"), b"malformed pending metadata").unwrap();
    drop(w);
    let out = child(dir.path(), "pending");
    assert!(
        out.status.success(),
        "{} {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn io_boundaries_roll_forward_idempotently() {
    for (label, count) in [
        ("journal-before", 1),
        ("journal-after", 1),
        ("write-before", 4),
        ("write-after", 4),
        ("delete-before", 2),
        ("delete-after", 2),
        ("state-before", 1),
        ("state-after", 1),
        ("finalize-before", 1),
        ("finalize-after", 1),
    ] {
        for nth in 0..count {
            let (_dir, mut w, after) = fixture();
            let before = all_files(&w);
            fault(label, nth, false);
            assert!(
                w.checkout_transaction(recovery::Operation::Switch, after.clone())
                    .is_err(),
                "{label} {nth}"
            );
            if label == "journal-before" {
                assert_eq!(all_files(&w), before);
                w.checkout_transaction(recovery::Operation::Switch, after.clone())
                    .unwrap();
            }
            w.recover_pending().unwrap();
            w.recover_pending().unwrap();
            assert_target(&w, &after);
        }
    }
}

#[test]
fn process_exit_releases_lock_without_drop_and_reopens_pending() {
    let (dir, w, after) = fixture();
    assert!(child(dir.path(), "locked").status.success());
    drop(w);
    assert_eq!(
        child(dir.path(), "crash:write-after:0").status.code(),
        Some(73)
    );
    assert!(child(dir.path(), "pending").status.success());
    assert!(child(dir.path(), "ordinary").status.success());
    assert!(child(dir.path(), "recover").status.success());
    assert!(child(dir.path(), "recover").status.success());
    let state: State =
        serde_json::from_slice(&fs::read(dir.path().join(".forge/state.json")).unwrap()).unwrap();
    assert_eq!(state, after);
    assert!(dir.path().join(".forge/workspace.lock").exists());
}

#[test]
fn recovery_preflights_every_path_and_preserves_user_artifacts() {
    for (path, edit) in [
        ("a", Some("user")),
        ("stable", Some("user")),
        ("b", None),
        ("created-a", Some("untracked")),
        ("deleted-b", Some("user")),
    ] {
        let (_dir, mut w, after) = fixture();
        fault("journal-after", 0, false);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after)
            .is_err());
        if let Some(edit) = edit {
            fs::write(w.root.join(path), edit).unwrap();
        } else {
            fs::remove_file(w.root.join(path)).unwrap();
        }
        fs::write(w.root.join("unrelated"), b"keep").unwrap();
        let before = all_files(&w);
        assert!(w.recover_pending().is_err(), "{path}");
        assert_eq!(
            all_files(&w),
            before,
            "refusal must precede all mutations: {path}"
        );
    }
}

#[test]
fn recovery_interruption_is_idempotent_and_after_state_never_replays_deletes() {
    let (_dir, mut w, after) = fixture();
    fault("write-after", 0, false);
    assert!(w
        .checkout_transaction(recovery::Operation::Switch, after.clone())
        .is_err());
    fault("delete-after", 0, false);
    assert!(w.recover_pending().is_err());
    fault("finalize-before", 0, false);
    assert!(w.recover_pending().is_err());
    fs::write(w.root.join("deleted-a"), b"new untracked artifact").unwrap();
    w.recover_pending().unwrap(); // after-state verifies target only; old-only path now untracked.
    assert_eq!(
        fs::read(w.root.join("deleted-a")).unwrap(),
        b"new untracked artifact"
    );
    assert_eq!(w.state, after);
}

#[test]
fn metadata_and_object_corruption_refuse_without_mutation() {
    for variant in [
        "truncated",
        "version",
        "unknown",
        "duplicate",
        "third-state",
        "missing",
        "wrong-id",
        "wrong-kind",
        "bad-hash",
        "oversized",
        "unknown-state",
        "duplicate-map",
        "delta",
    ] {
        let (_dir, mut w, after) = fixture();
        fault("journal-after", 0, false);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after)
            .is_err());
        let journal_path = w.meta.join("checkout.json");
        let mut j: Value = serde_json::from_slice(&fs::read(&journal_path).unwrap()).unwrap();
        match variant {
            "truncated" => fs::write(&journal_path, b"{").unwrap(),
            "oversized" => {
                let f = fs::OpenOptions::new()
                    .write(true)
                    .open(&journal_path)
                    .unwrap();
                f.set_len((recovery::MAX_JOURNAL + 1) as u64).unwrap();
            }
            "duplicate" => {
                let s = fs::read_to_string(&journal_path).unwrap().replacen(
                    '{',
                    "{\"version\":\"checkout-v1\",",
                    1,
                );
                fs::write(&journal_path, s).unwrap();
            }
            "third-state" => {
                let mut s = w.state.clone();
                s.branch = "next".into();
                s.remote = Some("third/state".into());
                fs::write(w.meta.join("state.json"), serde_json::to_vec(&s).unwrap()).unwrap();
            }
            "unknown-state" => {
                let mut s = serde_json::to_value(&w.state).unwrap();
                s["extra"] = json!("keep");
                fs::write(w.meta.join("state.json"), serde_json::to_vec(&s).unwrap()).unwrap();
            }
            "duplicate-map" => {
                let s = String::from_utf8(fs::read(w.meta.join("state.json")).unwrap())
                    .unwrap()
                    .replacen("\"heads\":{", "\"heads\":{\"main\":null,", 1);
                fs::write(w.meta.join("state.json"), s).unwrap();
            }
            "missing" | "wrong-id" | "wrong-kind" | "bad-hash" => {
                let id = w.tree(w.state.heads["next"].as_deref()).unwrap()["a"].clone();
                let p = w.meta.join("objects").join(id);
                if variant == "missing" {
                    fs::remove_file(p).unwrap();
                } else {
                    let mut r = if variant == "wrong-kind" {
                        Object::Tree(Tree::new()).record().unwrap()
                    } else {
                        Object::Blob(b"bad".to_vec()).record().unwrap()
                    };
                    if variant == "bad-hash" {
                        r.id = p.file_name().unwrap().to_str().unwrap().into();
                    }
                    fs::write(p, serde_json::to_vec(&r).unwrap()).unwrap();
                }
            }
            _ => {
                match variant {
                    "version" => j["version"] = json!("checkout-v2"),
                    "unknown" => j["delete"] = json!(["outside"]),
                    "delta" => j["after"]["remote"] = json!("other/repo"),
                    _ => unreachable!(),
                }
                fs::write(&journal_path, serde_json::to_vec(&j).unwrap()).unwrap();
            }
        }
        let before = all_files(&w);
        assert!(w.recover_pending().is_err(), "{variant}");
        assert_eq!(all_files(&w), before, "{variant}");
    }
}

#[test]
fn unsupported_transitions_and_dirty_preflight_never_publish_journal() {
    for (old_path, new_path) in [
        ("a", "a/b"),
        ("a/b", "a"),
        ("Name", "name"),
        ("Dir/a", "dir/b"),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let mut w = Workspace::init(dir.path(), None, None).unwrap();
        let old = snapshot(&w, &[(old_path, "old")]);
        let new = snapshot(&w, &[(new_path, "new")]);
        let p = w.root.join(old_path);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, b"old").unwrap();
        w.state.heads.insert("main".into(), Some(old));
        w.state.heads.insert("next".into(), Some(new));
        w.save().unwrap();
        let mut after = w.state.clone();
        after.branch = "next".into();
        let before = all_files(&w);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after)
            .is_err());
        assert_eq!(all_files(&w), before);
    }
}

#[test]
fn noop_and_unborn_are_explicit_transactions() {
    let dir = tempfile::tempdir().unwrap();
    let mut w = Workspace::init(dir.path(), None, None).unwrap();
    let after = w.state.clone();
    fault("journal-after", 0, false);
    assert!(w
        .checkout_transaction(recovery::Operation::Switch, after.clone())
        .is_err());
    w.recover_pending().unwrap();
    assert_eq!(w.state, after);
    let (_dir, mut w, _) = fixture();
    w.state.heads.insert("empty".into(), None);
    w.save().unwrap();
    let mut after = w.state.clone();
    after.branch = "empty".into();
    w.checkout_transaction(recovery::Operation::Switch, after.clone())
        .unwrap();
    assert_eq!(w.state, after);
    assert!(!w.root.join("a").exists());
}

#[test]
fn atomic_io_failures_preserve_recoverability() {
    for label in [
        "atomic-temp",
        "atomic-write",
        "atomic-sync",
        "atomic-persist",
        "atomic-persisted",
    ] {
        for nth in 0..5 {
            // four changed writes followed by state publication
            let (_dir, mut w, after) = fixture();
            fault(label, nth, false);
            assert!(
                w.checkout_transaction(recovery::Operation::Switch, after.clone())
                    .is_err(),
                "hook not reached: {label}:{nth}"
            );
            w.recover_pending().unwrap();
            assert_target(&w, &after);
        }
    }
}

#[test]
fn clone_and_pull_capture_disk_before_and_complete_remote_after() {
    for operation in [recovery::Operation::Clone, recovery::Operation::Pull] {
        let dir = tempfile::tempdir().unwrap();
        let mut w = Workspace::init(
            dir.path(),
            Some("owner/repo".into()),
            Some("http://127.0.0.1:8080/".into()),
        )
        .unwrap();
        let target = snapshot(&w, &[("downloaded", "target")]);
        let before = w.state.clone();
        // Same RAM-only update performed by download(). It must NOT become journal.before.
        w.state
            .remote_heads
            .insert("main".into(), Some(target.clone()));
        let mut after = w.state.clone();
        after.heads.insert("main".into(), Some(target));
        fault("journal-after", 0, false);
        assert!(w.checkout_transaction(operation, after.clone()).is_err());
        let j: Value =
            serde_json::from_slice(&fs::read(w.meta.join("checkout.json")).unwrap()).unwrap();
        assert_eq!(j["before"], serde_json::to_value(before).unwrap());
        assert_eq!(j["after"], serde_json::to_value(&after).unwrap());
        w.recover_pending().unwrap();
        assert_eq!(w.state, after);
        assert_eq!(fs::read(w.root.join("downloaded")).unwrap(), b"target");
    }
}

#[test]
fn final_state_edits_and_preflight_dirty_changes_are_never_overwritten() {
    for pending_after in [false, true] {
        let (_dir, mut w, after) = fixture();
        if pending_after {
            fault("finalize-before", 0, false);
            assert!(w
                .checkout_transaction(recovery::Operation::Switch, after.clone())
                .is_err());
        }
        fs::write(w.root.join("a"), b"user edit").unwrap();
        let before = all_files(&w);
        let result = if pending_after {
            w.recover_pending()
        } else {
            w.checkout_transaction(recovery::Operation::Switch, after)
        };
        assert!(result.is_err());
        assert_eq!(all_files(&w), before);
    }
}

#[test]
fn directory_blockers_preserve_all_files() {
    for path in ["a", "created-a", "nested"] {
        let (_dir, mut w, after) = fixture();
        fault("journal-after", 0, false);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after)
            .is_err());
        if path == "nested" {
            fs::write(w.root.join(path), b"untracked ancestor").unwrap();
        } else {
            if w.root.join(path).exists() {
                fs::remove_file(w.root.join(path)).unwrap();
            }
            fs::create_dir(w.root.join(path)).unwrap();
            fs::write(w.root.join(path).join("keep"), b"artifact").unwrap();
        }
        let before = all_files(&w);
        assert!(w.recover_pending().is_err());
        assert_eq!(all_files(&w), before);
    }
}

#[test]
fn journal_publication_failures_leave_old_manifest_and_no_pending_intent() {
    for label in [
        "journal-temp",
        "journal-write",
        "journal-sync",
        "journal-persist",
    ] {
        let (_dir, mut w, after) = fixture();
        let before = all_files(&w);
        fault(label, 0, false);
        assert!(
            w.checkout_transaction(recovery::Operation::Switch, after)
                .is_err(),
            "hook not reached: {label}"
        );
        assert_eq!(all_files(&w), before);
    }
}

#[test]
fn init_also_explains_pending_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let w = Workspace::init(dir.path(), None, None).unwrap();
    fs::write(w.meta.join("checkout.json"), b"pending").unwrap();
    drop(w);
    let err = Workspace::init(dir.path(), None, None).err().unwrap();
    assert!(format!("{err:#}").contains("flow recover"));
}

#[test]
fn process_exit_and_replay_exit_boundary_matrix() {
    for (label, count) in [
        ("journal-after", 1),
        ("write-before", 4),
        ("write-after", 4),
        ("delete-before", 2),
        ("delete-after", 2),
        ("state-before", 1),
        ("state-after", 1),
        ("finalize-before", 1),
        ("finalize-after", 1),
        ("atomic-write", 5),
        ("atomic-sync", 5),
        ("atomic-persist", 5),
        ("atomic-persisted", 5),
    ] {
        for nth in 0..count {
            let (dir, w, after) = fixture();
            drop(w);
            let output = child(dir.path(), &format!("crash:{label}:{nth}"));
            assert_eq!(
                output.status.code(),
                Some(73),
                "{label}:{nth} {} {}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            assert!(
                child(dir.path(), "recover").status.success(),
                "{label}:{nth}"
            );
            let meta = dir.path().join(".forge");
            let lock = lock_workspace(&meta).unwrap();
            let w = Workspace {
                root: dir.path().to_path_buf(),
                state: recovery::read_state(&meta).unwrap(),
                meta,
                _lock: lock,
            };
            assert_target(&w, &after);
        }
    }
    for label in [
        "write-after",
        "delete-after",
        "state-after",
        "finalize-before",
    ] {
        let (dir, mut w, after) = fixture();
        fault("journal-after", 0, false);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after.clone())
            .is_err());
        drop(w);
        assert_eq!(
            child(dir.path(), &format!("replay-crash:{label}:0"))
                .status
                .code(),
            Some(73)
        );
        assert!(child(dir.path(), "recover").status.success());
        assert!(child(dir.path(), "recover").status.success());
        assert_eq!(
            recovery::read_state(&dir.path().join(".forge")).unwrap(),
            after
        );
    }
}

#[test]
fn real_switch_clone_pull_callers_publish_complete_after_state() {
    let (dir, w, after) = fixture();
    drop(w);
    assert_eq!(child(dir.path(), "switch-caller").status.code(), Some(73));
    assert!(child(dir.path(), "recover").status.success());
    assert_eq!(
        recovery::read_state(&dir.path().join(".forge")).unwrap(),
        after
    );
    for clone in [true, false] {
        let dir = tempfile::tempdir().unwrap();
        let cache_dir = tempfile::tempdir().unwrap();
        let cache = Workspace::init(cache_dir.path(), None, None).unwrap();
        let target = snapshot(&cache, &[("file", "remote bytes")]);
        let records = cache.upload_records(&target, None).unwrap();
        let (api, worker) = super::resource_tests::serve(
            json!({"refs":[{"name":"main","head":target}],"objects":records}),
        );
        let root = if clone {
            dir.path().join("clone")
        } else {
            let w = Workspace::init(
                dir.path(),
                Some("owner/repo".into()),
                Some(api.origin.to_string()),
            )
            .unwrap();
            drop(w);
            dir.path().to_path_buf()
        };
        let mode = if clone { "clone-caller" } else { "pull-caller" };
        let output = std::process::Command::new(env::current_exe().unwrap())
            .args(["--exact", "recovery_tests::recovery_child", "--nocapture"])
            .current_dir(dir.path())
            .env("FLOW_TEST_CHILD", mode)
            .env("FLOW_TEST_ORIGIN", api.origin.as_str())
            .env("FORGE_TOKEN", "owned-disposable-fixture")
            .output()
            .unwrap();
        worker.join().unwrap();
        assert_eq!(
            output.status.code(),
            Some(73),
            "{} {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let before = recovery::read_state(&root.join(".forge")).unwrap();
        assert!(before.remote_heads.is_empty());
        assert_eq!(before.heads["main"], None);
        assert!(child(&root, "recover").status.success());
        let after = recovery::read_state(&root.join(".forge")).unwrap();
        assert_eq!(after.remote_heads["main"].as_deref(), Some(target.as_str()));
        assert_eq!(after.heads["main"].as_deref(), Some(target.as_str()));
        assert_eq!(after.origin.as_deref(), Some(api.origin.as_str()));
        assert_eq!(after.remote.as_deref(), Some("owner/repo"));
        assert_eq!(fs::read(root.join("file")).unwrap(), b"remote bytes");
    }
}

#[cfg(windows)]
#[test]
fn native_windows_sharing_failure_keeps_journal_and_recovers() {
    use std::os::windows::fs::OpenOptionsExt;
    let (_dir, mut w, after) = fixture();
    // Permit preflight reads, deny destination replacement/deletion (no FILE_SHARE_DELETE).
    let blocker = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(w.root.join("b"))
        .unwrap();
    let err = w
        .checkout_transaction(recovery::Operation::Switch, after.clone())
        .unwrap_err();
    assert!(format!("{err:#}").contains("flow recover"));
    assert_eq!(fs::read(w.root.join("a")).unwrap(), b"new-a");
    assert_eq!(fs::read(w.root.join("b")).unwrap(), b"old-b");
    assert!(w.meta.join("checkout.json").is_file());
    drop(blocker);
    w.recover_pending().unwrap();
    assert_target(&w, &after);
}

// This oracle never follows a reparse node, including directory junctions.
#[derive(Debug, PartialEq, Eq)]
struct ReparseEntry {
    kind: &'static str,
    attributes: u32,
    bytes: Vec<u8>,
    target: Option<PathBuf>,
}
fn reparse_manifest(root: &Path) -> BTreeMap<PathBuf, ReparseEntry> {
    fn walk(root: &Path, path: &Path, out: &mut BTreeMap<PathBuf, ReparseEntry>) {
        let meta = fs::symlink_metadata(path).unwrap();
        #[cfg(windows)]
        let attributes = {
            use std::os::windows::fs::MetadataExt;
            meta.file_attributes()
        };
        #[cfg(not(windows))]
        let attributes = 0;
        let link = meta.file_type().is_symlink() || attributes & 0x400 != 0;
        let entry = ReparseEntry {
            kind: if link {
                "link"
            } else if meta.is_dir() {
                "dir"
            } else {
                "file"
            },
            attributes,
            bytes: if !link && meta.is_file() && path.file_name().unwrap() == "workspace.lock" {
                // The OS byte-range lock forbids reading this owned empty lockfile.
                assert_eq!(meta.len(), 0);
                vec![]
            } else if !link && meta.is_file() {
                fs::read(path).unwrap()
            } else {
                vec![]
            },
            target: if link {
                Some(fs::read_link(path).unwrap())
            } else {
                None
            },
        };
        out.insert(path.strip_prefix(root).unwrap().to_path_buf(), entry);
        if !link && meta.is_dir() {
            for child in fs::read_dir(path).unwrap() {
                walk(root, &child.unwrap().path(), out);
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

// Retain on any panic/error: never let TempDir recursively clean a live link.
// Successful cleanup validates both owned roots, unlinks only the verified link,
// then proves neither tree contains reparse nodes before recursive removal.
struct ReparseDirs {
    root: PathBuf,
    external: PathBuf,
}
impl ReparseDirs {
    fn cleanup(
        self,
        link: &Path,
        target: &Path,
        directory: bool,
        outside: &BTreeMap<PathBuf, ReparseEntry>,
    ) {
        assert_eq!(
            fs::canonicalize(link).unwrap(),
            fs::canonicalize(target).unwrap()
        );
        let manifest = reparse_manifest(&self.root);
        assert_eq!(
            manifest[link.strip_prefix(&self.root).unwrap()].kind,
            "link"
        );
        #[cfg(windows)]
        if directory {
            fs::remove_dir(link).unwrap();
        } else {
            fs::remove_file(link).unwrap();
        }
        #[cfg(not(windows))]
        {
            let _ = directory;
            fs::remove_file(link).unwrap();
        }
        assert_eq!(
            &reparse_manifest(&self.external),
            outside,
            "unlink changed outside target"
        );
        assert_eq!(
            fs::symlink_metadata(link).unwrap_err().kind(),
            std::io::ErrorKind::NotFound
        );
        for root in [&self.root, &self.external] {
            assert_eq!(fs::canonicalize(root).unwrap(), *root);
            assert!(reparse_manifest(root).values().all(|e| e.kind != "link"));
            fs::remove_dir_all(root).unwrap();
            assert!(!root.exists());
        }
        eprintln!(
            "CLEANUP link-first: {} ; {}",
            self.root.display(),
            self.external.display()
        );
    }
}

fn exercise_reparse(node: &str, junction: bool, phase: &str) -> bool {
    let (dir, mut w, after) = fixture();
    let external = tempfile::tempdir().unwrap();
    // keep() disables implicit recursive cleanup even if an assertion panics.
    let dirs = ReparseDirs {
        root: fs::canonicalize(dir.keep()).unwrap(),
        external: fs::canonicalize(external.keep()).unwrap(),
    };
    eprintln!(
        "FIXTURE node={node} junction={junction} phase={phase} root={} external={}",
        dirs.root.display(),
        dirs.external.display()
    );
    assert_eq!(fs::canonicalize(&dirs.root).unwrap(), dirs.root);
    assert_eq!(fs::canonicalize(&dirs.external).unwrap(), dirs.external);
    assert!(!dirs.external.starts_with(&dirs.root));
    assert!(!dirs.root.starts_with(&dirs.external));
    fs::write(dirs.external.join("sentinel"), b"do not touch").unwrap();
    // Correct-looking bytes ensure a missing metadata node check cannot merely
    // fail parsing an unrelated sentinel instead of detecting the reparse point.
    if phase != "ordinary" || node == ".forge/checkout.json" {
        fault("journal-after", 0, false);
        let err = w
            .checkout_transaction(recovery::Operation::Switch, after.clone())
            .unwrap_err();
        assert!(format!("{err:#}").contains("injected I/O error at journal-after"));
        if phase == "after" {
            let journal = fs::read(w.meta.join("checkout.json")).unwrap();
            w.recover_pending().unwrap();
            assert_target(&w, &after);
            fs::write(w.meta.join("checkout.json"), journal).unwrap();
        }
    }
    let p = dirs.root.join(node);
    let directory = node == "nested" || junction;
    let target = if directory {
        dirs.external.clone()
    } else {
        dirs.external.join(if node == ".forge/checkout.json" {
            "journal"
        } else {
            "sentinel"
        })
    };
    if node == ".forge/checkout.json" && !junction {
        fs::copy(&p, &target).unwrap();
    }
    if p.exists() {
        if p.is_dir() {
            // Only the literal owned fixture file/empty directory; no recursion.
            fs::remove_file(p.join("created-b")).unwrap();
            fs::remove_dir(&p).unwrap();
        } else {
            fs::remove_file(&p).unwrap();
        }
    }
    let setup_inside = reparse_manifest(&dirs.root);
    let setup_outside = reparse_manifest(&dirs.external);
    #[cfg(windows)]
    let result = if junction {
        let output = std::process::Command::new("cmd.exe")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(&p)
            .arg(&target)
            .output()
            .unwrap();
        assert!(output.status.success(), "junction setup failed: {output:?}");
        Ok::<(), std::io::Error>(())
    } else if directory {
        std::os::windows::fs::symlink_dir(&target, &p)
    } else {
        std::os::windows::fs::symlink_file(&target, &p)
    };
    #[cfg(unix)]
    let result = std::os::unix::fs::symlink(&target, &p);
    if let Err(error) = result {
        eprintln!(
            "UNRUN node={node} phase={phase}: link creation failed: {error}; raw_os_error={:?}",
            error.raw_os_error()
        );
        assert_eq!(
            fs::symlink_metadata(&p).unwrap_err().kind(),
            std::io::ErrorKind::NotFound
        );
        assert_eq!(reparse_manifest(&dirs.root), setup_inside);
        assert_eq!(reparse_manifest(&dirs.external), setup_outside);
        // No link was created; both owned trees are checked before removal.
        drop(w);
        for root in [&dirs.root, &dirs.external] {
            assert_eq!(fs::canonicalize(root).unwrap(), *root);
            assert!(reparse_manifest(root).values().all(|e| e.kind != "link"));
            fs::remove_dir_all(root).unwrap();
            assert!(!root.exists());
        }
        eprintln!("CLEANUP no-link owned roots removed");
        return false;
    }
    let meta = fs::symlink_metadata(&p).unwrap();
    #[cfg(windows)]
    {
        use std::os::windows::fs::{FileTypeExt, MetadataExt};
        assert_ne!(meta.file_attributes() & 0x400, 0);
        if !junction {
            assert!(if directory {
                meta.file_type().is_symlink_dir()
            } else {
                meta.file_type().is_symlink_file()
            });
        }
        let tag = std::process::Command::new("fsutil.exe")
            .args(["reparsepoint", "query"])
            .arg(&p)
            .output()
            .unwrap();
        assert!(tag.status.success(), "reparse tag query failed: {tag:?}");
        let text = String::from_utf8_lossy(&tag.stdout).to_lowercase();
        assert!(
            text.contains(if junction { "0xa0000003" } else { "0xa000000c" }),
            "{text}"
        );
        eprintln!(
            "REPARSE node={node} attributes={:#x} tag={} target={}",
            meta.file_attributes(),
            if junction { "0xa0000003" } else { "0xa000000c" },
            fs::read_link(&p).unwrap().display()
        );
    }
    #[cfg(not(windows))]
    assert!(meta.file_type().is_symlink());
    assert_eq!(
        fs::canonicalize(&p).unwrap(),
        fs::canonicalize(&target).unwrap()
    );
    let before = reparse_manifest(&dirs.root);
    let outside = reparse_manifest(&dirs.external);
    assert_eq!(
        fs::read(dirs.external.join("sentinel")).unwrap(),
        b"do not touch"
    );
    let err = if phase == "ordinary" {
        w.checkout_transaction(recovery::Operation::Switch, after)
            .unwrap_err()
    } else {
        w.recover_pending().unwrap_err()
    };
    let reason = format!("{err:#}");
    assert!(
        reason.contains(if phase == "ordinary" && node == ".forge/checkout.json" {
            "flow recover"
        } else if cfg!(windows) {
            "reparse points are unsupported"
        } else {
            "unsupported filesystem entry"
        }),
        "{reason}"
    );
    assert_eq!(
        reparse_manifest(&dirs.root),
        before,
        "inside mutation: {node} {phase}"
    );
    assert_eq!(
        reparse_manifest(&dirs.external),
        outside,
        "outside mutation: {node} {phase}"
    );
    eprintln!("EXECUTED node={node} junction={junction} phase={phase}: specific refusal; exact inside/outside manifests unchanged");
    drop(w);
    dirs.cleanup(&p, &target, directory, &outside);
    true
}

#[test]
#[cfg_attr(
    windows,
    ignore = "requires real file/directory symlinks; run explicitly with --ignored --nocapture"
)]
fn symlink_leaf_ancestor_and_metadata_refuse_without_touching_external_target() {
    let mut unavailable = 0;
    let mut executed = 0;
    for node in ["a", "nested", ".forge/checkout.json"] {
        // The original three are pending recovery with State=before.
        if !exercise_reparse(node, false, "before") {
            unavailable += 1;
            continue;
        }
        executed += 1;
        for phase in ["ordinary", "after"] {
            assert!(
                exercise_reparse(node, false, phase),
                "capability changed mid-run"
            );
        }
    }
    eprintln!("ORIGINAL SUBCASES executed={executed} unrun={unavailable} total=3; ordinary/after extensions execute only when capable");
    assert_eq!(
        unavailable, 0,
        "CAPABILITY UNAVAILABLE is NOT application rejection/pass"
    );
}

#[cfg(windows)]
#[test]
fn windows_junction_ancestor_refused_without_traversal() {
    for phase in ["ordinary", "before", "after"] {
        assert!(exercise_reparse("nested", true, phase));
    }
}

#[test]
fn embedded_state_size_limits_and_invalid_state_paths_refuse_without_mutation() {
    for variant in [
        "embedded-size",
        "state-size",
        "path",
        "id",
        "origin",
        "staged",
    ] {
        let (_dir, mut w, after) = fixture();
        fault("journal-after", 0, false);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after)
            .is_err());
        let p = w.meta.join("checkout.json");
        let mut j: Value = serde_json::from_slice(&fs::read(&p).unwrap()).unwrap();
        match variant {
            "embedded-size" => {
                // Valid branch keys and IDs; serialize past 10 MiB while total journal is within its envelope.
                let heads = j["before"]["heads"].as_object_mut().unwrap();
                for i in 0..60_000 {
                    heads.insert(format!("b{i:06}{}", "x".repeat(118)), json!("0".repeat(64)));
                }
                fs::write(&p, serde_json::to_vec(&j).unwrap()).unwrap();
            }
            "state-size" => {
                let f = fs::OpenOptions::new()
                    .write(true)
                    .open(w.meta.join("state.json"))
                    .unwrap();
                f.set_len((recovery::MAX_STATE + 1) as u64).unwrap();
            }
            "path" => {
                j["before"]["staged"]["../outside"] = Value::Null;
                fs::write(&p, serde_json::to_vec(&j).unwrap()).unwrap();
            }
            "id" => {
                j["before"]["heads"]["main"] = json!("not-an-id");
                fs::write(&p, serde_json::to_vec(&j).unwrap()).unwrap();
            }
            "origin" => {
                j["before"]["origin"] = json!("https://username:fixture-secret@example.invalid/");
                fs::write(&p, serde_json::to_vec(&j).unwrap()).unwrap();
            }
            "staged" => {
                j["after"]["staged"]["a"] = Value::Null;
                fs::write(&p, serde_json::to_vec(&j).unwrap()).unwrap();
            }
            _ => unreachable!(),
        }
        let before = all_files(&w);
        assert!(w.recover_pending().is_err(), "{variant}");
        assert_eq!(all_files(&w), before);
    }
}

#[test]
fn wrong_kind_references_and_missing_old_objects_fail_before_journal() {
    for wrong_kind in [false, true] {
        let (_dir, mut w, mut after) = fixture();
        if wrong_kind {
            let not_blob = w.write_object(&Object::Tree(Tree::new())).unwrap();
            let tree = w
                .write_object(&Object::Tree(Tree::from([("bad".into(), not_blob)])))
                .unwrap();
            let commit = w
                .write_object(&Object::Commit(Commit {
                    tree,
                    parents: vec![],
                    author_id: "0".repeat(32),
                    username: "local".into(),
                    display_name: "Local".into(),
                    timestamp: 0,
                    message: "wrong kind".into(),
                }))
                .unwrap();
            w.state.heads.insert("next".into(), Some(commit));
            w.save().unwrap();
            after = w.state.clone();
            after.branch = "next".into();
        } else {
            let old_blob = w.tree(w.head()).unwrap()["stable"].clone();
            fs::remove_file(w.meta.join("objects").join(old_blob)).unwrap();
        }
        let before = all_files(&w);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after)
            .is_err());
        assert_eq!(all_files(&w), before);
    }
}

#[test]
fn process_exit_before_journal_publication_keeps_old_state_and_files() {
    for label in [
        "journal-before",
        "journal-temp",
        "journal-write",
        "journal-sync",
        "journal-persist",
    ] {
        let (dir, w, before) = fixture();
        let state = w.state.clone();
        drop(w);
        assert_eq!(
            child(dir.path(), &format!("crash:{label}:0")).status.code(),
            Some(73)
        );
        assert!(!dir.path().join(".forge/checkout.json").exists());
        assert_eq!(
            recovery::read_state(&dir.path().join(".forge")).unwrap(),
            state
        );
        for (p, bytes) in [
            ("a", "old-a"),
            ("b", "old-b"),
            ("deleted-a", "gone-a"),
            ("deleted-b", "gone-b"),
            ("stable", "same"),
        ] {
            assert_eq!(fs::read(dir.path().join(p)).unwrap(), bytes.as_bytes());
        }
        assert!(!dir.path().join("created-a").exists());
        assert!(child(dir.path(), "recover").status.success());
        assert_ne!(state, before); // fixture target was not published.
    }
}

#[test]
fn native_finalization_failure_is_verify_only_on_retry() {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let (_dir, mut w, after) = fixture();
        fault("finalize-before", 0, false);
        assert!(w
            .checkout_transaction(recovery::Operation::Switch, after.clone())
            .is_err());
        let blocker = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(w.meta.join("checkout.json"))
            .unwrap();
        let before = all_files(&w);
        assert!(w.recover_pending().is_err());
        assert_eq!(all_files(&w), before);
        drop(blocker);
        w.recover_pending().unwrap();
        assert_target(&w, &after);
    }
}

#[test]
fn pull_fast_forward_preserves_unrelated_refs_and_divergence_refuses() {
    for diverge in [false, true] {
        let (_dir, mut w, _) = fixture();
        w.state.remote = Some("owner/repo".into());
        w.state.origin = Some("http://127.0.0.1:8080/".into());
        let old = w.head().unwrap().to_owned();
        let target = w.state.heads["next"].as_deref().unwrap();
        let mut c = w.commit(target).unwrap();
        if !diverge {
            c.parents = vec![old.clone()];
        }
        let target = w.write_object(&Object::Commit(c)).unwrap();
        w.state
            .remote_heads
            .insert("unrelated".into(), Some(old.clone()));
        w.save().unwrap();
        let before = all_files(&w);
        // Download changes this in memory only.
        w.state
            .remote_heads
            .insert("main".into(), Some(target.clone()));
        let mut after = w.state.clone();
        after.heads.insert("main".into(), Some(target));
        let result = w.checkout_transaction(recovery::Operation::Pull, after.clone());
        if diverge {
            assert!(result.is_err());
            assert_eq!(all_files(&w), before);
        } else {
            result.unwrap();
            assert_eq!(w.state, after);
            assert_eq!(
                w.state.remote_heads["unrelated"].as_deref(),
                Some(old.as_str())
            );
            assert_eq!(fs::read(w.root.join("a")).unwrap(), b"new-a");
        }
    }
}

#[test]
fn unborn_clone_recovery_preserves_complete_null_heads() {
    let dir = tempfile::tempdir().unwrap();
    let mut w = Workspace::init(
        dir.path(),
        Some("owner/repo".into()),
        Some("http://127.0.0.1:8080/".into()),
    )
    .unwrap();
    let mut after = w.state.clone();
    after.remote_heads.insert("main".into(), None);
    fault("state-after", 0, false);
    assert!(w
        .checkout_transaction(recovery::Operation::Clone, after.clone())
        .is_err());
    w.recover_pending().unwrap();
    assert_eq!(w.state, after);
    assert!(!w.meta.join("checkout.json").exists());
}
