use url::Url;

/// What a link handed over by the system asks for. The same ones Easel Desktop answers to
/// (`parseDeepLink` in apps/desktop/src/main/urls.ts), so shortcuts made for it still work.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Link {
    /// `easel://open?path=/…`, or one of the server's own links.
    Open(String),
    NewPage,
    Search,
    /// Easel Agent: a conversation, or a new one.
    Agent(Option<String>),
    /// Anything else only brings the window forward.
    Show,
}

impl Link {
    pub fn looks_like(text: &str) -> bool {
        ["easel:", "https://", "http://"].iter().any(|start| text.starts_with(start))
    }

    pub fn parse(link: &str, server: &Url) -> Self {
        let Ok(url) = Url::parse(link) else {
            return Self::Show;
        };
        let query = |name| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value);
        if url.scheme() != "easel" {
            if url.origin() == server.origin() {
                let path = &url[url::Position::BeforePath..];
                return safe_path(path).map_or(Self::Show, Self::Open);
            }
            return Self::Show;
        }
        // `easel://open?…` has "open" as the host; in `easel:open?…` it's the path.
        let verb = match url.host_str() {
            Some(host) if !host.is_empty() => host,
            _ => url.path().trim_start_matches('/').split('/').next().unwrap_or_default(),
        };
        match verb.to_ascii_lowercase().as_str() {
            "open" | "" => {
                query("path").and_then(|path| safe_path(&path)).map_or(Self::Show, Self::Open)
            }
            "new-page" => Self::NewPage,
            "search" => Self::Search,
            "agent" => Self::Agent(query("thread").map(|id| id.into_owned()).filter(|id| {
                (1..=64).contains(&id.len())
                    && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            })),
            _ => Self::Show,
        }
    }
}

/// A path on the server and nothing else: `//elsewhere.example` is another server.
fn safe_path(path: &str) -> Option<String> {
    let ok = path.starts_with('/')
        && !path.starts_with("//")
        && !path.starts_with("/\\")
        && path.len() <= 2048
        && !path.chars().any(char::is_control);
    ok.then(|| path.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_links_as_easel_desktop_does() {
        let server = Url::parse("https://easel.example").unwrap();
        let link = |link: &str| Link::parse(link, &server);
        let open = |path: &str| Link::Open(path.into());
        assert_eq!(link("easel://open?path=/abc"), open("/abc"));
        assert_eq!(link("easel://open?path=/mail?connected=1"), open("/mail?connected=1"));
        assert_eq!(link("easel:open?path=/abc"), open("/abc"));
        assert_eq!(link("https://easel.example/w/team/chat#x"), open("/w/team/chat#x"));
        assert_eq!(link("easel://new-page"), Link::NewPage);
        assert_eq!(link("easel://search/"), Link::Search);
        assert_eq!(link("easel://agent"), Link::Agent(None));
        assert_eq!(link("easel://agent?thread=a-1"), Link::Agent(Some("a-1".into())));
        assert_eq!(link("easel://agent?thread=../x"), Link::Agent(None));
        for nowhere in [
            "easel://open?path=//evil.example",
            "easel://open?path=/\\evil.example",
            "easel://open?path=https://evil.example",
            "https://evil.example/abc",
            "easel://dance",
            "nonsense",
        ] {
            assert_eq!(link(nowhere), Link::Show, "{nowhere}");
        }
    }
}
