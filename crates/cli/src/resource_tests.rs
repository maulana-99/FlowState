use super::*;

fn checkout(w: &mut Workspace, head: Option<&str>) -> Result<()> {
    let mut after = w.state.clone();
    after
        .heads
        .insert(after.branch.clone(), head.map(str::to_owned));
    after
        .remote_heads
        .insert(after.branch.clone(), head.map(str::to_owned));
    w.checkout_transaction(recovery::Operation::Clone, after)
}

fn workspace() -> (tempfile::TempDir, Workspace) {
    let dir = tempfile::tempdir().unwrap();
    let w = Workspace::init(
        dir.path(),
        Some("owner/repo".into()),
        Some("http://127.0.0.1:8080/".into()),
    )
    .unwrap();
    (dir, w)
}
fn head(tree: &ObjectRecord) -> ObjectRecord {
    Object::Commit(Commit {
        tree: tree.id.clone(),
        parents: vec![],
        author_id: "1".repeat(32),
        username: "owner".into(),
        display_name: "owner".into(),
        timestamp: 1,
        message: "fixture".into(),
    })
    .record()
    .unwrap()
}
fn manifest(w: &Workspace) -> BTreeMap<String, Vec<u8>> {
    fn walk(root: &Path, at: &Path, files: &mut BTreeMap<String, Vec<u8>>) {
        for entry in fs::read_dir(at).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(root, &path, files);
            } else {
                let bytes = if path.file_name().unwrap() == "workspace.lock" {
                    vec![]
                } else {
                    fs::read(&path).unwrap()
                };
                files.insert(
                    path.strip_prefix(root)
                        .unwrap()
                        .to_string_lossy()
                        .into_owned(),
                    bytes,
                );
            }
        }
    }
    let mut files = BTreeMap::new();
    walk(&w.root, &w.root, &mut files);
    files
}
fn expanded_fixture() -> (ObjectRecord, ObjectRecord, ObjectRecord) {
    let blob = Object::Blob(vec![7; MAX_BLOB]).record().unwrap();
    let tree = Object::Tree(
        (0..11)
            .map(|i| (format!("file{i:02}"), blob.id.clone()))
            .collect(),
    )
    .record()
    .unwrap();
    let commit = head(&tree);
    (blob, tree, commit)
}
#[test]
fn checkout_resource_rejection_preserves_entire_workspace() {
    let (_dir, mut w) = workspace();
    let (blob, tree, head) = expanded_fixture();
    for record in [&blob, &tree, &head] {
        w.write_record(record).unwrap();
    }
    let before = manifest(&w);
    assert!(checkout(&mut w, Some(&head.id)).is_err());
    assert_eq!(manifest(&w), before);
}

// Controlled loopback response, no environment credentials or running server required.
pub(super) fn serve(value: Value) -> (Api, std::thread::JoinHandle<()>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    let data = value.to_string();
    let worker = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(20)))
            .unwrap();
        let mut request = Vec::new();
        let mut byte = [0];
        while !request.ends_with(b"\r\n\r\n") {
            stream.read_exact(&mut byte).unwrap();
            request.push(byte[0]);
        }
        let headers = String::from_utf8(request).unwrap();
        let length: usize = headers
            .lines()
            .find_map(|line| {
                line.to_ascii_lowercase()
                    .strip_prefix("content-length:")
                    .map(|n| n.trim().parse().unwrap())
            })
            .unwrap_or(0);
        let mut body = vec![0; length];
        stream.read_exact(&mut body).unwrap();
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", data.len(), data).unwrap();
    });
    (
        Api {
            client: Client::new(),
            origin,
            token: "disposable-fixture".into(),
        },
        worker,
    )
}
#[test]
fn download_preflight_rejects_expansion_before_cache_or_state_writes() {
    let (_dir, mut w) = workspace();
    let (blob, tree, head) = expanded_fixture();
    w.write_record(&blob).unwrap(); // Incoming + existing overlay.
    let before = manifest(&w);
    let state = serde_json::to_value(&w.state).unwrap();
    let (api, worker) =
        serve(json!({"refs":[{"name":"main","head":head.id}],"objects":[tree,head]}));
    let result = download(&mut w, &api, "main");
    worker.join().unwrap();
    assert!(result.is_err());
    assert_eq!(manifest(&w), before);
    assert_eq!(serde_json::to_value(&w.state).unwrap(), state);
}

#[test]
fn maximum_blob_cli_download_checkout_upload_roundtrip() {
    let (_dir, mut w) = workspace();
    let blob = Object::Blob(vec![9; MAX_BLOB]).record().unwrap();
    let tree = Object::Tree(BTreeMap::from([("maximum.bin".into(), blob.id.clone())]))
        .record()
        .unwrap();
    let head = head(&tree);
    let (api, worker) =
        serve(json!({"refs":[{"name":"main","head":head.id}],"objects":[head,tree,blob]}));
    let downloaded = download(&mut w, &api, "main").unwrap();
    worker.join().unwrap();
    assert_eq!(downloaded.as_deref(), Some(head.id.as_str()));
    checkout(&mut w, downloaded.as_deref()).unwrap();
    assert_eq!(
        fs::read(w.root.join("maximum.bin")).unwrap(),
        vec![9; MAX_BLOB]
    );
    let records = w.upload_records(&head.id, None).unwrap();
    assert_eq!(records.len(), 3);
    assert!(records
        .iter()
        .any(|r| r.id == blob.id && r.data == blob.data));
}

