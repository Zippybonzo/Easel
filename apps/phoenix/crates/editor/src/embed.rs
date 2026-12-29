//! What a link embeds as. Follows apps/web/src/editor/embed-url.ts, so a page shows the same
//! players and boards in both apps.

use phoenix_ui::IconName;
use url::Url;

pub(crate) struct Provider {
    pub id: &'static str,
    pub name: &'static str,
    pub hint: &'static str,
    pub icon: IconName,
    pub keywords: &'static [&'static str],
    height: f32,
    hosts: &'static [&'static str],
    suffixes: &'static [&'static str],
    path: Option<&'static str>,
    embed: fn(&Url) -> Option<String>,
}

macro_rules! provider {
    ($id:literal, $name:literal, $icon:literal, $height:literal, $hosts:expr, $suffixes:expr, $path:expr,
     $hint:literal, $keywords:expr, $embed:expr) => {
        Provider {
            id: $id,
            name: $name,
            hint: $hint,
            icon: $icon,
            keywords: &$keywords,
            height: $height,
            hosts: &$hosts,
            suffixes: &$suffixes,
            path: $path,
            embed: $embed,
        }
    };
}

/// In the order the slash menu lists them.
#[rustfmt::skip]
pub(crate) const PROVIDERS: [Provider; 29] = [
    provider!("google", "Google Drive", "HardDrive", 480., ["drive.google.com", "docs.google.com"], [], None,
        "Embed a file or folder from Google Drive.", ["drive", "gdrive", "forms", "file"], drive),
    provider!("googleDocs", "Google Docs", "FileText", 560., ["docs.google.com"], [], Some("/document/"),
        "Embed a Google Doc.", ["doc", "gdoc", "document"], |url| google_file("document", url)),
    provider!("googleSheets", "Google Sheets", "Sheet", 480., ["docs.google.com"], [], Some("/spreadsheets/"),
        "Embed a Google Sheet.", ["sheet", "spreadsheet", "gsheet"], |url| google_file("spreadsheets", url)),
    provider!("googleSlides", "Google Slides", "Presentation", 420., ["docs.google.com"], [], Some("/presentation/"),
        "Embed a Google Slides deck.", ["slides", "presentation", "deck"], |url| google_file("presentation", url)),
    provider!("twitter", "X (Twitter)", "Twitter", 520., ["twitter.com", "x.com", "platform.twitter.com"], [], None,
        "Embed a post from X.", ["tweet", "x", "post"], tweet),
    provider!("gist", "GitHub Gist", "Github", 320., ["gist.github.com"], [], None,
        "Show a GitHub Gist with highlighting.", ["github", "code", "snippet"], |_| None),
    provider!("maps", "Google Maps", "MapPin", 400., ["google.com", "maps.google.com"], [], Some("/maps"),
        "Embed a place or area from Google Maps.", ["map", "location", "place", "directions"], maps),
    provider!("googleCalendar", "Google Calendar", "CalendarDays", 520., ["calendar.google.com"], [], None,
        "Embed a shared Google Calendar.", ["calendar", "gcal", "schedule"], calendar),
    provider!("figma", "Figma", "Figma", 450., ["figma.com"], [], None,
        "Embed a Figma file, prototype or board.", ["design", "prototype", "figjam"], figma),
    provider!("miro", "Miro", "Shapes", 450., ["miro.com"], [], None,
        "Embed a Miro board.", ["whiteboard", "board"], miro),
    provider!("whimsical", "Whimsical", "Workflow", 450., ["whimsical.com"], [], None,
        "Embed a Whimsical board or flowchart.", ["flowchart", "wireframe", "diagram"], whimsical),
    provider!("excalidraw", "Excalidraw", "PenLine", 450., ["excalidraw.com", "link.excalidraw.com"], [], None,
        "Embed an Excalidraw drawing.", ["drawing", "sketch", "whiteboard", "diagram"], same),
    provider!("lucidchart", "Lucidchart", "Network", 450., ["lucid.app", "lucidchart.com"], [], None,
        "Embed a Lucidchart diagram.", ["diagram", "flowchart", "lucid"], lucid),
    provider!("framer", "Framer", "Framer", 450., ["framer.com"],
        [".framer.website", ".framer.app", ".framer.ai", ".framer.photos"], None,
        "Embed a Framer site or prototype.", ["prototype", "site"], same),
    provider!("invision", "InVision", "PenTool", 450., ["invisionapp.com", "invis.io"], [".invisionapp.com"], None,
        "Embed an InVision prototype.", ["prototype", "design"], same),
    provider!("abstract", "Abstract", "Layers", 450., ["app.abstract.com", "share.goabstract.com"], [], None,
        "Embed an Abstract design share.", ["design", "sketch"], abstract_share),
    provider!("loom", "Loom", "Airplay", 400., ["loom.com"], [], None,
        "Embed a Loom recording.", ["video", "recording", "screen"], loom),
    provider!("youtube", "YouTube", "Youtube", 400.,
        ["youtube.com", "youtu.be", "youtube-nocookie.com", "music.youtube.com"], [], None,
        "Embed a YouTube video or playlist.", ["video", "yt"], youtube),
    provider!("vimeo", "Vimeo", "Film", 400., ["vimeo.com", "player.vimeo.com"], [], None,
        "Embed a Vimeo video.", ["video"], vimeo),
    provider!("typeform", "Typeform", "ClipboardList", 500., ["typeform.com"], [".typeform.com"], None,
        "Embed a Typeform survey.", ["form", "survey", "quiz"],
        |url| with(url, &[("typeform-embed", "embed-widget")])),
    provider!("tally", "Tally", "ListChecks", 500., ["tally.so"], [], None,
        "Embed a Tally form.", ["form", "survey"], tally),
    provider!("calendly", "Calendly", "CalendarClock", 660., ["calendly.com"], [], None,
        "Embed a Calendly booking page.", ["booking", "schedule", "meeting"],
        |url| with(url, &[("embed_type", "Inline"), ("hide_gdpr_banner", "1")])),
    provider!("airtable", "Airtable", "FileSpreadsheet", 500., ["airtable.com"], [], None,
        "Embed a shared Airtable view.", ["base", "spreadsheet", "table"], airtable),
    provider!("codepen", "CodePen", "Codepen", 400., ["codepen.io"], [], None,
        "Embed a CodePen pen.", ["code", "pen", "demo"], codepen),
    provider!("replit", "Replit", "SquareTerminal", 480., ["replit.com", "repl.it"], [".repl.co"], None,
        "Embed a Replit project.", ["repl", "code", "ide"], |url| with(url, &[("embed", "true")])),
    provider!("spotify", "Spotify", "Music2", 352., ["open.spotify.com"], [], None,
        "Embed a Spotify track, album or playlist.", ["music", "song", "playlist", "podcast"], spotify),
    provider!("soundcloud", "SoundCloud", "AudioWaveform", 166., ["soundcloud.com", "w.soundcloud.com"], [], None,
        "Embed a SoundCloud track or playlist.", ["music", "audio", "podcast"], soundcloud),
    provider!("appleMusic", "Apple Music", "Music", 450., ["music.apple.com", "embed.music.apple.com"], [], None,
        "Embed a song, album or playlist from Apple Music.", ["music", "song", "itunes"], apple_music),
    provider!("widget", "Widget", "Clock", 200., ["indify.co", "apption.co", "widgetbox.app", "timeanddate.com"],
        [".indify.co", ".timeanddate.com"], None,
        "Clocks, weather and more from indify, Apption and other widget sites.",
        ["clock", "weather", "dashboard", "hub", "indify", "countdown", "quote"], same),
];

