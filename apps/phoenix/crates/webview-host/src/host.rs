use std::cell::Cell;
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::PathBuf;
use std::rc::Rc;

use serde::Deserialize;
use url::{Host as Name, Url};
use wry::dpi::{LogicalPosition, LogicalSize, PhysicalPosition, PhysicalSize};
use wry::http::{HeaderMap, HeaderValue};
use wry::{NewWindowResponse, PermissionResponse, Rect, WebContext, WebView, WebViewBuilder};

use crate::frame::Frame;
use crate::{Area, Command, Content, Event, Place};

type Say = Rc<dyn Fn(Event)>;

/// Every webview there is. Lives on the thread that owns the windows.
pub struct Host {
    held: HashMap<u64, Held>,
    /// An empty one for the next email, and the window it's in.
    spare: Option<(u64, Held)>,
    /// Embeds' own cookies and storage: nothing here is shared with Easel's sign-in.
    context: WebContext,
    say: Say,
}

struct Held {
    // Before the frame it's in.
    view: WebView,
    frame: Frame,
    window: u64,
    /// Which box it is now, for what the page says.
    id: Rc<Cell<u64>>,
    email: bool,
    place: Place,
    shown: bool,
}

/// What `host.js` says.
#[derive(Deserialize)]
enum Said {
    Shown {},
    Height { height: f32 },
    Wheel { x: f32, y: f32, dx: f32, dy: f32 },
    Press { x: f32, y: f32 },
    Key { key: String, shift: bool, alt: bool, control: bool, meta: bool },
    Link { url: String },
}

impl Said {
    fn from(self, id: u64) -> Event {
        match self {
            Said::Shown {} => Event::Shown { id },
            Said::Height { height } => Event::Height { id, height },
            Said::Wheel { x, y, dx, dy } => Event::Wheel { id, x, y, dx, dy },
            Said::Press { x, y } => Event::Press { id, x, y },
            Said::Key { key, shift, alt, control, meta } => {
                Event::Key { id, key, shift, alt, control, meta }
            }
            Said::Link { url } => Event::Link { id, url },
        }
    }
}

const EMPTY: &str = "<!doctype html><title></title>";

impl Host {
    /// `storage` is where embeds keep what they keep.
    pub fn new(storage: Option<PathBuf>, say: impl Fn(Event) + 'static) -> Self {
        Self {
            held: HashMap::new(),
            spare: None,
            context: WebContext::new(storage),
            say: Rc::new(say),
        }
    }

    /// Whether there's a webview on this computer at all.
    pub fn works() -> bool {
        wry::webview_version().is_ok()
    }

    pub fn run(&mut self, command: Command) {
        match command {
            Command::Open { id, window, content, background, place } => {
                if let Err(why) = self.open(id, window, content, background, place) {
                    (self.say)(Event::Failed { id, why });
                }
            }
            Command::Load { id, content, background } => {
                if let Some(held) = self.held.get_mut(&id) {
                    held.load(&content, background);
                }
            }
            Command::Place { id, place } => {
                if let Some(held) = self.held.get_mut(&id) {
                    held.put(place);
                }
            }
            Command::Close { id } => {
                let Some(mut held) = self.held.remove(&id) else { return };
                held.put(Place { scale: held.place.scale, ..Default::default() });
                if held.email && self.spare.is_none() {
                    held.id.set(0);
                    let _ = held.view.load_html(EMPTY);
                    self.spare = Some((held.window, held));
                }
            }
            Command::Warm { window } => {
                if self.spare.is_none()
                    && !self.held.values().any(|held| held.email)
                    && let Ok(held) = self.email(window, [255; 3])
                {
                    self.spare = Some((window, held));
                }
            }
        }
    }

    fn open(
        &mut self,
        id: u64,
        window: u64,
        content: Content,
        background: [u8; 3],
        place: Place,
    ) -> Result<(), String> {
        self.held.remove(&id);
        let mut held = match &content {
            Content::Html(_) => {
                let mut held = match self.spare.take_if(|(from, _)| *from == window) {
                    Some((_, held)) => held,
                    None => self.email(window, background)?,
                };
                held.id.set(id);
                held.load(&content, background);
                held
            }
            Content::Url { address, referrer } => {
                self.embed(id, window, address, referrer.as_deref(), background)?
            }
        };
        held.put(place);
        self.held.insert(id, held);
        Ok(())
    }

