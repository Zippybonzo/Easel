//! Phoenix replacing itself. The release server lists the builds at `/desktop/phoenix.json` (the
//! shape `apps/desktop/src/main/phoenix-release.ts` reads); a newer one is downloaded, checked,
//! unpacked beside the installed copy and moved over it. The running program carries on with
//! what it has loaded, and the next start is the new version.
//!
//! Only files are moved and tools run here: fetching is the caller's.

use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use url::Url;

/// Releases come from Easel's own server, whichever one someone signs in to.
const RELEASE_SERVER: &str = "https://easel.zippee.me";

/// What a release is built as (CI sets it), so that each build is newer than the last.
pub const VERSION: &str = match option_env!("EASEL_PHOENIX_VERSION") {
    Some(version) => version,
    None => env!("CARGO_PKG_VERSION"),
};

/// Well above any build, so that a broken answer can't fill the disk.
const LARGEST: u64 = 500 * 1024 * 1024;
const WORK: &str = ".easel-phoenix-update";
const OLD: &str = "old";

/// Where this program was started from. Asked once and kept: after an update the system's answer
/// names a file that has been moved away.
pub fn program() -> std::io::Result<PathBuf> {
    static PROGRAM: OnceLock<Option<PathBuf>> = OnceLock::new();
    PROGRAM
        .get_or_init(|| std::env::current_exe().ok())
        .clone()
        .ok_or_else(|| std::io::Error::other("can't tell where Phoenix is"))
}

pub fn release_server() -> Url {
    std::env::var("EASEL_UPDATE_SERVER")
        .ok()
        .and_then(|server| Url::parse(&server).ok())
        .filter(|url| {
            url.scheme() == "https"
                || url.scheme() == "http"
                    && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
        })
        .unwrap_or_else(|| Url::parse(RELEASE_SERVER).expect("it's an address"))
}

/// Whether to look for updates unasked. Not for a build someone is working on, unless they've
/// said where its updates are.
pub fn automatic() -> bool {
    std::env::var("EASEL_DISABLE_UPDATES").as_deref() != Ok("1")
        && (!cfg!(debug_assertions) || std::env::var_os("EASEL_UPDATE_SERVER").is_some())
}

pub fn feed_url(server: &Url) -> String {
    server.join("/desktop/phoenix.json").map(String::from).unwrap_or_default()
}

#[derive(Clone, Debug, PartialEq)]
pub struct Release {
    pub version: String,
    pub url: Url,
    pub sha256: String,
    pub size: u64,
}

/// The build for this computer in the server's answer, when it's newer than `current`.
pub fn newer(feed: &Value, server: &Url, current: &str) -> Option<Release> {
    let target = if cfg!(target_os = "macos") {
        "mac"
    } else if cfg!(windows) {
        "win-x64"
    } else {
        "linux-x64"
    };
    let version = feed["version"].as_str()?;
    if numbers(version)? <= numbers(current)? {
        return None;
    }
    let file = &feed["files"][target];
    let url = server.join(file["url"].as_str()?).ok()?;
    let sha256 = file["sha256"].as_str()?;
    let size = file["size"].as_u64()?;
    let digest = sha256.len() == 64 && sha256.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    // Only ever from the release server itself.
    (url.origin() == server.origin() && digest && size > 0 && size <= LARGEST)
        .then(|| Release { version: version.into(), url, sha256: sha256.into(), size })
}

fn numbers(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.split(['-', '+']).next()?.split('.').map(|part| part.parse().ok());
    Some([parts.next()??, parts.next()??, parts.next()??])
}

/// How a build is laid out, which `apps/phoenix/scripts/package.sh` decides.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    /// An app bundle, replaced as a whole.
    Mac,
    /// The one program.
    Windows,
    /// A folder holding the program and its webview helper. Its files are replaced one by one,
    /// so that anything else in there is left alone.
    Linux,
}

impl Kind {
    pub fn here() -> Self {
        if cfg!(target_os = "macos") {
            Self::Mac
        } else if cfg!(windows) {
            Self::Windows
        } else {
            Self::Linux
        }
    }
}

/// An installed copy that can be replaced.
#[derive(Clone, Debug, PartialEq)]
pub struct Install {
    kind: Kind,
    /// The bundle on a Mac, otherwise the folder the program is in.
    root: PathBuf,
    program: PathBuf,
}

impl Install {
    /// `None` when this isn't a copy that can be updated in place: one built from source, one run
    /// from a disk image or a Mac's quarantine, or one somewhere we may not write.
    pub fn find() -> Option<Self> {
        let install = Self::at(Kind::here(), &program().ok()?)?;
        install.writable().then_some(install)
    }