pub(crate) fn provider(id: &str) -> Option<&'static Provider> {
    PROVIDERS.iter().find(|provider| provider.id == id)
}

fn host(url: &Url) -> String {
    let host = url.host_str().unwrap_or("").to_lowercase();
    let short = host.strip_prefix("www.").or(host.strip_prefix("m."));
    short.map_or(host.clone(), str::to_string)
}

/// The address someone typed or pasted, as one that can be opened.
pub(crate) fn web_address(text: &str) -> Option<Url> {
    let text = text.trim();
    if text.is_empty() || text.contains(char::is_whitespace) || text.len() > 2048 {
        return None;
    }
    let url = match Url::parse(text) {
        Ok(url) if matches!(url.scheme(), "http" | "https") => url,
        // "example.com/page" is one too; "note:thing" isn't.
        _ if text.contains('.') && !text.contains("://") && !text.starts_with("mailto:") => {
            Url::parse(&format!("https://{text}")).ok()?
        }
        _ => return None,
    };
    let safe = url.username().is_empty() && url.password().is_none();
    let real = url.host_str().is_some_and(|host| host.contains('.') || host == "localhost");
    (safe && real).then_some(url)
}

pub(crate) fn provider_of(url: &Url) -> Option<&'static Provider> {
    let host = host(url);
    let on = |provider: &&Provider| {
        provider.hosts.contains(&host.as_str())
            || provider.suffixes.iter().any(|suffix| host.ends_with(suffix))
    };
    let by_path = PROVIDERS
        .iter()
        .filter(on)
        .find(|p| p.path.is_some_and(|path| url.path().starts_with(path)));
    by_path.or_else(|| PROVIDERS.iter().filter(on).find(|provider| provider.path.is_none()))
}