    fn email(&mut self, window: u64, background: [u8; 3]) -> Result<Held, String> {
        let frame = Frame::new(window)?;
        let id = Rc::new(Cell::new(0));
        let links = (self.say.clone(), id.clone());
        let said = (self.say.clone(), id.clone());
        let new_windows = links.clone();
        let view = base(background)
            .with_incognito(true)
            .with_html(EMPTY)
            .with_initialization_script_for_main_only(include_str!("wheel.js"), true)
            .with_initialization_script_for_main_only(include_str!("host.js"), true)
            .with_ipc_handler(move |message| {
                let (say, id) = &said;
                if id.get() != 0
                    && let Ok(said) = serde_json::from_str::<Said>(message.body())
                {
                    say(said.from(id.get()));
                }
            })
            // It never goes anywhere itself.
            .with_navigation_handler(move |to| {
                let ours = to.starts_with("about:") || to.starts_with("data:text/html");
                if !ours {
                    links.0(Event::Link { id: links.1.get(), url: to });
                }
                ours
            })
            .with_new_window_req_handler(move |to, _| {
                new_windows.0(Event::Link { id: new_windows.1.get(), url: to });
                NewWindowResponse::Deny
            })
            .build_as_child(&frame)
            .map_err(|error| error.to_string())?;
        frame.adopt(&view);
        Ok(Held { view, frame, window, id, email: true, place: Place::default(), shown: false })
    }

    fn embed(
        &mut self,
        id: u64,
        window: u64,
        address: &str,
        referrer: Option<&str>,
        background: [u8; 3],
    ) -> Result<Held, String> {
        if !public(address) {
            return Err("not an address an embed can open".into());
        }
        let frame = Frame::new(window)?;
        let [say, loaded, turned] = [(); 3].map(|()| self.say.clone());
        let mut headers = HeaderMap::new();
        if let Some(referrer) = referrer.and_then(|from| HeaderValue::from_str(from).ok()) {
            headers.insert("Referer", referrer);
        }
        let view = base_in(&mut self.context, background)
            .with_url_and_headers(address, headers)
            .with_initialization_script_for_main_only(include_str!("wheel.js"), true)
            .with_initialization_script_for_main_only(include_str!("embed.js"), true)
            // The site could say it too, so scrolling is all that's heard.
            .with_ipc_handler(move |message| {
                if let Ok(said @ Said::Wheel { .. }) = serde_json::from_str(message.body()) {
                    turned(said.from(id));
                }
            })
            .with_navigation_handler(|to| {
                to.starts_with("about:") || to.starts_with("blob:") || public(&to)
            })
            .with_new_window_req_handler(move |to, _| {
                if public(&to) {
                    say(Event::Link { id, url: to });
                }
                NewWindowResponse::Deny
            })
            .with_on_page_load_handler(move |_, _| loaded(Event::Shown { id }))
            .build_as_child(&frame)
            .map_err(|error| error.to_string())?;
        frame.adopt(&view);
        let id = Rc::new(Cell::new(id));
        Ok(Held { view, frame, window, id, email: false, place: Place::default(), shown: false })
    }
}

fn base(background: [u8; 3]) -> WebViewBuilder<'static> {
    dress(WebViewBuilder::new(), background)
}

fn base_in(context: &mut WebContext, background: [u8; 3]) -> WebViewBuilder<'_> {
    dress(WebViewBuilder::new_with_web_context(context), background)
}

