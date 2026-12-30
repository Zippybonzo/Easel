//! Whether there's a newer Phoenix. The release server lists the builds at
//! `/desktop/phoenix.json`, in the shape `apps/desktop/src/main/phoenix-release.ts` reads. A newer
//! one is downloaded in the browser: nothing here replaces the running app.

use serde_json::Value;
use url::Url;

/// Releases come from Easel's own server, whichever one someone signs in to.
const RELEASE_SERVER: &str = "https://easel.zippee.me";

pub const CURRENT: &str = env!("CARGO_PKG_VERSION");

#[derive(Clone, Debug, PartialEq)]
pub struct Newer {
    pub version: String,
    pub url: Url,
}

pub fn release_server() -> Url {
    std::env::var("EASEL_UPDATE_SERVER")
        .ok()
        .and_then(|server| Url::parse(&server).ok())
        .filter(|url| {
            url.scheme() == "https"
                || url.scheme() == "http"
                    && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
        })
        .unwrap_or_else(|| Url::parse(RELEASE_SERVER).expect("it's an address"))
}

pub fn feed(server: &Url) -> String {
    server.join("/desktop/phoenix.json").map(String::from).unwrap_or_default()
}

/// The build for this computer in the server's answer, when it's newer than `current`.
pub fn newer(feed: &Value, server: &Url, current: &str) -> Option<Newer> {
    let target = if cfg!(target_os = "macos") {
        "mac"
    } else if cfg!(windows) {
        "win-x64"
    } else {
        "linux-x64"
    };
    let version = feed["version"].as_str()?;
    if numbers(version)? <= numbers(current)? {
        return None;
    }
    let url = server.join(feed["files"][target]["url"].as_str()?).ok()?;
    // Only ever from the release server itself.
    (url.origin() == server.origin()).then(|| Newer { version: version.into(), url })
}

fn numbers(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.split(['-', '+']).next()?.split('.').map(|part| part.parse().ok());
    Some([parts.next()??, parts.next()??, parts.next()??])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn offers_only_newer_builds_from_the_release_server() {
        let server = Url::parse("https://easel.example").unwrap();
        let file = |url: &str| json!({ "url": url });
        let feed = |version: &str, url: &str| {
            let files = json!({ "mac": file(url), "win-x64": file(url), "linux-x64": file(url) });
            json!({ "version": version, "files": files })
        };
        let found = newer(&feed("0.10.0", "/desktop/p.zip"), &server, "0.9.1").unwrap();
        assert_eq!(found.url.as_str(), "https://easel.example/desktop/p.zip");
        assert_eq!(newer(&feed("0.9.1", "/p.zip"), &server, "0.9.1"), None);
        assert_eq!(newer(&feed("1.0.0", "https://elsewhere.test/p"), &server, "0.9.1"), None);
        assert_eq!(newer(&json!({}), &server, "0.9.1"), None);
    }
}