/// Somewhere on the internet, not on this computer or the network it's on, and with no password in
/// the address.
fn is_public(url: &Url) -> bool {
    let name = match url.host() {
        Some(url::Host::Domain(name)) => name.trim_end_matches('.').to_lowercase(),
        _ => return false,
    };
    let inside = ["localhost", "local", "internal", "lan", "home", "test"];
    url.username().is_empty()
        && url.password().is_none()
        && name.contains('.')
        && !inside.contains(&name.rsplit('.').next().unwrap_or(""))
}

/// The address to load for a link, or nothing if it can't be shown in a page.
pub(crate) fn source(url: &Url) -> Option<String> {
    if !is_public(url) {
        return None;
    }
    let mut url = url.clone();
    if url.scheme() == "http" {
        url.set_scheme("https").ok()?;
    }
    match provider_of(&url) {
        Some(provider) => (provider.embed)(&url),
        None => same(&url),
    }
}

pub(crate) fn height(url: &str, provider_id: &str) -> f32 {
    let found = provider(provider_id).or_else(|| provider_of(&Url::parse(url).ok()?));
    match found.map(|provider| provider.id) {
        Some("spotify") if url.contains("/track/") || url.contains("/episode/") => 152.,
        Some("soundcloud") if url.contains("/sets/") => 450.,
        Some("appleMusic") if url.contains("?i=") || url.contains("&i=") => 175.,
        Some("appleMusic") if url.contains("/song/") => 175.,
        _ => found.map_or(420., |provider| provider.height),
    }
}

/// `example.com/page`, without what nobody reads.
pub(crate) fn link_label(address: &str) -> String {
    match Url::parse(address) {
        Ok(url) => {
            let path = url.path().strip_suffix('/').unwrap_or(url.path());
            format!("{}{path}", host(&url))
        }
        Err(_) => address.to_string(),
    }
}

pub(crate) fn link_host(address: &str) -> String {
    Url::parse(address).map_or_else(|_| address.to_string(), |url| host(&url))
}

fn parts(url: &Url) -> Vec<&str> {
    url.path().split('/').filter(|part| !part.is_empty()).collect()
}

fn param(url: &Url, name: &str) -> Option<String> {
    let found = url.query_pairs().find(|(key, _)| key == name)?.1.into_owned();
    (!found.is_empty()).then_some(found)
}

