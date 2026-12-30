//! One copy of Phoenix at a time. The first holds a lock and listens on this computer's own
//! network; a later one passes on what it was started for and leaves.

use crate::Launch;
use rand::Rng;
use serde::{Deserialize, Serialize};
use std::fs::{File, TryLockError};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::path::Path;
use std::time::{Duration, Instant};

const LOCK: &str = "lock";
const ADDRESS: &str = "instance";
const PATIENCE: Duration = Duration::from_secs(3);
const LIMIT: u64 = 256 * 1024;

/// Where the first copy listens, and what shows that someone can read its files. Without that
/// any web page could talk to it.
#[derive(Serialize, Deserialize)]
struct Address {
    port: u16,
    key: String,
}

/// Being the only copy, for as long as this is kept.
pub struct Claim {
    _lock: Option<File>,
    listener: Option<(TcpListener, String)>,
}

/// `None` when another copy is running and has been told about `launch`.
pub fn claim(data: &Path, launch: &Launch) -> anyhow::Result<Option<Claim>> {
    std::fs::create_dir_all(data)?;
    let lock = File::options().create(true).truncate(false).write(true).open(data.join(LOCK))?;
    let until = Instant::now() + PATIENCE;
    loop {
        match lock.try_lock() {
            Ok(()) => break,
            Err(TryLockError::WouldBlock) => {}
            Err(TryLockError::Error(error)) => {
                // Some network drives can't. Two copies are better than none.
                tracing::warn!(%error, "can't tell if Phoenix is already running");
                return Ok(Some(Claim { _lock: None, listener: None }));
            }
        }
        // It may be starting, or on its way out, so this can take a few goes.
        match tell(data, launch) {
            Ok(()) => return Ok(None),
            Err(error) if Instant::now() > until => {
                return Err(error.context("Phoenix is already running, but isn't answering"));
            }
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
        }
    }
    let listener = listen(data)
        .inspect_err(|error| tracing::warn!(%error, "other copies won't be able to reach this one"))
        .ok();
    Ok(Some(Claim { _lock: Some(lock), listener }))
}

impl Claim {
    /// Calls back, on a thread of its own, with what later copies were started for.
    pub fn listen(&mut self, heard: impl Fn(Launch) + Send + 'static) {
        let Some((listener, key)) = self.listener.take() else {
            return;
        };
        let work = move || {
            for stream in listener.incoming().flatten() {
                match hear(stream, &key) {
                    Ok(launch) => heard(launch),
                    Err(error) => tracing::debug!(%error, "ignored a caller"),
                }
            }
        };
        if let Err(error) = std::thread::Builder::new().name("instance".into()).spawn(work) {
            tracing::warn!(%error, "not listening for other copies");
        }
    }
}

fn listen(data: &Path) -> anyhow::Result<(TcpListener, String)> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let key: String =
        rand::rng().random::<[u8; 32]>().iter().map(|byte| format!("{byte:02x}")).collect();
    let address = Address { port: listener.local_addr()?.port(), key: key.clone() };
    write_private(&data.join(ADDRESS), &serde_json::to_vec(&address)?)?;
    Ok((listener, key))
}

fn hear(mut stream: TcpStream, key: &str) -> anyhow::Result<Launch> {
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    let mut theirs = vec![0; key.len()];
    stream.read_exact(&mut theirs)?;
    anyhow::ensure!(theirs == key.as_bytes(), "wrong key");
    let mut text = Vec::new();
    (&mut stream).take(LIMIT).read_to_end(&mut text)?;
    let launch = serde_json::from_slice(&text)?;
    stream.write_all(b"!")?;
    Ok(launch)
}

fn tell(data: &Path, launch: &Launch) -> anyhow::Result<()> {
    let address: Address = serde_json::from_slice(&std::fs::read(data.join(ADDRESS))?)?;
    let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, address.port))?;
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    crate::system::let_others_forward();
    stream.write_all(address.key.as_bytes())?;
    stream.write_all(&serde_json::to_vec(launch)?)?;
    stream.shutdown(Shutdown::Write)?;
    stream.read_exact(&mut [0])?;
    Ok(())
}

fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let _ = std::fs::remove_file(path);
    let mut options = File::options();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)?.write_all(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn a_second_copy_passes_on_what_it_was_for() {
        let data = std::env::temp_dir().join(format!("phoenix-instance-{}", std::process::id()));
        let launch = |link: &str| Launch { link: Some(link.into()), handover: None };
        let mut first = claim(&data, &launch("easel://one")).unwrap().expect("the first copy");
        let (send, heard) = mpsc::channel();
        first.listen(move |launch| send.send(launch).unwrap());

        assert!(claim(&data, &launch("easel://two")).unwrap().is_none());
        assert_eq!(heard.recv_timeout(Duration::from_secs(1)), Ok(launch("easel://two")));

        // Something that hasn't read the file gets nowhere.
        let address: Address =
            serde_json::from_slice(&std::fs::read(data.join(ADDRESS)).unwrap()).unwrap();
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, address.port)).unwrap();
        stream.write_all(&[b'0'; 64]).unwrap();
        stream.write_all(br#"{"link":"easel://three"}"#).unwrap();
        stream.shutdown(Shutdown::Write).unwrap();
        assert!(heard.recv_timeout(Duration::from_millis(200)).is_err());

        drop(first);
        assert!(claim(&data, &launch("easel://four")).unwrap().is_some());
        std::fs::remove_dir_all(&data).unwrap();
    }
}
