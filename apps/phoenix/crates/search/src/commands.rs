//! What quick find can do besides open pages (quick-find/commands.tsx). Every one is something
//! the app already does elsewhere; this only gives it a name to type.

use crate::sections::Command;
use phoenix_core::Route;

const fn command(
    id: &'static str,
    title: &'static str,
    words: &'static [&'static str],
    icon: phoenix_ui::IconName,
) -> Command {
    Command { id, title, words, icon, keys: None }
}

pub fn commands(dark: bool) -> Vec<Command> {
    let theme = if dark { "Switch to light mode" } else { "Switch to dark mode" };
    let sun = if dark { "Sun" } else { "Moon" };
    let theme_words = &["theme", "appearance", "dark", "light", "night", "colour", "color"];
    vec![
        command(
            "new-page",
            "New page",
            &["create", "add", "page", "document", "note", "write"],
            "Plus",
        ),
        command(
            "new-database",
            "New database",
            &["create", "add", "table", "database", "tracker"],
            "Database",
        ),
        Command { keys: Some("mod+shift+l"), ..command("theme", theme, theme_words, sun) },
        command("home", "Go to Home", &["home", "start", "dashboard"], "Home"),
        command("inbox", "Go to Inbox", &["inbox", "notifications", "mentions"], "Bell"),
        command(
            "updates",
            "All updates",
            &["updates", "activity", "changes", "recent", "edits"],
            "Clock",
        ),
        command(
            "calendar",
            "Go to Calendar",
            &["calendar", "dates", "schedule", "upcoming"],
            "Calendar",
        ),
        command(
            "mail",
            "Go to Mail",
            &["mail", "email", "gmail", "inbox", "compose", "messages"],
            "Mail",
        ),
        command(
            "chat",
            "Go to Easel Chat",
            &["chat", "channels", "messages", "dm", "slack", "discord", "talk"],
            "MessageSquare",
        ),
        // These two are in the browser for now.
        command("bases", "All bases", &["bases", "tables", "data"], "Table2"),
        command(
            "templates",
            "Browse templates",
            &["templates", "gallery", "start from"],
            "LayoutTemplate",
        ),
        command(
            "settings",
            "Settings",
            &["settings", "preferences", "options", "account", "workspace", "profile"],
            "Settings",
        ),
        command(
            "members",
            "Members and invites",
            &["invite", "members", "people", "team", "users", "add people"],
            "UserPlus",
        ),
        command(
            "trash",
            "Go to Trash",
            &["trash", "deleted", "restore", "bin", "recycle"],
            "Trash2",
        ),
        command(
            "search-page",
            "Open the search page",
            &["search", "find", "full search", "advanced"],
            "Search",
        ),
        Command {
            keys: Some("mod+/"),
            ..command(
                "shortcuts",
                "Keyboard shortcuts",
                &["keyboard", "shortcuts", "keys", "hotkeys", "help"],
                "Keyboard",
            )
        },
    ]
}

/// Where a command that only goes somewhere goes.
pub fn route(id: &str) -> Option<Route> {
    Some(match id {
        "home" => Route::Home,
        "inbox" => Route::Inbox,
        "updates" => Route::Updates,
        "calendar" => Route::Calendar,
        "mail" => Route::Mail,
        "chat" => Route::Chat(None),
        "templates" => Route::Templates,
        "settings" => Route::Settings,
        "trash" => Route::Trash,
        "search-page" => Route::Search,
        _ => return None,
    })
}
