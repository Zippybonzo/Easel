use phoenix_ui::IconName;
use std::sync::Arc;

/// Somewhere in the workspace.
#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum Route {
    #[default]
    Home,
    Page(Arc<str>),
    /// A conversation, or whichever was last open.
    Chat(Option<Arc<str>>),
    Calendar,
    Mail,
    Inbox,
    Updates,
    Templates,
    Trash,
    Search,
    Settings,
}

impl Route {
    /// Its address in the web app, from the root.
    pub fn path(&self, workspace: &str) -> String {
        let under = |rest: &str| format!("/w/{workspace}{rest}");
        match self {
            Self::Home => under(""),
            Self::Page(id) => format!("/{id}"),
            Self::Chat(None) => under("/chat"),
            Self::Chat(Some(id)) => under(&format!("/chat/{id}")),
            Self::Calendar => under("/calendar"),
            Self::Mail => under("/mail"),
            Self::Inbox => under("/inbox"),
            Self::Updates => under("/updates"),
            Self::Templates => under("/templates"),
            Self::Trash => under("/trash"),
            Self::Search => under("/search"),
            Self::Settings => under("/settings"),
        }
    }

    /// The other way: from a link, or from how the app was left. `None` for addresses that are
    /// somewhere else, or nowhere this version knows.
    pub fn parse(path: &str) -> Option<Self> {
        let path = path.split(['?', '#']).next()?.trim_matches('/');
        let mut parts = path.split('/');
        let first = parts.next()?;
        if first != "w" {
            let is_id = first.len() == 26 && first.bytes().all(|b| b.is_ascii_alphanumeric());
            return is_id.then(|| Self::Page(first.into()));
        }
        parts.next()?;
        Some(match (parts.next(), parts.next()) {
            (None, _) => Self::Home,
            (Some("chat"), room) => Self::Chat(room.map(Into::into)),
            (Some("calendar"), _) => Self::Calendar,
            (Some("mail"), _) => Self::Mail,
            (Some("inbox"), _) => Self::Inbox,
            (Some("updates"), _) => Self::Updates,
            (Some("templates"), _) => Self::Templates,
            (Some("trash"), _) => Self::Trash,
            (Some("search"), _) => Self::Search,
            (Some("settings"), _) => Self::Settings,
            _ => return None,
        })
    }

    pub fn name(&self) -> &'static str {
        match self {
            Self::Home => "Home",
            Self::Page(_) => "Page",
            Self::Chat(_) => "Easel Chat",
            Self::Calendar => "Calendar",
            Self::Mail => "Mail",
            Self::Inbox => "Inbox",
            Self::Updates => "Updates",
            Self::Templates => "Templates",
            Self::Trash => "Trash",
            Self::Search => "Search",
            Self::Settings => "Settings",
        }
    }

    pub fn icon(&self) -> IconName {
        match self {
            Self::Home => "Home",
            Self::Page(_) => "FileText",
            Self::Chat(_) => "MessageSquare",
            Self::Calendar => "Calendar",
            Self::Mail => "Mail",
            Self::Inbox => "Inbox",
            Self::Updates => "Clock",
            Self::Templates => "LayoutTemplate",
            Self::Trash => "Trash2",
            Self::Search => "Search",
            Self::Settings => "Settings",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_go_both_ways() {
        let id: Arc<str> = "01MB108NGMP9V2G63KTC5PREMS".into();
        for route in [
            Route::Home,
            Route::Page(id.clone()),
            Route::Chat(None),
            Route::Chat(Some("general".into())),
            Route::Calendar,
            Route::Settings,
        ] {
            assert_eq!(Route::parse(&route.path("easel")), Some(route));
        }
        assert_eq!(Route::parse(&format!("/{id}/v/abc?x=1#y")), Some(Route::Page(id)));
        assert_eq!(Route::parse("/login"), None);
        assert_eq!(Route::parse(""), None);
    }
}