    pub fn at(kind: Kind, program: &Path) -> Option<Self> {
        let folder = program.parent()?;
        let root = match kind {
            Kind::Mac => {
                let text = program.to_string_lossy();
                if text.contains("/AppTranslocation/") || text.starts_with("/Volumes/") {
                    return None;
                }
                let bundle = folder.parent()?.parent()?;
                (bundle.extension()? == "app").then_some(bundle)?
            }
            Kind::Windows => (program.file_name()? == "Easel Phoenix.exe").then_some(folder)?,
            Kind::Linux => folder.join("phoenix-webview").is_file().then_some(folder)?,
        };
        Some(Self { kind, root: root.into(), program: program.into() })
    }

    /// The program to start once it has been updated.
    pub fn program(&self) -> &Path {
        &self.program
    }

    /// Where the work folder goes: beside what's being replaced, so that putting it there is a
    /// rename and not a copy.
    fn beside(&self) -> &Path {
        match self.kind {
            Kind::Mac => self.root.parent().unwrap_or(&self.root),
            Kind::Windows | Kind::Linux => &self.root,
        }
    }

    fn writable(&self) -> bool {
        let probe = self.beside().join(format!("{WORK}-probe-{}", std::process::id()));
        let made = std::fs::create_dir(&probe).is_ok();
        let _ = std::fs::remove_dir(&probe);
        made
    }

