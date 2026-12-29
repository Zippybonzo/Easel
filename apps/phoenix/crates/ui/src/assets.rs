use gpui_kit::{AssetSource, SharedString};
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::LazyLock;

type Icons = LazyLock<HashMap<&'static str, String>>;

/// The web app's icon set by name (`FileText`), and the picker's full Lucide set (`file-text`).
/// Both are written by scripts/build-icons.tsx.
pub(crate) static UI: Icons = LazyLock::new(|| {
    let mut icons: HashMap<_, _> =
        serde_json::from_str(include_str!("../assets/icons/ui.json")).unwrap();
    icons.insert("Easel", LOGO.to_string());
    icons
});
pub(crate) static LUCIDE: Icons =
    LazyLock::new(|| serde_json::from_str(include_str!("../assets/icons/lucide.json")).unwrap());

/// Easel's own mark (apps/web/src/lib/brand.ts).
const LOGO: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none"><g stroke="#000" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M16.35 35.2l-2.85 7.3M31.65 35.2l2.85 7.3M24 35.2v5.3"/><path d="M12.2 11.8c7.3-1.5 14.7-1.8 22.1-.9 1.3.2 2.3 1.2 2.5 2.5.8 5.8.7 11.6-.3 17.4-.2 1.3-1.3 2.3-2.6 2.5-6.9 1-13.9 1-20.8 0-1.3-.2-2.3-1.2-2.5-2.5-.9-5.5-.9-11 0-16.5.2-1.3 1.1-2.2 1.6-2.5Z"/><path d="M20.2 26.5c2.3 2.1 5.3 2.1 7.6 0"/></g><g fill="#000"><ellipse cx="19.3" cy="20.7" rx="1.9" ry="2.3"/><ellipse cx="28.7" cy="20.7" rx="1.9" ry="2.3"/></g></svg>"##;

/// Everything drawn by path, from inside the binary.
pub struct Assets;

impl AssetSource for Assets {
    fn load(&self, path: &str) -> anyhow::Result<Option<Cow<'static, [u8]>>> {
        let icon = match path.split_once('/') {
            Some(("ui", name)) => UI.get(name),
            Some(("lucide", name)) => LUCIDE.get(name),
            _ => None,
        };
        Ok(icon.map(|svg| Cow::Borrowed(svg.as_bytes())))
    }

    fn list(&self, _: &str) -> anyhow::Result<Vec<SharedString>> {
        Ok(Vec::new())
    }
}

macro_rules! font {
    ($name:literal) => {
        Cow::Borrowed(include_bytes!(concat!("../assets/fonts/", $name, ".ttf")).as_slice())
    };
}

pub(crate) fn fonts() -> Vec<Cow<'static, [u8]>> {
    vec![
        font!("Inter-Regular"),
        font!("Inter-Medium"),
        font!("Inter-SemiBold"),
        font!("Inter-Bold"),
        font!("Inter-Italic"),
        font!("Inter-BoldItalic"),
        font!("JetBrainsMono-Regular"),
        font!("JetBrainsMono-Bold"),
        font!("InterTight-SemiBold"),
        font!("InterTight-Bold"),
        font!("InlineMono-Regular"),
        font!("InlineMono-Bold"),
    ]
}
