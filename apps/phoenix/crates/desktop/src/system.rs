//! The parts that each system has its own way of doing.

use std::process::Command;

pub use sys::{let_others_forward, open_at_login, opens_at_login, register_links};

/// Lets a program outlive this one, with none of its output ending up here.
pub fn detach(command: &mut Command) {
    use std::process::Stdio;
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(command, 0);
}

#[cfg(target_os = "macos")]
mod sys {
    use std::path::PathBuf;

    fn agent() -> anyhow::Result<PathBuf> {
        let home = std::env::var_os("HOME").ok_or_else(|| anyhow::anyhow!("no home folder"))?;
        Ok(PathBuf::from(home).join("Library/LaunchAgents/org.easel.phoenix.plist"))
    }

    /// The bundle says which links it opens, and GPUI asks for them. See the app's launch.rs.
    pub fn register_links() -> anyhow::Result<()> {
        Ok(())
    }

    pub fn opens_at_login() -> bool {
        agent().is_ok_and(|path| path.exists())
    }

    pub fn open_at_login(on: bool) -> anyhow::Result<()> {
        let path = agent()?;
        if !on {
            return match std::fs::remove_file(path) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
                _ => Ok(()),
            };
        }
        let program = crate::update::program()?;
        let program = program.to_string_lossy();
        let program = program.replace('&', "&amp;").replace('<', "&lt;");
        std::fs::create_dir_all(path.parent().expect("it's in a folder"))?;
        std::fs::write(
            path,
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>org.easel.phoenix</string>
  <key>ProgramArguments</key><array><string>{program}</string></array>
  <key>RunAtLoad</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
</dict>
</plist>
"#
            ),
        )?;
        Ok(())
    }

    pub fn let_others_forward() {}
}

#[cfg(windows)]
mod sys {
    use windows_registry::CURRENT_USER;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

    fn program() -> anyhow::Result<String> {
        Ok(crate::update::program()?.to_string_lossy().into_owned())
    }

    pub fn register_links() -> anyhow::Result<()> {
        let program = program()?;
        let key = CURRENT_USER.create(r"Software\Classes\easel")?;
        key.set_string("", "URL:Easel")?;
        key.set_string("URL Protocol", "")?;
        key.create("DefaultIcon")?.set_string("", format!("{program},0"))?;
        key.create(r"shell\open\command")?.set_string("", format!("\"{program}\" \"%1\""))?;
        Ok(())
    }

    pub fn opens_at_login() -> bool {
        CURRENT_USER.open(RUN).is_ok_and(|key| key.get_string(crate::NAME).is_ok())
    }

    pub fn open_at_login(on: bool) -> anyhow::Result<()> {
        let key = CURRENT_USER.create(RUN)?;
        if on {
            key.set_string(crate::NAME, format!("\"{}\"", program()?))?;
        } else if opens_at_login() {
            key.remove_value(crate::NAME)?;
        }
        Ok(())
    }

    /// Windows only lets the program the person just used put a window in front, which is this
    /// one, so it says that the copy it's about to call may too.
    pub fn let_others_forward() {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn AllowSetForegroundWindow(process: u32) -> i32;
        }
        const ANY: u32 = u32::MAX;
        // SAFETY: it takes a number and only fails.
        unsafe { AllowSetForegroundWindow(ANY) };
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod sys {
    use crate::{APP_ID, NAME};
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    fn folder(var: &str, otherwise: &str) -> anyhow::Result<PathBuf> {
        if let Some(path) = std::env::var_os(var).filter(|path| !path.is_empty()) {
            return Ok(path.into());
        }
        let home = std::env::var_os("HOME").ok_or_else(|| anyhow::anyhow!("no home folder"))?;
        Ok(PathBuf::from(home).join(otherwise))
    }

    fn autostart() -> anyhow::Result<PathBuf> {
        Ok(folder("XDG_CONFIG_HOME", ".config")?.join(format!("autostart/{APP_ID}.desktop")))
    }

    /// How a program is written in a desktop entry, where a few characters mean something.
    pub(super) fn quoted(program: &str) -> String {
        let mut out = String::from("\"");
        for c in program.chars() {
            match c {
                // Once for the quotes and once for the file.
                '"' | '`' | '$' => out.extend(["\\\\", &c.to_string()]),
                '\\' => out.push_str("\\\\\\\\"),
                '%' => out.push_str("%%"),
                c => out.push(c),
            }
        }
        out + "\""
    }

    fn entry(args: &str) -> anyhow::Result<String> {
        let program = crate::update::program()?;
        let icon = program.with_extension("png");
        let icon = if icon.exists() { icon.to_string_lossy().into_owned() } else { APP_ID.into() };
        let program = quoted(&program.to_string_lossy());
        Ok(format!(
            "[Desktop Entry]\nType=Application\nName={NAME}\nExec={program}{args}\nIcon={icon}\n\
             Categories=Office;\nStartupWMClass={APP_ID}\nMimeType=x-scheme-handler/easel;\n"
        ))
    }

    /// A desktop entry of its own, which is also what puts Phoenix in the applications menu when
    /// it was unpacked rather than installed.
    pub fn register_links() -> anyhow::Result<()> {
        let apps = folder("XDG_DATA_HOME", ".local/share")?.join("applications");
        let file = format!("{APP_ID}.desktop");
        let (path, text) = (apps.join(&file), entry(" %u")?);
        if std::fs::read_to_string(&path).is_ok_and(|have| have == text) && is_default(&file) {
            return Ok(());
        }
        std::fs::create_dir_all(&apps)?;
        std::fs::write(path, text)?;
        let status = Command::new("xdg-mime")
            .args(["default", &file, "x-scheme-handler/easel"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;
        anyhow::ensure!(status.success(), "xdg-mime said {status}");
        Ok(())
    }

    fn is_default(file: &str) -> bool {
        Command::new("xdg-mime")
            .args(["query", "default", "x-scheme-handler/easel"])
            .stderr(Stdio::null())
            .output()
            .is_ok_and(|output| output.stdout.trim_ascii() == file.as_bytes())
    }

    pub fn opens_at_login() -> bool {
        autostart().is_ok_and(|path| path.exists())
    }

    pub fn open_at_login(on: bool) -> anyhow::Result<()> {
        let path = autostart()?;
        if on {
            std::fs::create_dir_all(path.parent().expect("it's in a folder"))?;
            std::fs::write(path, entry("")?)?;
        } else if path.exists() {
            std::fs::remove_file(path)?;
        }
        Ok(())
    }

    pub fn let_others_forward() {}
}

#[cfg(all(test, not(any(target_os = "macos", windows))))]
mod tests {
    #[test]
    fn quotes_programs_for_desktop_entries() {
        assert_eq!(super::sys::quoted("/opt/Easel Phoenix/app"), "\"/opt/Easel Phoenix/app\"");
        assert_eq!(super::sys::quoted("/a$b/50%"), "\"/a\\\\$b/50%%\"");
    }
}