    /// An empty folder to download into. [`Install::apply`] takes it away.
    pub fn work(&self) -> std::io::Result<PathBuf> {
        let work = self.beside().join(format!("{WORK}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&work);
        std::fs::create_dir(&work)?;
        Ok(work)
    }

    /// Unpacks `archive`, which is in `work`, and puts what's in it in place of this copy. On
    /// failure this copy is as it was.
    pub fn apply(&self, work: &Path, archive: &Path) -> anyhow::Result<()> {
        let result = self.unpack(work, archive).and_then(|unpacked| self.put(&unpacked));
        let _ = std::fs::remove_dir_all(work);
        result
    }

    fn unpack(&self, work: &Path, archive: &Path) -> anyhow::Result<PathBuf> {
        let unpacked = work.join("unpacked");
        std::fs::create_dir(&unpacked)?;
        // All three systems come with something that can do this.
        let mut command = match self.kind {
            Kind::Mac => {
                let mut ditto = Command::new("/usr/bin/ditto");
                ditto.args(["-x", "-k"]).arg(archive).arg(&unpacked);
                ditto
            }
            Kind::Windows | Kind::Linux => {
                let mut tar = Command::new(tar());
                tar.arg("-xf").arg(archive).arg("-C").arg(&unpacked);
                tar
            }
        };
        #[cfg(windows)]
        {
            // Without a console window flashing up.
            std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
        }
        let status = command.status()?;
        anyhow::ensure!(status.success(), "couldn't unpack the update: {status}");
        Ok(unpacked)
    }

    fn put(&self, unpacked: &Path) -> anyhow::Result<()> {
        // Windows gets a bare program; the others get one folder (a Mac app is a folder too).
        let source = match self.kind {
            Kind::Windows => unpacked.to_path_buf(),
            Kind::Mac | Kind::Linux => {
                let first = std::fs::read_dir(unpacked)?.next();
                first.ok_or_else(|| anyhow::anyhow!("the update is empty"))??.path()
            }
        };
        let inside = self.program.strip_prefix(&self.root)?;
        match self.kind {
            Kind::Mac => {
                anyhow::ensure!(source.join(inside).is_file(), "Phoenix isn't in the update");
                swap(&source, &self.root)
            }
            Kind::Windows => swap(&source.join(inside), &self.program),
            Kind::Linux => {
                anyhow::ensure!(source.join("easel-phoenix").is_file(), "Phoenix isn't in the update");
                for entry in std::fs::read_dir(&source)? {
                    let entry = entry?;
                    let name = entry.file_name();
                    // The program may have been renamed by whoever installed it.
                    let to = if name == "easel-phoenix" {
                        self.program.clone()
                    } else {
                        self.root.join(&name)
                    };
                    // A rename over a running program is allowed here, and is all or nothing.
                    std::fs::rename(entry.path(), to)?;
                }
                Ok(())
            }
        }
    }

    /// Clears away what an earlier update left: on Windows the old program can't go until it has
    /// stopped running.
    pub fn tidy(&self) {
        let old = old_of(match self.kind {
            Kind::Mac => &self.root,
            Kind::Windows | Kind::Linux => &self.program,
        });
        let _ = std::fs::remove_dir_all(&old).or_else(|_| std::fs::remove_file(&old));
        for entry in std::fs::read_dir(self.beside()).into_iter().flatten().flatten() {
            if entry.file_name().to_string_lossy().starts_with(WORK) {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
}

/// Windows' own, which reads zips; another tar found first might not.
fn tar() -> PathBuf {
    if cfg!(windows) {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        PathBuf::from(root).join("System32").join("tar.exe")
    } else {
        "tar".into()
    }
}

fn old_of(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".");
    name.push(OLD);
    path.with_file_name(name)
}

/// Moves `from` to `to`, keeping what was there to one side, and back if that fails. A running
/// program can be renamed on every system, though not overwritten on all of them.
fn swap(from: &Path, to: &Path) -> anyhow::Result<()> {
    anyhow::ensure!(from.exists(), "Phoenix isn't in the update");
    let old = old_of(to);
    let _ = std::fs::remove_dir_all(&old).or_else(|_| std::fs::remove_file(&old));
    std::fs::rename(to, &old)?;
    if let Err(error) = std::fs::rename(from, to) {
        std::fs::rename(&old, to)?;
        return Err(error.into());
    }
    let _ = std::fs::remove_dir_all(&old).or_else(|_| std::fs::remove_file(&old));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn offers_only_newer_builds_from_the_release_server() {
        let server = Url::parse("https://easel.example").unwrap();
        let digest = "a".repeat(64);
        let feed = |version: &str, url: &str, sha256: &str| {
            let file = json!({ "url": url, "sha256": sha256, "size": 10 });
            let files = json!({ "mac": file, "win-x64": file, "linux-x64": file });
            json!({ "version": version, "files": files })
        };
        let found = newer(&feed("0.10.0", "/desktop/p.zip", &digest), &server, "0.9.1").unwrap();
        assert_eq!(found.url.as_str(), "https://easel.example/desktop/p.zip");
        assert_eq!(newer(&feed("0.9.1", "/p.zip", &digest), &server, "0.9.1"), None);
        let elsewhere = feed("1.0.0", "https://elsewhere.test/p", &digest);
        assert_eq!(newer(&elsewhere, &server, "0.9.1"), None);
        assert_eq!(newer(&feed("1.0.0", "/p.zip", "nonsense"), &server, "0.9.1"), None);
        assert_eq!(newer(&json!({}), &server, "0.9.1"), None);
    }

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("phoenix-update-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).unwrap()
    }

    #[test]
    fn replaces_a_linux_folder_and_leaves_the_rest() {
        let dir = folder("linux");
        let root = dir.join("app");
        write(&root.join("easel-phoenix"), "old");
        assert_eq!(Install::at(Kind::Linux, &root.join("easel-phoenix")), None, "built from source");
        write(&root.join("phoenix-webview"), "old");
        write(&root.join("notes.txt"), "mine");
        let install = Install::at(Kind::Linux, &root.join("easel-phoenix")).unwrap();
        assert!(install.writable());

        write(&dir.join("build/Easel-Phoenix-2/easel-phoenix"), "new");
        write(&dir.join("build/Easel-Phoenix-2/phoenix-webview"), "new");
        let work = install.work().unwrap();
        let archive = work.join("p.tar.gz");
        let made = Command::new("tar")
            .arg("-czf")
            .arg(&archive)
            .arg("-C")
            .arg(dir.join("build"))
            .arg("Easel-Phoenix-2")
            .status()
            .unwrap();
        assert!(made.success());
        install.apply(&work, &archive).unwrap();
        assert_eq!(read(&root.join("easel-phoenix")), "new");
        assert_eq!(read(&root.join("phoenix-webview")), "new");
        assert_eq!(read(&root.join("notes.txt")), "mine");
        assert!(!work.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn replaces_a_bundle_or_a_program_whole() {
        let dir = folder("whole");
        let program = dir.join("Easel Phoenix.app/Contents/MacOS/easel-phoenix");
        write(&program, "old");
        let mac = Install::at(Kind::Mac, &program).unwrap();
        write(&dir.join("new/Easel Phoenix.app/Contents/MacOS/easel-phoenix"), "new");
        mac.put(&dir.join("new")).unwrap();
        assert_eq!(read(&program), "new");

        let program = dir.join("win/Easel Phoenix.exe");
        write(&program, "old");
        let windows = Install::at(Kind::Windows, &program).unwrap();
        // A broken download changes nothing.
        std::fs::create_dir_all(dir.join("empty")).unwrap();
        assert!(windows.put(&dir.join("empty")).is_err());
        assert_eq!(read(&program), "old");
        write(&dir.join("unpacked/Easel Phoenix.exe"), "new");
        windows.put(&dir.join("unpacked")).unwrap();
        assert_eq!(read(&program), "new");
        windows.tidy();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn wont_replace_a_mac_app_it_shouldnt() {
        let at = |path: &str| Install::at(Kind::Mac, Path::new(path));
        assert_eq!(at("/Volumes/Easel/Easel Phoenix.app/Contents/MacOS/easel-phoenix"), None);
        assert_eq!(at("/private/var/AppTranslocation/x/d/E.app/Contents/MacOS/easel-phoenix"), None);
        assert_eq!(at("/Users/a/target/release/easel-phoenix"), None);
        assert!(at("/Applications/Easel Phoenix.app/Contents/MacOS/easel-phoenix").is_some());
    }
}
