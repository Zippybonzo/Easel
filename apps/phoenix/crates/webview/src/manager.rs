use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::time::{Duration, Instant};

use futures::StreamExt;
use futures::channel::mpsc::{UnboundedSender, unbounded};
use gpui_kit::{
    AnyWindowHandle, App, AsyncApp, Bounds, Global, Hsla, Keystroke, Modifiers, MouseButton,
    MouseDownEvent, MouseUpEvent, Pixels, PlatformInput, Rgba, ScrollDelta, ScrollEvent,
    SharedString, Subscription, TouchPhase, Window, point, px,
};
use phoenix_ui::{OverlayOpen, Toast, overlays_on_screen};
use phoenix_webview_host::{Area, Command, Content, Event, Place};

/// How long a box that's gone keeps its webview, in case it's scrolled back to.
const GRACE: Duration = Duration::from_secs(4);
/// How many sites are kept at once. One that's on screen always gets its webview.
const MOST: usize = 6;

#[derive(Clone, Default)]
pub struct Heard {
    pub height: Option<Rc<dyn Fn(Pixels, &mut Window, &mut App)>>,
    pub link: Option<Rc<dyn Fn(&str, &mut Window, &mut App)>>,
    pub failed: Option<Rc<dyn Fn(&mut Window, &mut App)>>,
}

/// Knows every box in every window, and tells the host about what changed.
#[derive(Clone)]
pub struct Manager(Rc<Inner>);

struct Inner {
    boxes: RefCell<HashMap<u64, Held>>,
    covers: RefCell<HashMap<u64, (AnyWindowHandle, Bounds<Pixels>)>>,
    next: Cell<u64>,
    /// A pass over the boxes is on its way.
    due: Cell<bool>,
    waiting: Cell<bool>,
    works: Cell<bool>,
    commands: UnboundedSender<Command>,
}

struct Held {
    key: SharedString,
    window: AnyWindowHandle,
    heard: Heard,
    content: Rc<Content>,
    background: [u8; 3],
    bounds: Bounds<Pixels>,
    seen: Bounds<Pixels>,
    scale: f32,
    leases: usize,
    left: Option<Instant>,
    /// The native window it's in, once the host has been asked for a webview.
    live: Option<u64>,
    sent: Option<(Rc<Content>, [u8; 3])>,
    place: Place,
    height: Option<f32>,
    failed: bool,
}

struct Current {
    manager: Manager,
    _toasts: Subscription,
    _overlays: Subscription,
}

impl Global for Current {}

/// A box's hold on its webview.
pub struct Lease {
    manager: Manager,
    id: u64,
}

impl Drop for Lease {
    fn drop(&mut self) {
        let mut boxes = self.manager.0.boxes.borrow_mut();
        let Some(held) = boxes.get_mut(&self.id) else { return };
        held.leases -= 1;
        if held.leases == 0 {
            held.left = Some(Instant::now());
            held.seen = Bounds::default();
            if held.live.is_some() {
                let hidden = Place { scale: held.scale, ..Default::default() };
                held.place = hidden.clone();
                self.manager.send(Command::Place { id: self.id, place: hidden });
            }
        }
    }
}

pub struct Over {
    manager: Manager,
    pub id: u64,
}

impl Drop for Over {
    fn drop(&mut self) {
        self.manager.0.covers.borrow_mut().remove(&self.id);
    }
}

fn start(cx: &mut App) -> Manager {
    let (send, receive) = unbounded();
    let manager = Manager(Rc::new(Inner {
        boxes: RefCell::default(),
        covers: RefCell::default(),
        next: Cell::new(1),
        due: Cell::new(false),
        waiting: Cell::new(false),
        works: Cell::new(host::there()),
        commands: send,
    }));
    host::start(receive, manager.clone(), cx);
    let toasts = manager.clone();
    let overlays = manager.clone();
    let _toasts = Toast::observe(cx, move |cx| toasts.look_again(cx));
    let _overlays = cx.observe_global::<OverlayOpen>(move |cx| overlays.look_again(cx));
    cx.set_global(Current { manager: manager.clone(), _toasts, _overlays });
    manager
}

