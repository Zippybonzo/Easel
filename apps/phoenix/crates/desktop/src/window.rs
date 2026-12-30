//! Easel's window as the system sees it: out of sight without closing, and the number on its icon.

use raw_window_handle::RawWindowHandle;
use std::sync::OnceLock;

/// The window's number. Phoenix has one window, which lasts as long as it runs.
static WINDOW: OnceLock<Handle> = OnceLock::new();

#[derive(Clone, Copy, Debug)]
enum Handle {
    #[cfg(windows)]
    Windows(isize),
    #[cfg(target_os = "linux")]
    X11(u32),
    /// One that this has nothing to do for.
    Other,
}

/// Says which window this is all about.
pub fn use_window(window: RawWindowHandle) {
    let handle = match window {
        #[cfg(windows)]
        RawWindowHandle::Win32(window) => Handle::Windows(window.hwnd.get()),
        #[cfg(target_os = "linux")]
        RawWindowHandle::Xcb(window) => Handle::X11(window.window.get()),
        _ => Handle::Other,
    };
    let _ = WINDOW.set(handle);
}

/// Takes the window off the screen and the taskbar. `false` when it can't be done here, as on
/// Wayland, where windows can only be minimized.
pub fn hide_window() -> bool {
    set_visible(false)
}

pub fn unhide_window() {
    set_visible(true);
}

#[cfg_attr(target_os = "macos", allow(unused_variables))]
fn set_visible(visible: bool) -> bool {
    match WINDOW.get() {
        #[cfg(windows)]
        Some(Handle::Windows(window)) => {
            sys::set_visible(*window, visible);
            true
        }
        #[cfg(target_os = "linux")]
        Some(Handle::X11(window)) => match sys::set_visible(*window, visible) {
            Ok(()) => true,
            Err(error) => {
                tracing::warn!(%error, visible, "couldn't change the window");
                false
            }
        },
        Some(Handle::Other) | None => false,
    }
}

/// Puts a number on the dock or taskbar icon; 0 takes it off. Call it on the main thread.
pub fn show_unread(count: u32) {
    if let Err(error) = sys::show_unread(count) {
        tracing::debug!(%error, "no number on the icon");
    }
}

#[cfg(target_os = "macos")]
mod sys {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSApplication;
    use objc2_foundation::NSString;

    pub fn show_unread(count: u32) -> anyhow::Result<()> {
        let main = MainThreadMarker::new().ok_or_else(|| anyhow::anyhow!("not the main thread"))?;
        let label = (count > 0).then(|| NSString::from_str(&count.to_string()));
        NSApplication::sharedApplication(main).dockTile().setBadgeLabel(label.as_deref());
        Ok(())
    }
}

#[cfg(windows)]
mod sys {
    use super::{Handle, WINDOW};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance};
    use windows::Win32::UI::Shell::{ITaskbarList3, TaskbarList};
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateIcon, DestroyIcon, HICON, SW_HIDE, SW_SHOW, ShowWindow,
    };
    use windows::core::HSTRING;

    const SIDE: usize = super::dot::SIDE;

    pub fn set_visible(window: isize, visible: bool) {
        let command = if visible { SW_SHOW } else { SW_HIDE };
        // SAFETY: the handle is this program's own window, and a stale one only makes it fail.
        let _ = unsafe { ShowWindow(HWND(window as _), command) };
    }

    pub fn show_unread(count: u32) -> anyhow::Result<()> {
        let Some(Handle::Windows(window)) = WINDOW.get() else {
            return Ok(());
        };
        // SAFETY: GPUI has set COM up on the main thread. The icon is the size it's said to be,
        // and the taskbar keeps a copy, so it can go straight away.
        unsafe {
            let taskbar: ITaskbarList3 =
                CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER)?;
            taskbar.HrInit()?;
            let window = HWND(*window as _);
            if count == 0 {
                taskbar.SetOverlayIcon(window, HICON::default(), None)?;
                return Ok(());
            }
            let mut pixels = super::dot::draw(count);
            // Windows wants blue first.
            pixels.chunks_exact_mut(4).for_each(|pixel| pixel.swap(0, 2));
            let mask = [0u8; SIDE * SIDE / 8];
            let side = SIDE as i32;
            let icon = CreateIcon(None, side, side, 1, 32, mask.as_ptr(), pixels.as_ptr())?;
            let set =
                taskbar.SetOverlayIcon(window, icon, &HSTRING::from(format!("{count} unread")));
            let _ = DestroyIcon(icon);
            set?;
        }
        Ok(())
    }
}

#[cfg(target_os = "linux")]
mod sys {
    use std::collections::HashMap;
    use std::sync::Mutex;
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::{ConnectionExt, EventMask, UNMAP_NOTIFY_EVENT, UnmapNotifyEvent};
    use zbus::blocking::Connection as Bus;
    use zbus::zvariant::Value;

    static BUS: Mutex<Option<Bus>> = Mutex::new(None);