fn dress(view: WebViewBuilder<'_>, [r, g, b]: [u8; 3]) -> WebViewBuilder<'_> {
    view.with_background_color((r, g, b, 255))
        .with_visible(false)
        .with_focused(false)
        .with_accept_first_mouse(true)
        .with_hotkeys_zoom(false)
        .with_devtools(false)
        .with_bounds(rect(&Area { width: 8., height: 8., ..Default::default() }, 1.))
        .with_permission_handler(|_| PermissionResponse::Deny)
        .with_download_started_handler(|_, _| false)
}

impl Held {
    fn load(&mut self, content: &Content, [r, g, b]: [u8; 3]) {
        let _ = self.view.set_background_color((r, g, b, 255));
        let _ = match content {
            Content::Html(html) => self.view.load_html(html),
            Content::Url { address, .. } if public(address) => self.view.load_url(address),
            Content::Url { .. } => Ok(()),
        };
    }

    fn put(&mut self, place: Place) {
        if place == self.place {
            return;
        }
        let shown = !place.at.is_empty() && !place.clip.is_empty();
        if shown {
            let (was, now) = (&self.place, &place);
            if was.scale != now.scale && !cfg!(target_os = "macos") {
                let _ = self.view.zoom(zoom(now.scale));
            }
            let inside = |place: &Place| Area {
                x: place.at.x - place.clip.x,
                y: place.at.y - place.clip.y,
                ..place.at
            };
            let at = inside(now);
            if at != inside(was) || was.scale != now.scale || !self.shown {
                let same = at.width == was.at.width && at.height == was.at.height;
                if !(same && was.scale == now.scale && self.frame.slide(&at, now.scale)) {
                    let _ = self.view.set_bounds(rect(&at, now.scale));
                    self.frame.slide(&at, now.scale);
                }
            }
            self.frame.put(&now.clip, &now.holes, now.scale);
        }
        if shown != self.shown {
            self.shown = shown;
            if shown {
                let _ = self.view.set_visible(true);
                self.frame.show(true);
            } else {
                // Or the keyboard stays with something nobody can see.
                let _ = self.view.focus_parent();
                self.frame.show(false);
            }
        }
        self.place = place;
    }
}

/// Webviews on Linux and Windows are laid out in the screen's own pixels.
fn zoom(scale: f32) -> f64 {
    // WebView2 follows the monitor's scale by itself.
    if cfg!(target_os = "linux") { scale as f64 } else { 1. }
}

fn rect(at: &Area, scale: f32) -> Rect {
    if cfg!(target_os = "macos") {
        return Rect {
            position: LogicalPosition::new(at.x as f64, at.y as f64).into(),
            size: LogicalSize::new(at.width as f64, at.height as f64).into(),
        };
    }
    let whole = |value: f32| (value * scale).round() as i32;
    Rect {
        position: PhysicalPosition::new(whole(at.x), whole(at.y)).into(),
        size: PhysicalSize::new(whole(at.width).max(1), whole(at.height).max(1)).into(),
    }
}

/// Whether an embed may go there: the web, and not this computer or the network it's on.
fn public(address: &str) -> bool {
    let Ok(url) = Url::parse(address) else { return false };
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let ip = match url.host() {
        None => return false,
        Some(Name::Domain(name)) => {
            let name = name.trim_end_matches('.').to_ascii_lowercase();
            return name.contains('.')
                && ![".localhost", ".local", ".internal", ".lan", ".home.arpa"]
                    .iter()
                    .any(|ending| name.ends_with(ending));
        }
        Some(Name::Ipv4(ip)) => IpAddr::V4(ip),
        Some(Name::Ipv6(ip)) => ip.to_canonical(),
    };
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_unspecified()
                || ip.is_broadcast()
                || ip.is_multicast()
                || a == 0
                || a == 100 && (64..128).contains(&b))
        }
        IpAddr::V6(ip) => {
            !(ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_multicast()
                || ip.is_unique_local()
                || ip.is_unicast_link_local())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeds_stay_on_the_web() {
        for fine in ["https://www.youtube.com/embed/x", "http://1.1.1.1/", "https://figma.com"] {
            assert!(public(fine), "{fine}");
        }
        for not in [
            "file:///etc/passwd",
            "http://localhost:8787",
            "http://printer.local/",
            "http://router/",
            "http://127.0.0.1",
            "http://2130706433/",
            "http://192.168.1.1",
            "http://169.254.169.254/latest",
            "http://100.100.0.1",
            "http://[::1]/",
            "http://[::ffff:10.0.0.1]/",
            "http://[fe80::1]/",
            "javascript:alert(1)",
        ] {
            assert!(!public(not), "{not}");
        }
    }

    #[test]
    fn reads_what_the_page_says() {
        let read = |text| serde_json::from_str::<Said>(text).ok().map(|said| said.from(3));
        assert_eq!(read(r#"{"Shown":{}}"#), Some(Event::Shown { id: 3 }));
        assert_eq!(
            read(r#"{"Height":{"height":120}}"#),
            Some(Event::Height { id: 3, height: 120. })
        );
        assert_eq!(read("nonsense"), None);
    }
}