fn is_name(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

fn same(url: &Url) -> Option<String> {
    Some(url.to_string())
}

fn with(url: &Url, params: &[(&str, &str)]) -> Option<String> {
    let mut next = url.clone();
    for (key, value) in params.iter().filter(|(key, _)| param(url, key).is_none()) {
        next.query_pairs_mut().append_pair(key, value);
    }
    same(&next)
}

fn build(base: &str, params: &[(&str, String)]) -> Option<String> {
    let mut url = Url::parse(base).ok()?;
    if !params.is_empty() {
        url.query_pairs_mut().extend_pairs(params);
    }
    same(&url)
}

/// `90`, `90s`, `1h2m3s`.
fn seconds(text: &str) -> Option<u32> {
    if let Ok(plain) = text.parse() {
        return Some(plain);
    }
    let (mut total, mut digits) = (0, String::new());
    for c in text.chars() {
        let each = match c {
            '0'..='9' => {
                digits.push(c);
                continue;
            }
            'h' => 3600,
            'm' => 60,
            's' => 1,
            _ => return None,
        };
        total += digits.parse::<u32>().ok()?.checked_mul(each)?;
        digits.clear();
    }
    digits.is_empty().then_some(total)
}

fn youtube(url: &Url) -> Option<String> {
    let parts = parts(url);
    let first = parts.first().copied().unwrap_or("");
    let list = param(url, "list");
    let id = if host(url) == "youtu.be" {
        Some(first.to_string())
    } else if matches!(first, "embed" | "shorts" | "live" | "v") {
        parts.get(1).map(|id| id.to_string())
    } else {
        param(url, "v")
    };
    let mut params = Vec::new();
    let start = param(url, "t").or_else(|| param(url, "start"));
    if let Some(start) = start.and_then(|t| seconds(&t)).filter(|start| *start > 0) {
        params.push(("start", start.to_string()));
    }
    let whole_list = id.as_deref() == Some("videoseries") || (id.is_none() && first == "playlist");
    let id = if whole_list { "videoseries".to_string() } else { id.filter(|id| is_name(id))? };
    match list {
        Some(list) => params.push(("list", list)),
        None if whole_list => return None,
        None => {}
    }
    build(&format!("https://www.youtube.com/embed/{id}"), &params)
}

fn vimeo(url: &Url) -> Option<String> {
    if host(url) == "player.vimeo.com" {
        return same(url);
    }
    let parts = parts(url);
    let at = parts.iter().position(|part| part.bytes().all(|b| b.is_ascii_digit()))?;
    let hash = parts.get(at + 1).filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()));
    let params: Vec<_> = hash.map(|hash| ("h", hash.to_string())).into_iter().collect();
    build(&format!("https://player.vimeo.com/video/{}", parts[at]), &params)
}

fn google_file(kind: &str, url: &Url) -> Option<String> {
    let slides = kind == "presentation";
    match parts(url).as_slice() {
        [first, "d", "e", id, ..] if *first == kind => {
            let end = if slides {
                "embed?start=false&loop=false"
            } else {
                "pubhtml?widget=true&headers=false"
            };
            Some(format!("https://docs.google.com/{kind}/d/e/{id}/{end}"))
        }
        [first, "d", id, ..] if *first == kind => {
            let end = if slides { "embed?start=false&loop=false" } else { "preview" };
            Some(format!("https://docs.google.com/{kind}/d/{id}/{end}"))
        }
        _ => None,
    }
}

fn drive(url: &Url) -> Option<String> {
    let parts = parts(url);
    if host(url) == "docs.google.com" {
        return if parts.first() == Some(&"forms") {
            with(url, &[("embedded", "true")])
        } else {
            same(url)
        };
    }
    if let ["file", "d", id, ..] = parts.as_slice() {
        return Some(format!("https://drive.google.com/file/d/{id}/preview"));
    }
    if parts.first() == Some(&"drive")
        && let Some(at) = parts.iter().position(|part| *part == "folders")
        && let Some(id) = parts.get(at + 1)
    {
        return Some(format!("https://drive.google.com/embeddedfolderview?id={id}#grid"));
    }
    let id = param(url, "id").filter(|id| is_name(id))?;
    Some(format!("https://drive.google.com/file/d/{id}/preview"))
}

fn calendar(url: &Url) -> Option<String> {
    if url.path().starts_with("/calendar/embed") {
        return same(url);
    }
    let shared = |cid: String| {
        use base64::Engine;
        let plain = cid.replace('-', "+").replace('_', "/");
        let bytes = base64::engine::general_purpose::STANDARD_NO_PAD
            .decode(plain.trim_end_matches('='))
            .ok();
        bytes.and_then(|bytes| String::from_utf8(bytes).ok()).unwrap_or(cid)
    };
    let src = param(url, "src").or_else(|| param(url, "cid").map(shared))?;
    build("https://calendar.google.com/calendar/embed", &[("src", src)])
}