/// Whether this computer has a webview to use. If not, draw something else instead of a box.
pub fn available(cx: &App) -> bool {
    match cx.try_global::<Current>() {
        Some(current) => current.manager.0.works.get(),
        None => host::there(),
    }
}

/// Has a webview ready for the first email, so opening it doesn't wait for one to start.
pub fn warm(window: &Window, cx: &mut App) {
    if available(cx)
        && let Some(window) = native(window)
    {
        Manager::global(cx).send(Command::Warm { window });
    }
}

// An X window id is 32 bits on Windows, where this is compiled but never reached.
#[allow(clippy::unnecessary_cast)]
fn native(window: &Window) -> Option<u64> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle as Raw};
    match HasWindowHandle::window_handle(window).ok()?.as_raw() {
        Raw::Xcb(handle) => Some(handle.window.get() as u64),
        Raw::Xlib(handle) => Some(handle.window as u64),
        Raw::AppKit(handle) => Some(handle.ns_view.as_ptr() as u64),
        Raw::Win32(handle) => Some(handle.hwnd.get() as u64),
        _ => None,
    }
}

fn area(bounds: &Bounds<Pixels>) -> Area {
    Area {
        x: bounds.origin.x.into(),
        y: bounds.origin.y.into(),
        width: bounds.size.width.into(),
        height: bounds.size.height.into(),
    }
}

fn bytes(color: Hsla) -> [u8; 3] {
    let Rgba { r, g, b, .. } = color.into();
    [r, g, b].map(|part| (part * 255.).round() as u8)
}

impl Manager {
    pub fn global(cx: &mut App) -> Self {
        match cx.try_global::<Current>() {
            Some(current) => current.manager.clone(),
            None => start(cx),
        }
    }

    fn send(&self, command: Command) {
        let _ = self.0.commands.unbounded_send(command);
    }

    fn id(&self) -> u64 {
        let id = self.0.next.get();
        self.0.next.set(id + 1);
        id
    }

    /// The box with this key, there already or new.
    pub fn claim(&self, key: &SharedString, heard: Heard, window: &Window, _: &App) -> u64 {
        let handle = window.window_handle();
        let mut boxes = self.0.boxes.borrow_mut();
        let have = boxes.iter_mut().find(|(_, held)| held.key == *key && held.window == handle);
        if let Some((id, held)) = have {
            held.heard = heard;
            return *id;
        }
        let id = self.id();
        boxes.insert(
            id,
            Held {
                key: key.clone(),
                window: handle,
                heard,
                content: Rc::new(Content::Html(String::new())),
                background: [255; 3],
                bounds: Bounds::default(),
                seen: Bounds::default(),
                scale: 1.,
                leases: 0,
                left: None,
                live: None,
                sent: None,
                place: Place::default(),
                height: None,
                failed: false,
            },
        );
        id
    }

    pub fn lease(&self, id: u64) -> Lease {
        if let Some(held) = self.0.boxes.borrow_mut().get_mut(&id) {
            held.leases += 1;
            held.left = None;
        }
        Lease { manager: self.clone(), id }
    }

    pub fn over(&self, _: &Window) -> Over {
        Over { manager: self.clone(), id: self.id() }
    }

    pub fn covered(&self, id: u64, bounds: Bounds<Pixels>, window: &Window, cx: &mut App) {
        let new = (window.window_handle(), bounds);
        if self.0.covers.borrow_mut().insert(id, new) != Some(new) {
            self.look(cx);
        }
    }

    pub fn painted(
        &self,
        id: u64,
        content: Rc<Content>,
        background: Hsla,
        bounds: Bounds<Pixels>,
        seen: Bounds<Pixels>,
        window: &Window,
        cx: &mut App,
    ) {
        if let Some(held) = self.0.boxes.borrow_mut().get_mut(&id) {
            held.bounds = bounds;
            held.seen = seen;
            held.scale = window.scale_factor();
            held.background = bytes(background);
            if !Rc::ptr_eq(&held.content, &content) && held.content != content {
                held.content = content;
                held.failed = false;
            }
        }
        self.look(cx);
    }