    pub fn set_visible(window: u32, visible: bool) -> anyhow::Result<()> {
        let (x, screen) = x11rb::connect(None)?;
        if visible {
            x.map_window(window)?.check()?;
        } else {
            x.unmap_window(window)?.check()?;
            // A window manager only lets go of a window once it's told this as well.
            let root = x.setup().roots[screen].root;
            let gone = UnmapNotifyEvent {
                response_type: UNMAP_NOTIFY_EVENT,
                sequence: 0,
                event: root,
                window,
                from_configure: false,
            };
            let to = EventMask::SUBSTRUCTURE_REDIRECT | EventMask::SUBSTRUCTURE_NOTIFY;
            x.send_event(false, root, to, gone)?.check()?;
        }
        x.flush()?;
        Ok(())
    }

    /// KDE's taskbar, Ubuntu's dock and Dash to Dock listen for this. Plain GNOME has nowhere to
    /// put a number.
    pub fn show_unread(count: u32) -> anyhow::Result<()> {
        // The bus can be slow to answer, and nothing waits on this.
        std::thread::Builder::new().name("unread".into()).spawn(move || {
            if let Err(error) = signal(count) {
                tracing::debug!(%error, "no number on the icon");
            }
        })?;
        Ok(())
    }

    fn signal(count: u32) -> anyhow::Result<()> {
        // Kept, since docks forget the number when the program that sent it leaves the bus.
        let mut bus = BUS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let bus = match &mut *bus {
            Some(bus) => bus,
            none => none.insert(Bus::session()?),
        };
        let what = HashMap::from([
            ("count", Value::from(i64::from(count))),
            ("count-visible", Value::from(count > 0)),
        ]);
        bus.emit_signal(
            None::<&str>,
            "/me/zippee/easel/phoenix",
            "com.canonical.Unity.LauncherEntry",
            "Update",
            &(format!("application://{}.desktop", crate::APP_ID), what),
        )?;
        Ok(())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
mod sys {
    pub fn show_unread(_: u32) -> anyhow::Result<()> {
        Ok(())
    }
}

/// The red dot with a number in it, for the corner of a taskbar button. Windows has no such
/// thing of its own, so programs draw it.
#[cfg_attr(not(windows), allow(dead_code))]
mod dot {
    pub const SIDE: usize = 32;
    const RED: [u8; 3] = [0xe0, 0x3e, 0x3e];
    /// Three dots by five for each of 0 to 9, then a plus, a row to an octal digit.
    const DIGITS: [[u8; 5]; 11] = [
        [7, 5, 5, 5, 7],
        [2, 6, 2, 2, 7],
        [7, 1, 7, 4, 7],
        [7, 1, 7, 1, 7],
        [5, 5, 7, 1, 1],
        [7, 4, 7, 1, 7],
        [7, 4, 7, 5, 7],
        [7, 1, 2, 2, 2],
        [7, 5, 7, 5, 7],
        [7, 5, 7, 1, 7],
        [0, 2, 7, 2, 0],
    ];

    /// Red, green, blue and alpha for every pixel, from the top left.
    pub fn draw(count: u32) -> Vec<u8> {
        let glyphs: Vec<usize> = match count {
            // It's drawn 16 pixels wide on most screens. Two digits is all that can be read.
            100.. => vec![9, 9, 10],
            _ => count.to_string().bytes().map(|digit| usize::from(digit - b'0')).collect(),
        };
        let dot = if glyphs.len() > 1 { if glyphs.len() > 2 { 2 } else { 3 } } else { 4 };
        let (width, height) = ((glyphs.len() * 4 - 1) * dot, 5 * dot);
        let (left, top) = ((SIDE - width) / 2, (SIDE - height) / 2);
        let middle = (SIDE as f32 - 1.0) / 2.0;
        let mut pixels = Vec::with_capacity(SIDE * SIDE * 4);
        for y in 0..SIDE {
            for x in 0..SIDE {
                let ink = x.checked_sub(left).zip(y.checked_sub(top)).is_some_and(|(x, y)| {
                    let (column, row) = (x / dot, y / dot);
                    let glyph = glyphs.get(column / 4).filter(|_| row < 5 && column % 4 < 3);
                    glyph.is_some_and(|glyph| DIGITS[*glyph][row] >> (2 - column % 4) & 1 == 1)
                });
                let far = (x as f32 - middle).hypot(y as f32 - middle);
                let cover = (SIDE as f32 / 2.0 - far).clamp(0.0, 1.0);
                let [r, g, b] = if ink { [0xff; 3] } else { RED };
                pixels.extend([r, g, b, (cover * 255.0) as u8]);
            }
        }
        pixels
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn numbers_fit_in_the_dot() {
            for count in [1, 8, 10, 42, 99, 100, 5000] {
                let pixels = draw(count);
                assert_eq!(pixels.len(), SIDE * SIDE * 4);
                let ink = |x: usize, y: usize| pixels[(y * SIDE + x) * 4 + 1] == 0xff;
                let written = (0..SIDE).flat_map(|y| (0..SIDE).map(move |x| (x, y)));
                let written: Vec<_> = written.filter(|(x, y)| ink(*x, *y)).collect();
                assert!(!written.is_empty());
                // None of it is on a corner that the circle leaves out.
                for (x, y) in written {
                    assert_eq!(pixels[(y * SIDE + x) * 4 + 3], 0xff, "{count} at {x}, {y}");
                }
            }
        }
    }
}