fn spotify(url: &Url) -> Option<String> {
    let parts: Vec<_> = parts(url).into_iter().filter(|p| !p.starts_with("intl-")).collect();
    match parts.as_slice() {
        ["embed", ..] => same(url),
        [kind @ ("track" | "album" | "playlist" | "episode" | "show" | "artist"), id, ..] => {
            Some(format!("https://open.spotify.com/embed/{kind}/{id}"))
        }
        _ => None,
    }
}

fn loom(url: &Url) -> Option<String> {
    match parts(url).as_slice() {
        ["embed", ..] => same(url),
        ["share", id, ..] => Some(format!("https://www.loom.com/embed/{id}")),
        _ => None,
    }
}

fn figma(url: &Url) -> Option<String> {
    if url.path().starts_with("/embed") {
        return same(url);
    }
    build(
        "https://www.figma.com/embed",
        &[("embed_host", "easel".into()), ("url", url.to_string())],
    )
}

fn maps(url: &Url) -> Option<String> {
    let path = url.path();
    if path.starts_with("/maps/embed") {
        let query = url.query().map(|query| format!("?{query}")).unwrap_or_default();
        return Some(format!("https://www.google.com{path}{query}"));
    }
    let parts = parts(url);
    let place = match parts.as_slice() {
        ["maps", "place" | "search", name, ..] => {
            let name = name.replace('+', "%20");
            let pair = format!("q={name}");
            url::form_urlencoded::parse(pair.as_bytes()).next().map(|(_, name)| name.into_owned())
        }
        _ => None,
    };
    let at = parts.iter().find_map(|part| part.strip_prefix('@'));
    let mut numbers = at.unwrap_or("").split(',');
    let near = numbers
        .next()
        .zip(numbers.next())
        .filter(|(a, b)| a.parse::<f64>().is_ok() && b.parse::<f64>().is_ok());
    let zoom = near.and_then(|_| numbers.next()?.strip_suffix('z')?.parse::<f64>().ok());
    let asked = place.or_else(|| param(url, "q")).or_else(|| param(url, "query"));
    let query = asked.or_else(|| near.map(|(a, b)| format!("{a},{b}")))?;
    let mut params = vec![("q", query)];
    params.extend(zoom.map(|zoom| ("z", (zoom.round() as i64).to_string())));
    params.push(("output", "embed".into()));
    build("https://www.google.com/maps", &params)
}

fn codepen(url: &Url) -> Option<String> {
    if !url.path().contains("/pen/") {
        return same(url);
    }
    Some(format!("https://codepen.io{}", url.path().replacen("/pen/", "/embed/", 1)))
}

fn tweet(url: &Url) -> Option<String> {
    if host(url) == "platform.twitter.com" {
        return same(url);
    }
    let parts = parts(url);
    let at = parts.iter().position(|part| matches!(*part, "status" | "statuses"))?;
    let id: String = parts.get(at + 1)?.chars().take_while(char::is_ascii_digit).collect();
    (!id.is_empty()).then(|| format!("https://platform.twitter.com/embed/Tweet.html?id={id}"))
}

fn miro(url: &Url) -> Option<String> {
    match parts(url).as_slice() {
        ["app", "board" | "live-embed", id, ..] => {
            Some(format!("https://miro.com/app/live-embed/{id}/"))
        }
        _ => None,
    }
}

fn soundcloud(url: &Url) -> Option<String> {
    if host(url) == "w.soundcloud.com" {
        return same(url);
    }
    build("https://w.soundcloud.com/player/", &[("url", url.to_string())])
}

fn whimsical(url: &Url) -> Option<String> {
    let parts = parts(url);
    if parts.first() == Some(&"embed") {
        return same(url);
    }
    let id = parts.last()?.rsplit('-').next()?;
    Some(format!("https://whimsical.com/embed/{id}"))
}

