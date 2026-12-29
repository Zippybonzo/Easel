use std::num::NonZeroIsize;
use std::sync::Once;

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CombineRgn, CreateRectRgn, DeleteObject, HGDIOBJ, RGN_DIFF, SetWindowRgn,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, HWND_TOP, RegisterClassW, SW_HIDE, SW_SHOWNA,
    SWP_NOACTIVATE, SetWindowPos, ShowWindow, WINDOW_EX_STYLE, WNDCLASSW, WS_CHILD,
    WS_CLIPCHILDREN, WS_CLIPSIBLINGS,
};
use windows::core::w;
use wry::WebView;
use wry::raw_window_handle::{
    HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle,
};

use super::pixels;
use crate::Area;

pub struct Frame {
    window: HWND,
    holed: bool,
}

unsafe extern "system" fn procedure(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: passed straight on.
    unsafe { DefWindowProcW(window, message, wparam, lparam) }
}

impl Frame {
    pub fn new(parent: u64) -> Result<Self, String> {
        static CLASS: Once = Once::new();
        // SAFETY: `parent` is Phoenix's window, on this thread.
        let window = unsafe {
            let module = GetModuleHandleW(None).map_err(|error| error.to_string())?;
            CLASS.call_once(|| {
                let class = WNDCLASSW {
                    lpfnWndProc: Some(procedure),
                    hInstance: module.into(),
                    lpszClassName: w!("PhoenixWebviewFrame"),
                    ..Default::default()
                };
                RegisterClassW(&class);
            });
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("PhoenixWebviewFrame"),
                w!(""),
                WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                0,
                0,
                1,
                1,
                Some(HWND(parent as *mut _)),
                None,
                Some(module.into()),
                None,
            )
            .map_err(|error| error.to_string())?
        };
        Ok(Self { window, holed: false })
    }

    pub fn adopt(&self, _: &WebView) {}

    pub fn slide(&self, _: &Area, _: f32) -> bool {
        false
    }

    pub fn put(&mut self, clip: &Area, holes: &[Area], scale: f32) {
        let (x, y, width, height) = pixels(clip, scale);
        // SAFETY: our own window. It owns the region once it's been given it.
        unsafe {
            let _ = SetWindowPos(self.window, Some(HWND_TOP), x, y, width, height, SWP_NOACTIVATE);
            if holes.is_empty() {
                if self.holed {
                    SetWindowRgn(self.window, None, true);
                }
            } else {
                let whole = CreateRectRgn(0, 0, width, height);
                for hole in holes {
                    let hole = Area { x: hole.x - clip.x, y: hole.y - clip.y, ..*hole };
                    let (x, y, width, height) = pixels(&hole, scale);
                    let hole = CreateRectRgn(x, y, x + width, y + height);
                    CombineRgn(Some(whole), Some(whole), Some(hole), RGN_DIFF);
                    let _ = DeleteObject(HGDIOBJ(hole.0));
                }
                SetWindowRgn(self.window, Some(whole), true);
            }
        }
        self.holed = !holes.is_empty();
    }

    pub fn show(&self, shown: bool) {
        // SAFETY: our own window.
        unsafe {
            let _ = ShowWindow(self.window, if shown { SW_SHOWNA } else { SW_HIDE });
        }
    }
}

impl HasWindowHandle for Frame {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let window = NonZeroIsize::new(self.window.0 as isize).ok_or(HandleError::Unavailable)?;
        let raw = RawWindowHandle::Win32(Win32WindowHandle::new(window));
        // SAFETY: the window is there as long as `self` is.
        Ok(unsafe { WindowHandle::borrow_raw(raw) })
    }
}

impl Drop for Frame {
    fn drop(&mut self) {
        // SAFETY: our own window, and what was in it has gone.
        unsafe {
            let _ = DestroyWindow(self.window);
        }
    }
}
