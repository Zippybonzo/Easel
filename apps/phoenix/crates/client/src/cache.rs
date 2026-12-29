use serde::Serialize;
use serde::de::DeserializeOwned;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

/// How much of one workspace to keep. The least recently opened go first.
const MAX_BYTES: u64 = 256 * 1024 * 1024;

/// What was on screen last time, so the next launch can draw it before the server answers. Always
/// a copy: anything here can be missing or stale. One directory per person and workspace, so
/// signing out can delete theirs and nobody sees anyone else's.
#[derive(Clone)]
pub struct Cache {
    dir: Arc<PathBuf>,
}

impl Cache {
    pub fn new(root: &Path, user: &str, workspace: &str) -> Self {
        Self { dir: Arc::new(root.join("cache").join(safe(user)).join(safe(workspace))) }
    }

    pub fn read(&self, name: &str) -> Option<Vec<u8>> {
        fs::read(self.path(name)).ok()
    }

    pub fn read_json<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        serde_json::from_slice(&self.read(name)?).ok()
    }

    pub fn write(&self, name: &str, bytes: &[u8]) {
        if let Err(error) = write_atomic(&self.path(name), bytes) {
            tracing::warn!(name, %error, "couldn't cache");
        }
    }

    pub fn write_json(&self, name: &str, value: &impl Serialize) {
        if let Ok(bytes) = serde_json::to_vec(value) {
            self.write(name, &bytes);
        }
    }

    pub fn remove(&self, name: &str) {
        let _ = fs::remove_file(self.path(name));
    }

    /// Keeps the directory to a sensible size. Run it off the main thread.
    pub fn trim(&self) {
        let Ok(entries) = fs::read_dir(self.dir.as_ref()) else {
            return;
        };
        let mut files: Vec<_> = entries
            .flatten()
            .filter_map(|entry| {
                let meta = entry.metadata().ok()?;
                Some((meta.modified().ok()?, meta.len(), entry.path()))
            })
            .collect();
        let mut total: u64 = files.iter().map(|f| f.1).sum();
        files.sort_by_key(|f| f.0);
        for (_, len, path) in files {
            if total <= MAX_BYTES {
                break;
            }
            if fs::remove_file(path).is_ok() {
                total -= len;
            }
        }
    }

    /// Deletes everything kept for `user`.
    pub fn forget(root: &Path, user: &str) {
        let _ = fs::remove_dir_all(root.join("cache").join(safe(user)));
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(safe(name))
    }
}

/// Ids are ULIDs, but nothing from a server gets to pick a path.
fn safe(name: &str) -> String {
    let clean: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .take(80)
        .collect();
    if clean.is_empty() { "_".into() } else { clean }
}

/// Never leaves half a file, whatever happens in the middle.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let temp = dir.join(format!(
        ".{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let written = fs::File::create(&temp)
        .and_then(|mut file| file.write_all(bytes))
        .and_then(|()| fs::rename(&temp, path));
    if written.is_err() {
        let _ = fs::remove_file(&temp);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_stay_inside_the_cache() {
        let root = std::env::temp_dir().join(format!("phoenix-cache-{}", std::process::id()));
        let cache = Cache::new(&root, "../../etc", "w/s");
        cache.write("../../passwd", b"x");
        assert_eq!(cache.read("../../passwd").as_deref(), Some(&b"x"[..]));
        assert!(cache.path("../../passwd").starts_with(&root));
        assert!(!cache.path("a/../b").components().any(|c| c.as_os_str() == ".."));
        Cache::forget(&root, "../../etc");
        assert!(cache.read("../../passwd").is_none());
        let _ = fs::remove_dir_all(root);
    }
}