fn abstract_share(url: &Url) -> Option<String> {
    let parts = parts(url);
    if host(url) == "share.goabstract.com" {
        return Some(format!("https://app.abstract.com/embed/{}", parts.first().unwrap_or(&"")));
    }
    match parts.as_slice() {
        ["share", id, ..] => Some(format!("https://app.abstract.com/embed/{id}")),
        _ => same(url),
    }
}

fn tally(url: &Url) -> Option<String> {
    match parts(url).as_slice() {
        ["r" | "embed", id, ..] => Some(format!(
            "https://tally.so/embed/{id}?alignLeft=1&hideTitle=0&transparentBackground=1&dynamicHeight=1"
        )),
        _ => None,
    }
}

fn apple_music(url: &Url) -> Option<String> {
    let query = url.query().map(|query| format!("?{query}")).unwrap_or_default();
    Some(format!("https://embed.music.apple.com{}{query}", url.path()))
}

fn lucid(url: &Url) -> Option<String> {
    match parts(url).as_slice() {
        ["lucidchart", id, ..] => Some(format!("https://lucid.app/documents/embedded/{id}")),
        _ => same(url),
    }
}

fn airtable(url: &Url) -> Option<String> {
    if url.path().starts_with("/embed/") {
        return same(url);
    }
    let query = url.query().map(|query| format!("?{query}")).unwrap_or_default();
    Some(format!("https://airtable.com/embed{}{query}", url.path()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeds_what_the_web_app_embeds() {
        for (link, want) in [
            (
                "https://www.youtube.com/watch?v=abc_123&t=1m5s",
                "https://www.youtube.com/embed/abc_123?start=65",
            ),
            ("https://youtu.be/abc?list=PL1", "https://www.youtube.com/embed/abc?list=PL1"),
            (
                "https://www.youtube.com/playlist?list=PL1",
                "https://www.youtube.com/embed/videoseries?list=PL1",
            ),
            ("https://vimeo.com/12345/ab12", "https://player.vimeo.com/video/12345?h=ab12"),
            (
                "https://www.figma.com/file/x",
                "https://www.figma.com/embed?embed_host=easel&url=https%3A%2F%2Fwww.figma.com%2Ffile%2Fx",
            ),
            (
                "https://docs.google.com/document/d/ID/edit",
                "https://docs.google.com/document/d/ID/preview",
            ),
            (
                "https://docs.google.com/presentation/d/ID/edit",
                "https://docs.google.com/presentation/d/ID/embed?start=false&loop=false",
            ),
            (
                "https://drive.google.com/drive/folders/F",
                "https://drive.google.com/embeddedfolderview?id=F#grid",
            ),
            (
                "https://calendar.google.com/calendar/u/0?cid=YUBiLmM",
                "https://calendar.google.com/calendar/embed?src=a%40b.c",
            ),
            (
                "https://www.google.com/maps/place/Big+Ben/@51.5,-0.12,17z",
                "https://www.google.com/maps?q=Big+Ben&z=17&output=embed",
            ),
            (
                "https://open.spotify.com/intl-de/track/T?si=1",
                "https://open.spotify.com/embed/track/T",
            ),
            (
                "https://x.com/a/status/123?s=20",
                "https://platform.twitter.com/embed/Tweet.html?id=123",
            ),
            ("http://example.com/page", "https://example.com/page"),
        ] {
            assert_eq!(source(&Url::parse(link).unwrap()).as_deref(), Some(want), "{link}");
        }
        for link in
            ["https://gist.github.com/a/abcde", "https://loom.com/", "https://x.com/someone"]
        {
            assert_eq!(source(&Url::parse(link).unwrap()), None, "{link}");
        }
    }

    #[test]
    fn reads_addresses() {
        assert_eq!(web_address(" example.com/a ").unwrap().as_str(), "https://example.com/a");
        assert!(
            web_address("just words").is_none() && web_address("javascript:alert(1)").is_none()
        );
        assert!(web_address("hello").is_none() && web_address("mailto:a@b.c").is_none());
        assert_eq!(link_label("https://www.example.com/a/"), "example.com/a");
        assert_eq!(height("https://open.spotify.com/track/T", ""), 152.);
        assert_eq!(height("https://example.com", ""), 420.);
    }
}