    fn windows(&self) -> Vec<AnyWindowHandle> {
        let mut windows = Vec::new();
        for held in self.0.boxes.borrow().values() {
            if !windows.contains(&held.window) {
                windows.push(held.window);
            }
        }
        windows
    }

    /// Once everything has been drawn, and what's over what is known.
    fn look(&self, cx: &mut App) {
        if !self.0.due.replace(true) {
            let this = self.clone();
            cx.defer(move |cx| this.settle(cx));
        }
    }

    /// The same after the next frame: something is about to be drawn over a box.
    fn look_again(&self, cx: &mut App) {
        self.look(cx);
        for window in self.windows() {
            let this = self.clone();
            let _ = window.update(cx, |_, window, _| {
                window.on_next_frame(move |window, _| {
                    window.on_next_frame(move |_, cx| this.look(cx));
                });
            });
        }
    }

    fn settle(&self, cx: &mut App) {
        self.0.due.set(false);
        if !self.0.works.get() {
            return;
        }
        let toasts = Toast::on_screen(cx);
        let mut windows: HashMap<AnyWindowHandle, _> = HashMap::new();
        for window in self.windows() {
            let over = window.update(cx, |_, window, cx| overlays_on_screen(window, cx));
            windows.extend(over.ok().map(|over| (window, over)));
        }
        let mut boxes = self.0.boxes.borrow_mut();
        let covers = self.0.covers.borrow();
        for (id, held) in boxes.iter_mut() {
            let on_screen = windows.get(&held.window);
            let behind = on_screen.is_none_or(|over| over.covered);
            let popovers = on_screen.map_or(&[][..], |over| &over.popovers);
            let seen = !behind && held.seen.size.width >= px(1.) && held.seen.size.height >= px(1.);
            if held.failed || held.live.is_none() && !seen {
                continue;
            }
            let window = held.window;
            let over = covers.values().filter(|(of, _)| *of == window).map(|(_, bounds)| bounds);
            let place = if seen {
                let holes =
                    over.chain(&toasts).chain(popovers).filter(|hole| hole.intersects(&held.seen));
                Place {
                    at: area(&held.bounds),
                    clip: area(&held.seen),
                    holes: holes.map(area).collect(),
                    scale: held.scale,
                }
            } else {
                Place { scale: held.scale, ..Default::default() }
            };
            let content = (held.content.clone(), held.background);
            if held.live.is_none() {
                let found = window.update(cx, |_, window, _| native(window));
                let Ok(Some(native)) = found else {
                    held.failed = true;
                    continue;
                };
                held.live = Some(native);
                held.place = place.clone();
                self.send(Command::Open {
                    id: *id,
                    window: native,
                    content: (*held.content).clone(),
                    background: held.background,
                    place,
                });
                held.sent = Some(content);
                continue;
            }
            if held.sent.as_ref() != Some(&content) {
                held.height = None;
                self.send(Command::Load {
                    id: *id,
                    content: (*held.content).clone(),
                    background: held.background,
                });
                held.sent = Some(content);
            }
            if held.place != place {
                held.place = place.clone();
                self.send(Command::Place { id: *id, place });
            }
        }
        self.thin(&mut boxes);
        drop((boxes, covers));
        self.tidy(cx);
    }

    /// Lets go of the sites longest out of sight, if there are too many.
    fn thin(&self, boxes: &mut HashMap<u64, Held>) {
        let site =
            |held: &Held| held.live.is_some() && matches!(*held.content, Content::Url { .. });
        let mut many = boxes.values().filter(|held| site(held)).count();
        while many > MOST {
            let hidden =
                boxes.iter_mut().filter(|(_, held)| site(held) && held.place.clip.is_empty());
            // Those that have gone before those only scrolled away.
            let oldest = hidden.min_by_key(|(id, held)| (held.left.is_none(), held.left, **id));
            let Some((id, held)) = oldest else { return };
            held.live = None;
            held.sent = None;
            self.send(Command::Close { id: *id });
            many -= 1;
        }
    }

