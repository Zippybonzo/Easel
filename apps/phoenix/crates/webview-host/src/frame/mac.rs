use std::cell::RefCell;
use std::ptr::{self, NonNull};

use objc2::rc::Retained;
use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
use objc2_app_kit::NSView;
use objc2_core_graphics::CGMutablePath;
use objc2_foundation::{NSPoint, NSRect, NSSize};
use objc2_quartz_core::{CAShapeLayer, CATransaction};
use wry::WebView;
use wry::raw_window_handle::{
    AppKitWindowHandle, HandleError, HasWindowHandle, RawWindowHandle, WindowHandle,
};

use super::without;
use crate::Area;

define_class!(
    // SAFETY: NSView asks nothing of what extends it, and this has no Drop.
    #[unsafe(super(NSView))]
    #[thread_kind = MainThreadOnly]
    #[name = "PhoenixWebviewFrame"]
    #[ivars = RefCell<Vec<NSRect>>]
    struct Clip;

    impl Clip {
        #[unsafe(method(isFlipped))]
        fn is_flipped(&self) -> bool {
            true
        }

        /// A press in a hole is for what's drawn there.
        #[unsafe(method_id(hitTest:))]
        fn hit_test(&self, at: NSPoint) -> Option<Retained<NSView>> {
            // SAFETY: called by AppKit with a point in the parent's own coordinates.
            let parent = unsafe { self.superview() };
            let here = self.convertPoint_fromView(at, parent.as_deref());
            let holed = self.ivars().borrow().iter().any(|hole| {
                here.x >= hole.origin.x
                    && here.y >= hole.origin.y
                    && here.x < hole.origin.x + hole.size.width
                    && here.y < hole.origin.y + hole.size.height
            });
            if holed {
                None
            } else {
                // SAFETY: NSView's own.
                unsafe { msg_send![super(self), hitTest: at] }
            }
        }
    }
);

pub struct Frame {
    view: Retained<Clip>,
    parent: Retained<NSView>,
}

fn rect(x: f32, y: f32, width: f32, height: f32) -> NSRect {
    NSRect::new(NSPoint::new(x as f64, y as f64), NSSize::new(width as f64, height as f64))
}

impl Frame {
    pub fn new(parent: u64) -> Result<Self, String> {
        let main = MainThreadMarker::new().ok_or("not on the main thread")?;
        // SAFETY: `parent` is Phoenix's own view, which outlives what's in it.
        let parent = unsafe { Retained::retain(parent as *mut NSView) }.ok_or("no window")?;
        let view = Clip::alloc(main).set_ivars(RefCell::default());
        // SAFETY: NSView's own.
        let view: Retained<Clip> =
            unsafe { msg_send![super(view), initWithFrame: rect(0., 0., 1., 1.)] };
        view.setWantsLayer(true);
        view.setClipsToBounds(true);
        view.setHidden(true);
        parent.addSubview(&view);
        Ok(Self { view, parent })
    }

    pub fn adopt(&self, _: &WebView) {}

    pub fn slide(&self, _: &Area, _: f32) -> bool {
        false
    }

    pub fn put(&mut self, clip: &Area, cut: &[Area], _: f32) {
        let y = if self.parent.isFlipped() {
            clip.y
        } else {
            self.parent.bounds().size.height as f32 - clip.y - clip.height
        };
        // Or Core Animation slides it there, a frame behind everything else.
        CATransaction::begin();
        CATransaction::setDisableActions(true);
        self.view.setFrame(rect(clip.x, y, clip.width, clip.height));
        let holes: Vec<_> = cut
            .iter()
            .map(|hole| rect(hole.x - clip.x, hole.y - clip.y, hole.width, hole.height))
            .collect();
        if let Some(layer) = self.view.layer() {
            if holes.is_empty() {
                // SAFETY: taking the mask off.
                unsafe { layer.setMask(None) };
            } else {
                let path = CGMutablePath::new();
                // SAFETY: a path of our own, and no transform.
                unsafe {
                    for area in without(clip, cut) {
                        let area = rect(area.x - clip.x, area.y - clip.y, area.width, area.height);
                        CGMutablePath::add_rect(Some(&path), ptr::null(), area);
                    }
                }
                let mask = CAShapeLayer::new();
                mask.setPath(Some(&path));
                // SAFETY: a layer nothing else uses.
                unsafe { layer.setMask(Some(&mask)) };
            }
        }
        *self.view.ivars().borrow_mut() = holes;
        CATransaction::commit();
    }

    pub fn show(&self, shown: bool) {
        self.view.setHidden(!shown);
    }
}

impl HasWindowHandle for Frame {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let view = NonNull::from(&*self.view).cast();
        let raw = RawWindowHandle::AppKit(AppKitWindowHandle::new(view));
        // SAFETY: the view is there as long as `self` is.
        Ok(unsafe { WindowHandle::borrow_raw(raw) })
    }
}

impl Drop for Frame {
    fn drop(&mut self) {
        self.view.removeFromSuperview();
    }
}
