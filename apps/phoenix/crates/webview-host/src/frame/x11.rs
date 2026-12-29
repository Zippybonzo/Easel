use std::cell::Cell;
use std::ptr;

use gtk::gdk;
use gtk::glib::translate::ToGlibPtr;
use gtk::prelude::*;
use wry::WebView;
use wry::raw_window_handle::{
    HandleError, HasWindowHandle, RawWindowHandle, WindowHandle, XlibWindowHandle,
};
use x11_dl::xlib::{Display, Xlib};
use x11rb::connection::Connection;
use x11rb::protocol::shape::{ConnectionExt, SK, SO};
use x11rb::protocol::xproto::{ClipOrdering, Rectangle};
use x11rb::rust_connection::RustConnection;

use super::pixels;
use crate::Area;

pub struct Frame {
    xlib: Xlib,
    // GTK's own connection, so that moves land in the order they were made.
    display: *mut Display,
    window: u64,
    /// The window wry made in ours.
    child: Cell<u64>,
    shapes: Option<RustConnection>,
    holed: Cell<bool>,
}

impl Frame {
    pub fn new(parent: u64) -> Result<Self, String> {
        let xlib = Xlib::open().map_err(|error| error.to_string())?;
        let display = gdk::Display::default().ok_or("no display")?;
        let display = display.downcast::<gdkx11::X11Display>().map_err(|_| "not an X11 display")?;
        // SAFETY: the display outlives the program's windows, and `parent` is Phoenix's.
        let (display, window) = unsafe {
            let display: *mut Display =
                gdkx11::ffi::gdk_x11_display_get_xdisplay(display.to_glib_none().0).cast();
            (display, (xlib.XCreateSimpleWindow)(display, parent, 0, 0, 1, 1, 0, 0, 0))
        };
        Ok(Self {
            xlib,
            display,
            window,
            child: Cell::new(0),
            shapes: None,
            holed: Cell::new(false),
        })
    }

    pub fn adopt(&self, _: &WebView) {
        let (mut root, mut parent, mut count) = (0, 0, 0);
        let mut children = ptr::null_mut();
        // SAFETY: out pointers to locals, and the list is freed as it should be.
        unsafe {
            (self.xlib.XQueryTree)(
                self.display,
                self.window,
                &mut root,
                &mut parent,
                &mut children,
                &mut count,
            );
            if !children.is_null() {
                if count > 0 {
                    self.child.set(*children);
                }
                (self.xlib.XFree)(children.cast());
            }
        }
    }

    /// Moves the webview in the frame without laying it out again.
    pub fn slide(&self, at: &Area, scale: f32) -> bool {
        let child = self.child.get();
        if child == 0 {
            return false;
        }
        let (x, y, ..) = pixels(at, scale);
        // SAFETY: our own window.
        unsafe { (self.xlib.XMoveWindow)(self.display, child, x, y) };
        true
    }

    pub fn put(&mut self, clip: &Area, holes: &[Area], scale: f32) {
        let (x, y, width, height) = pixels(clip, scale);
        let (width, height) = (width.max(1), height.max(1));
        // SAFETY: our own window.
        unsafe {
            let (wide, tall) = (width as u32, height as u32);
            (self.xlib.XMoveResizeWindow)(self.display, self.window, x, y, wide, tall);
            (self.xlib.XFlush)(self.display);
        }
        if holes.is_empty() && !self.holed.get() {
            return;
        }
        self.holed.set(!holes.is_empty());
        if self.shapes.is_none() {
            self.shapes = x11rb::connect(None).ok().map(|(connection, _)| connection);
        }
        let Some(shapes) = &self.shapes else { return };
        let rectangle = |(x, y, width, height): (i32, i32, i32, i32)| Rectangle {
            x: x as i16,
            y: y as i16,
            width: width.max(0) as u16,
            height: height.max(0) as u16,
        };
        let whole = [rectangle((0, 0, width, height))];
        let holes: Vec<_> = holes
            .iter()
            .map(|hole| {
                rectangle(pixels(&Area { x: hole.x - clip.x, y: hole.y - clip.y, ..*hole }, scale))
            })
            .collect();
        let window = self.window as u32;
        for kind in [SK::BOUNDING, SK::INPUT] {
            for (operation, areas) in [(SO::SET, &whole[..]), (SO::SUBTRACT, &holes[..])] {
                let order = ClipOrdering::UNSORTED;
                let _ = shapes.shape_rectangles(operation, kind, order, window, 0, 0, areas);
            }
        }
        let _ = shapes.flush();
    }

    pub fn show(&self, shown: bool) {
        // SAFETY: our own window.
        unsafe {
            if shown {
                (self.xlib.XMapRaised)(self.display, self.window);
            } else {
                (self.xlib.XUnmapWindow)(self.display, self.window);
            }
            (self.xlib.XFlush)(self.display);
        }
    }
}

impl HasWindowHandle for Frame {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let raw = RawWindowHandle::Xlib(XlibWindowHandle::new(self.window));
        // SAFETY: the window is there as long as `self` is.
        Ok(unsafe { WindowHandle::borrow_raw(raw) })
    }
}

impl Drop for Frame {
    fn drop(&mut self) {
        // SAFETY: our own window, and what was in it has gone.
        unsafe {
            (self.xlib.XDestroyWindow)(self.display, self.window);
            (self.xlib.XFlush)(self.display);
        }
    }
}
