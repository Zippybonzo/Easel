//! Mail.

mod changes;
mod compose;
mod desk;
mod html;
mod labels;
mod line;
mod list;
mod mailbox;
mod parts;
mod reader;
mod reorder;
mod screen;
mod search;
mod searchbar;
mod settings;
mod shortcuts;
mod sidebar;
mod types;
mod views;

pub use mailbox::{Unread, unread};

use gpui_kit::{App, AppContext, Window};
use phoenix_core::{Command, Route, Screen, elsewhere};

pub fn open(window: &mut Window, cx: &mut App) -> Screen {
    if !mailbox::there(cx) {
        return elsewhere(Route::Mail, cx);
    }
    phoenix_webview::warm(window, cx);
    let view = cx.new(|cx| screen::MailScreen::new(window, cx));
    let desk = view.read(cx).desk.clone();
    let sidebar = cx.new(|cx| sidebar::Sidebar::new(desk.clone(), cx));
    let (commands, shown) = (view.clone(), view.clone());
    Screen::new(view)
        .with_sidebar(sidebar)
        .on_shown(move |on, window, cx| {
            if on {
                // The window's had it: so the keys work without pressing something first.
                shown.update(cx, |this, cx| this.take_keys(window, cx));
            }
            desk.update(cx, |desk, cx| desk.show(on, cx));
        })
        .on_command(move |command, window, cx| {
            match command {
                Command::Find => commands.update(cx, |this, cx| this.find(window, cx)),
                Command::New => commands.update(cx, |this, cx| this.write(None, window, cx)),
                Command::Shortcuts => shortcuts::open(window, cx),
            }
            true
        })
}
