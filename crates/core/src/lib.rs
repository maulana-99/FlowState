use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};

#[cfg(test)]
mod resource_tests;

pub type Id = String;
pub type Tree = BTreeMap<String, Id>;
pub const MAX_BLOB: usize = 10 * 1024 * 1024;
// Operational policy only: never part of canonical encoding or object identity.
pub const MAX_TRANSFER: usize = 15 * 1024 * 1024;
pub const MAX_SNAPSHOT: usize = 100 * 1024 * 1024;
pub const MAX_SYNC_OBJECTS: usize = 1000;

/// Inclusive byte budget; overflow and rejection leave the running total unchanged.
pub fn charge_bytes(total: &mut usize, amount: usize, limit: usize) -> Result<()> {
    let next = total.checked_add(amount).context("resource byte budget overflow")?;
    ensure!(next <= limit, "resource byte limit exceeded");
    *total = next;
    Ok(())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Commit {
    pub tree: Id,
    pub parents: Vec<Id>,
    pub author_id: String,
    pub username: String,
    pub display_name: String,
    pub timestamp: i64,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Object {
    Blob(Vec<u8>),
    Tree(Tree),
    Commit(Commit),
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ObjectRecord {
    pub id: Id,
    pub kind: String,
    pub data: String,
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 64 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn validate_path(path: &str) -> Result<()> {
    ensure!(path.len() <= 4096, "path too long");
    for part in path.split('/') {
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
            || ["COM", "LPT"].iter().any(|prefix| {
                stem.strip_prefix(*prefix).is_some_and(|n| matches!(n, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"))
            });
        ensure!(
            !reserved && !part.is_empty() && part.len() <= 255
                && !part.ends_with(['.', ' ']) && !part.eq_ignore_ascii_case(".forge")
                && !part.chars().any(|c| c.is_control() || "\\:\"<>|?*".contains(c)),
            "invalid repository path: {path}"
        );
    }
    Ok(())
}

fn validate_tree(tree: &Tree) -> Result<()> {
    ensure!(tree.len() <= 10_000, "too many tree entries");
    let mut files = HashSet::new();
    let mut dirs = BTreeMap::new();
    for path in tree.keys() {
        validate_path(path)?;
        let folded = path.to_lowercase();
        ensure!(files.insert(folded.clone()) && !dirs.contains_key(&folded), "colliding path");
        for (index, _) in path.match_indices('/') {
            let dir = &path[..index];
            let folded = dir.to_lowercase();
            ensure!(!files.contains(&folded), "file/directory collision");
            if let Some(previous) = dirs.insert(folded, dir) {
                ensure!(previous == dir, "colliding directory spelling");
            }
        }
    }
    Ok(())
}

pub fn validate_branch(name: &str) -> Result<()> {
    ensure!(
        !name.is_empty() && name.len() <= 128
            && name.split('/').all(|p| p.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
                && p.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                && !p.ends_with('.') && !p.to_ascii_lowercase().ends_with(".lock") && !p.contains("..")),
        "invalid branch name"
    );
    validate_path(name)
}

fn put_hash(out: &mut Vec<u8>, id: &str) -> Result<()> {
    ensure!(valid_id(id), "invalid object ID");
    out.extend(hex::decode(id)?);
    Ok(())
}

fn hash(kind: &str, bytes: &[u8]) -> Id {
    let mut sha = Sha256::new();
    sha.update(b"forge-object\0v1\0");
    sha.update(kind.as_bytes());
    sha.update([0]);
    sha.update(bytes);
    hex::encode(sha.finalize())
}

impl Object {
    pub fn record(&self) -> Result<ObjectRecord> {
        let (kind, bytes) = self.encode()?;
        Ok(ObjectRecord { id: hash(kind, &bytes), kind: kind.into(), data: URL_SAFE_NO_PAD.encode(bytes) })
    }

    fn encode(&self) -> Result<(&'static str, Vec<u8>)> {
        let mut out = Vec::new();
        let kind = match self {
            Self::Blob(data) => {
                ensure!(data.len() <= MAX_BLOB, "blob exceeds size limit");
                out.extend(b"FGB1");
                out.extend((data.len() as u64).to_be_bytes());
                out.extend(data);
                "blob"
            }
            Self::Tree(tree) => {
                validate_tree(tree)?;
                out.extend(b"FGT1");
                out.extend((tree.len() as u32).to_be_bytes());
                for (path, id) in tree {
                    out.extend((path.len() as u32).to_be_bytes());
                    out.extend(path.as_bytes());
                    put_hash(&mut out, id)?;
                }
                "tree"
            }
            Self::Commit(c) => {
                ensure!(c.parents.len() <= 2 && (c.parents.len() != 2 || c.parents[0] != c.parents[1]), "invalid commit parents");
                ensure!(c.author_id.len() == 32, "invalid author ID");
                let author = hex::decode(&c.author_id)?;
                ensure!(hex::encode(&author) == c.author_id, "noncanonical author ID");
                ensure!(!c.username.is_empty() && c.username.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-".contains(&b)), "invalid username");
                ensure!(c.message.len() <= 65_536 && !c.message.contains('\0'), "invalid commit message");
                out.extend(b"FGC1");
                put_hash(&mut out, &c.tree)?;
                out.push(c.parents.len() as u8);
                for parent in &c.parents { put_hash(&mut out, parent)?; }
                out.extend(author);
                for value in [&c.username, &c.display_name] {
                    out.extend(u16::try_from(value.len())?.to_be_bytes());
                    out.extend(value.as_bytes());
                }
                out.extend(c.timestamp.to_be_bytes());
                out.extend((c.message.len() as u32).to_be_bytes());
                out.extend(c.message.as_bytes());
                "commit"
            }
        };
        Ok((kind, out))
    }
}

impl ObjectRecord {
    pub fn decode(&self) -> Result<Object> {
        ensure!(valid_id(&self.id) && self.data.len() <= 15 * 1024 * 1024, "invalid object record");
        let bytes = URL_SAFE_NO_PAD.decode(&self.data)?;
        ensure!(hash(&self.kind, &bytes) == self.id, "object hash mismatch");
        let mut r = Reader(&bytes);
        let object = match (self.kind.as_str(), r.take(4)?) {
            ("blob", b"FGB1") => {
                let len = usize::try_from(u64::from_be_bytes(r.fixed()?))?;
                ensure!(len <= MAX_BLOB, "blob too large");
                Object::Blob(r.take(len)?.to_vec())
            }
            ("tree", b"FGT1") => {
                let count = r.u32()?;
                ensure!(count <= 10_000, "too many entries");
                let mut tree = Tree::new();
                for _ in 0..count {
                    let len = r.u32()?;
                    let path = r.string(len)?;
                    ensure!(tree.last_key_value().is_none_or(|(prev, _)| prev < &path), "tree is not strictly sorted");
                    tree.insert(path, hex::encode(r.take(32)?));
                }
                validate_tree(&tree)?;
                Object::Tree(tree)
            }
            ("commit", b"FGC1") => {
                let tree = hex::encode(r.take(32)?);
                let count = r.take(1)?[0];
                ensure!(count <= 2, "too many parents");
                let mut parents = Vec::new();
                for _ in 0..count { parents.push(hex::encode(r.take(32)?)); }
                let author_id = hex::encode(r.take(16)?);
                let username = r.short_string()?;
                let display_name = r.short_string()?;
                let timestamp = i64::from_be_bytes(r.fixed()?);
                let len = r.u32()?;
                let message = r.string(len)?;
                Object::Commit(Commit { tree, parents, author_id, username, display_name, timestamp, message })
            }
            _ => bail!("unknown object type or format"),
        };
        ensure!(r.0.is_empty() && object.encode()?.1 == bytes, "noncanonical object encoding");
        Ok(object)
    }
}

struct Reader<'a>(&'a [u8]);
impl<'a> Reader<'a> {
    fn take(&mut self, len: usize) -> Result<&'a [u8]> {
        ensure!(len <= self.0.len(), "truncated object");
        let (data, rest) = self.0.split_at(len);
        self.0 = rest;
        Ok(data)
    }
    fn fixed<const N: usize>(&mut self) -> Result<[u8; N]> {
        self.take(N)?.try_into().context("invalid numeric field")
    }
    fn u32(&mut self) -> Result<usize> { Ok(u32::from_be_bytes(self.fixed()?) as usize) }
    fn string(&mut self, len: usize) -> Result<String> { Ok(std::str::from_utf8(self.take(len)?)?.into()) }
    fn short_string(&mut self) -> Result<String> {
        let len = u16::from_be_bytes(self.fixed()?) as usize;
        self.string(len)
    }
}

pub fn merge_trees(base: &Tree, target: &Tree, source: &Tree) -> Result<Tree, Vec<String>> {
    let paths: std::collections::BTreeSet<_> = base.keys().chain(target.keys()).chain(source.keys()).collect();
    let mut merged = Tree::new();
    let mut conflicts = std::collections::BTreeSet::new();
    for path in paths {
        let (base, target, source) = (base.get(path), target.get(path), source.get(path));
        let result = if target == source || source == base { target }
            else if target == base { source }
            else { conflicts.insert(path.clone()); continue };
        if let Some(id) = result { merged.insert(path.clone(), id.clone()); }
    }
    for path in merged.keys() {
        for (index, _) in path.match_indices('/') {
            let prefix = &path[..index];
            if merged.contains_key(prefix) {
                conflicts.insert(prefix.to_owned());
                conflicts.insert(path.clone());
            }
        }
    }
    if conflicts.is_empty() { Ok(merged) } else { Err(conflicts.into_iter().collect()) }
}
