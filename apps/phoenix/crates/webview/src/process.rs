//! Linux's webviews live in a program of their own, `phoenix-webview`, beside Phoenix's. WebKitGTK
//! needs GTK and its event loop, and dozens of libraries that not every computer has: this way
//! Phoenix starts without any of them, and one that crashes takes nothing with it. Its windows are
//! put inside Phoenix's, which X11 lets another program do.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command as Run, Stdio};

use futures::channel::mpsc::{UnboundedReceiver, unbounded};
use phoenix_webview_host::{Command, Event};

pub struct Program {
    child: Child,
    input: ChildStdin,
}

/// Where it is: beside this one, or where `PHOENIX_WEBVIEW` says.
pub fn program() -> Option<PathBuf> {
    let set = std::env::var_os("PHOENIX_WEBVIEW").map(PathBuf::from);
    let beside = || phoenix_desktop::update::program().ok().map(|own| own.with_file_name("phoenix-webview"));
    set.or_else(beside).filter(|path| path.is_file())
}

fn storage() -> Option<PathBuf> {
    let home = || std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"));
    let data = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).or_else(home)?;
    Some(data.join("easel-phoenix").join("web"))
}

impl Program {
    pub fn start() -> Option<(Self, UnboundedReceiver<Event>)> {
        let mut child = Run::new(program()?)
            .args(storage())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .inspect_err(|error| tracing::warn!("no webviews: {error}"))
            .ok()?;
        let input = child.stdin.take()?;
        let output = child.stdout.take()?;
        let (send, events) = unbounded();
        std::thread::Builder::new()
            .name("webview events".into())
            .spawn(move || {
                for line in BufReader::new(output).lines().map_while(Result::ok) {
                    // GTK's modules sometimes print things of their own.
                    if let Ok(event) = serde_json::from_str(&line)
                        && send.unbounded_send(event).is_err()
                    {
                        break;
                    }
                }
            })
            .ok()?;
        Some((Self { child, input }, events))
    }

    pub fn say(&mut self, command: &Command) -> bool {
        let Ok(mut line) = serde_json::to_string(command) else { return true };
        line.push('\n');
        self.input.write_all(line.as_bytes()).is_ok()
    }
}

impl Drop for Program {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