    /// Closes boxes that have been gone for long enough, now and as others get there.
    fn tidy(&self, cx: &mut App) {
        let mut boxes = self.0.boxes.borrow_mut();
        boxes.retain(|id, held| {
            let over = held.leases == 0 && held.left.is_some_and(|left| left.elapsed() >= GRACE);
            if over && held.live.is_some() {
                self.send(Command::Close { id: *id });
            }
            !over
        });
        if boxes.values().any(|held| held.leases == 0) && !self.0.waiting.replace(true) {
            let this = self.clone();
            cx.spawn(async move |cx: &mut AsyncApp| {
                cx.background_executor().timer(GRACE).await;
                cx.update(|cx| {
                    this.0.waiting.set(false);
                    this.tidy(cx);
                });
            })
            .detach();
        }
    }

    /// The host has gone. What was in it can be asked for again, unless `works` is false.
    fn lost(&self, works: bool, cx: &mut App) {
        self.0.works.set(works);
        for held in self.0.boxes.borrow_mut().values_mut() {
            held.live = None;
            held.sent = None;
        }
        cx.refresh_windows();
    }

    fn heard(&self, event: Event, cx: &mut App) {
        let id = match &event {
            Event::Ready => return,
            Event::Shown { id }
            | Event::Height { id, .. }
            | Event::Wheel { id, .. }
            | Event::Press { id, .. }
            | Event::Key { id, .. }
            | Event::Link { id, .. }
            | Event::Failed { id, .. } => *id,
        };
        let mut boxes = self.0.boxes.borrow_mut();
        let Some(held) = boxes.get_mut(&id) else { return };
        let (window, heard, seen) = (held.window, held.heard.clone(), held.seen);
        let origin = held.bounds.origin;
        match &event {
            Event::Height { height, .. } => {
                if held.height.replace(*height) == Some(*height) {
                    return;
                }
            }
            Event::Failed { why, .. } => {
                tracing::warn!("no webview: {why}");
                held.failed = true;
                held.live = None;
            }
            _ => {}
        }
        drop(boxes);
        let _ = window.update(cx, |_, window, cx| match event {
            Event::Height { height, .. } => {
                if let Some(tell) = heard.height {
                    tell(px(height), window, cx);
                }
            }
            Event::Wheel { x, y, dx, dy, .. } => {
                let scroll = ScrollEvent {
                    // Inside the box, whatever the page says.
                    position: (origin + point(px(x), px(y)))
                        .max(&seen.origin)
                        .min(&(seen.bottom_right() - point(px(1.), px(1.)))),
                    delta: ScrollDelta::Pixels(point(px(-dx), px(-dy))),
                    touch_phase: TouchPhase::Moved,
                    ..Default::default()
                };
                window.dispatch_event(PlatformInput::Scroll(scroll), cx);
            }
            Event::Press { x, y, .. } => {
                let position = origin + point(px(x), px(y));
                let button = MouseButton::Left;
                let modifiers = Modifiers::default();
                let down = MouseDownEvent {
                    button,
                    position,
                    modifiers,
                    click_count: 1,
                    first_mouse: false,
                };
                window.dispatch_event(PlatformInput::MouseDown(down), cx);
                let up = MouseUpEvent { button, position, modifiers, click_count: 1 };
                window.dispatch_event(PlatformInput::MouseUp(up), cx);
            }
            Event::Key { key, shift, alt, control, meta, .. } => {
                let modifiers = Modifiers { control, alt, shift, platform: meta, function: false };
                if let Some(stroke) = keystroke(&key, modifiers) {
                    window.dispatch_keystroke(stroke, cx);
                }
            }
            Event::Link { url, .. } => match heard.link {
                Some(open) => open(&url, window, cx),
                None => cx.open_url(&url),
            },
            Event::Failed { .. } => {
                if let Some(tell) = heard.failed {
                    tell(window, cx);
                }
                window.refresh();
            }
            Event::Ready | Event::Shown { .. } => {}
        });
    }
}