#[test]
fn cli_transfer_rejects_aggregate_valid_records_without_mutation() {
    let (_dir, w) = workspace();
    let mut objects = Vec::new();
    let mut paths = Tree::new();
    for i in 0..12u8 {
        let blob = Object::Blob(vec![i; 990_000]).record().unwrap();
        paths.insert(format!("file{i}"), blob.id.clone());
        w.write_record(&blob).unwrap();
        objects.push(blob);
    }
    let tree = Object::Tree(paths).record().unwrap();
    let head = head(&tree);
    w.write_record(&tree).unwrap();
    w.write_record(&head).unwrap();
    objects.extend([tree, head.clone()]);
    let before = manifest(&w);
    assert!(w.upload_records(&head.id, None).is_err());
    let response = Fetch {
        objects,
        refs: vec![],
    };
    assert!(w.preflight_fetch(&response, Some(&head.id)).is_err());
    assert_eq!(manifest(&w), before);
    let (_empty_dir, mut empty) = workspace();
    let before = manifest(&empty);
    let state = serde_json::to_value(&empty.state).unwrap();
    let (api, worker) =
        serve(json!({"refs":[{"name":"main","head":head.id}],"objects":response.objects}));
    assert!(download(&mut empty, &api, "main").is_err());
    worker.join().unwrap();
    assert_eq!(manifest(&empty), before);
    assert_eq!(serde_json::to_value(&empty.state).unwrap(), state);
}

#[test]
fn download_malformed_later_record_leaves_cache_and_state_unchanged() {
    let (_dir, mut w) = workspace();
    let good = Object::Blob(b"valid".to_vec()).record().unwrap();
    let mut bad = Object::Blob(b"bad".to_vec()).record().unwrap();
    bad.data = "%%%".into();
    let before = manifest(&w);
    let state = serde_json::to_value(&w.state).unwrap();
    let (api, worker) = serve(json!({"refs":[{"name":"main","head":null}],"objects":[good,bad]}));
    let result = download(&mut w, &api, "main");
    worker.join().unwrap();
    assert!(result.is_err());
    assert_eq!(manifest(&w), before);
    assert_eq!(serde_json::to_value(&w.state).unwrap(), state);
}

#[test]
fn snapshot_path_occurrences_exact_plus_one_and_lookup_bounds() {
    let (_dir, w) = workspace();
    let blob = Object::Blob(vec![8; MAX_BLOB]).record().unwrap();
    let one = Object::Blob(vec![1]).record().unwrap();
    let mut tree: Tree = (0..10)
        .map(|i| (format!("file{i:02}"), blob.id.clone()))
        .collect();
    let incoming = BTreeMap::from([(blob.id.clone(), &blob), (one.id.clone(), &one)]);
    let mut looked_up = HashSet::new();
    let mut sizes = BTreeMap::new();
    w.snapshot_budget(&tree, &incoming, &mut looked_up, &mut sizes)
        .unwrap();
    assert_eq!(sizes.len(), 1);
    assert_eq!(looked_up.len(), 1);
    tree.insert("one-more-byte".into(), one.id.clone());
    assert!(w
        .snapshot_budget(&tree, &incoming, &mut looked_up, &mut sizes)
        .is_err());
    let mut looked_up: HashSet<_> = (0..1000).map(|i| format!("{i:064x}")).collect();
    assert!(w
        .snapshot_budget(
            &Tree::from([("file".into(), blob.id.clone())]),
            &incoming,
            &mut looked_up,
            &mut BTreeMap::new()
        )
        .is_err());
}

#[test]
fn checkout_keeps_dirty_untracked_and_node_guards() {
    let (_dir, mut w) = workspace();
    let blob = Object::Blob(b"original".to_vec()).record().unwrap();
    let tree = Object::Tree(Tree::from([("file".into(), blob.id.clone())]))
        .record()
        .unwrap();
    let head = head(&tree);
    for r in [&blob, &tree, &head] {
        w.write_record(r).unwrap();
    }
    fs::write(w.root.join("file"), b"untracked").unwrap();
    let before = manifest(&w);
    assert!(checkout(&mut w, Some(&head.id)).is_err());
    assert_eq!(manifest(&w), before);
    w.state.heads.insert("main".into(), Some(head.id));
    w.state.heads.insert("empty".into(), None);
    w.save().unwrap(); // The journal deliberately reads before-State from actual disk.
    let before = manifest(&w);
    let mut after = w.state.clone();
    after.branch = "empty".into();
    assert!(w
        .checkout_transaction(recovery::Operation::Switch, after)
        .is_err());
    assert_eq!(manifest(&w), before);
    // OS-independent node rejection also protects directory-as-file transitions.
    assert!(check_node(&w.meta, false).is_err());
}