/// A key as a page names it, as GPUI does.
fn keystroke(key: &str, modifiers: Modifiers) -> Option<Keystroke> {
    let mut letters = key.chars();
    let named = match (letters.next()?, letters.next()) {
        (' ', None) => "space".to_owned(),
        (letter, None) => {
            let typed = !(modifiers.control || modifiers.platform || modifiers.alt);
            return Some(Keystroke {
                modifiers,
                key: letter.to_lowercase().to_string(),
                key_char: typed.then(|| key.to_owned()),
            });
        }
        _ => key.strip_prefix("Arrow").unwrap_or(key).to_lowercase(),
    };
    let key_char = (named == "space").then(|| " ".to_owned());
    Some(Keystroke { modifiers, key: named, key_char })
}

/// Where the webviews are: in the program beside this one on Linux, and here everywhere else.
mod host {
    use super::*;
    use futures::channel::mpsc::UnboundedReceiver;

    pub fn there() -> bool {
        static THERE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        *THERE.get_or_init(|| {
            #[cfg(target_os = "linux")]
            return crate::process::program().is_some();
            #[cfg(not(target_os = "linux"))]
            return phoenix_webview_host::Host::works();
        })
    }

    #[cfg(target_os = "linux")]
    pub fn start(mut commands: UnboundedReceiver<Command>, manager: Manager, cx: &mut App) {
        use crate::process::Program;
        use futures::{FutureExt, select_biased};
        cx.spawn(async move |cx: &mut AsyncApp| {
            // The first box or `warm` starts it. One that keeps falling over is left alone.
            for _ in 0..4 {
                let Some(first) = commands.next().await else { return };
                let Some((mut program, mut events)) = Program::start() else { break };
                let mut works = program.say(&first);
                let mut ready = false;
                while works {
                    let mut event = events.next().fuse();
                    let mut command = commands.next();
                    select_biased! {
                        event = event => match event {
                            Some(event) => {
                                ready |= event == Event::Ready;
                                cx.update(|cx| manager.heard(event, cx));
                            }
                            None => works = false,
                        },
                        command = command => match command {
                            Some(command) => works = program.say(&command),
                            None => return,
                        },
                    }
                }
                if !ready {
                    break;
                }
                while commands.try_recv().is_ok() {}
                cx.update(|cx| manager.lost(true, cx));
            }
            tracing::warn!("no webviews: the program for them didn't start");
            cx.update(|cx| manager.lost(false, cx));
        })
        .detach();
    }

    /// Outside of `update`, always: a webview that's starting runs the system's own event loop,
    /// which calls back into the app.
    #[cfg(not(target_os = "linux"))]
    pub fn start(mut commands: UnboundedReceiver<Command>, manager: Manager, cx: &mut App) {
        let (say, mut events) = unbounded();
        cx.spawn(async move |_: &mut AsyncApp| {
            let mut host = None;
            while let Some(command) = commands.next().await {
                let say = say.clone();
                host.get_or_insert_with(|| {
                    phoenix_webview_host::Host::new(None, move |event| {
                        let _ = say.unbounded_send(event);
                    })
                })
                .run(command);
            }
        })
        .detach();
        cx.spawn(async move |cx: &mut AsyncApp| {
            while let Some(event) = events.next().await {
                cx.update(|cx| manager.heard(event, cx));
            }
        })
        .detach();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_keys_as_gpui_does() {
        let plain = Modifiers::default();
        assert_eq!(keystroke("ArrowDown", plain).unwrap().key, "down");
        assert_eq!(keystroke("Escape", plain).unwrap().key, "escape");
        assert_eq!(keystroke(" ", plain).unwrap().key, "space");
        let star = keystroke("U", Modifiers { shift: true, ..plain }).unwrap();
        assert_eq!((star.key.as_str(), star.key_char.as_deref()), ("u", Some("U")));
        let find = keystroke("k", Modifiers { control: true, ..plain }).unwrap();
        assert_eq!(find.key_char, None);
    }
}
