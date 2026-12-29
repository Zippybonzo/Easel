use gpui_kit::base;
use gpui_kit::{App, BoxShadow, Global, Hsla, SharedString, Window, WindowAppearance, point, px};

include!(concat!(env!("OUT_DIR"), "/tokens.rs"));

/// What the person picked in Settings → Appearance.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    System,
    Light,
    Dark,
    Amoled,
    Christmas,
}

impl Mode {
    pub fn from_name(name: &str) -> Self {
        match name {
            "light" => Self::Light,
            "dark" => Self::Dark,
            "amoled" => Self::Amoled,
            "christmas" => Self::Christmas,
            _ => Self::System,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::Light => "light",
            Self::Dark => "dark",
            Self::Amoled => "amoled",
            Self::Christmas => "christmas",
        }
    }
}

/// The colours in use. Dereferences to [`Colors`]: `cx.theme().bg_hover`.
#[derive(Clone, Debug)]
pub struct Theme {
    pub mode: Mode,
    pub dark: bool,
    colors: Colors,
}

impl Global for Theme {}

impl std::ops::Deref for Theme {
    type Target = Colors;
    fn deref(&self) -> &Colors {
        &self.colors
    }
}

pub trait ActiveTheme {
    fn theme(&self) -> &Theme;
}

impl ActiveTheme for App {
    fn theme(&self) -> &Theme {
        self.global::<Theme>()
    }
}

impl Theme {
    pub(crate) fn install(mode: Mode, cx: &mut App) {
        Self::apply(mode, cx.window_appearance(), cx);
    }

    /// Changes theme everywhere at once.
    pub fn set(mode: Mode, cx: &mut App) {
        Self::apply(mode, cx.window_appearance(), cx);
        cx.refresh_windows();
    }

    /// Follows the system between light and dark. Call for each window.
    pub fn follow_system(window: &mut Window) {
        window
            .observe_window_appearance(|window, cx| {
                if cx.theme().mode == Mode::System {
                    Self::apply(Mode::System, window.appearance(), cx);
                    cx.refresh_windows();
                }
            })
            .detach();
    }

    fn apply(mode: Mode, system: WindowAppearance, cx: &mut App) {
        let system_dark = matches!(system, WindowAppearance::Dark | WindowAppearance::VibrantDark);
        let (dark, colors) = match mode {
            Mode::Light => (false, Colors::light()),
            Mode::Dark => (true, Colors::dark()),
            Mode::Amoled => (true, Colors::amoled()),
            Mode::Christmas => (true, Colors::christmas()),
            Mode::System if system_dark => (true, Colors::dark()),
            Mode::System => (false, Colors::light()),
        };
        let theme = Self { mode, dark, colors };
        theme.dress_base(cx);
        cx.set_global(theme);
    }

    /// Hands the tokens on to gpui-base, whose inputs and scrollbars read their own.
    fn dress_base(&self, cx: &mut App) {
        let thumb = self.text_quaternary;
        let base = base::Theme::global_mut(cx);
        base.tokens.colors.background = self.bg_primary;
        base.tokens.colors.foreground = self.text_primary;
        base.tokens.colors.muted_foreground = self.text_tertiary;
        base.tokens.colors.selection = self.selection;
        base.tokens.colors.ring = self.accent;
        base.scrollbar =
            base::ScrollbarTheme::new().with_mode(base::ScrollbarMode::Hover).with_styles(
                base::ScrollbarStyles::default()
                    .thumb(|s| s.bg(thumb).width(px(6.)).inset(px(2.)).radius(px(3.)))
                    .thumb_hover(|s| s.bg(self.text_tertiary)),
            );
    }

    /// A Notion-style colour name (`red`, `blue`) as text. `None` for the default.
    pub fn text_color(&self, name: &str) -> Option<Hsla> {
        (name != "default").then(|| self.named(&format!("color-text-{name}"))).flatten()
    }

    /// The same names as a background.
    pub fn background_color(&self, name: &str) -> Option<Hsla> {
        (name != "default").then(|| self.named(&format!("color-bg-{name}"))).flatten()
    }

    /// What shows that the keyboard is on a button. It's `shadow_focus` drawn inside the edge: a
    /// shadow around something see-through would fill it.
    pub fn focus_ring(&self) -> Vec<BoxShadow> {
        let ring = |width: f32, color: Hsla| BoxShadow {
            spread_radius: px(width),
            inset: true,
            ..BoxShadow::new(px(0.), px(0.), color)
        };
        vec![ring(1., self.accent), ring(3., self.accent_ring)]
    }

    pub fn sans(&self) -> SharedString {
        crate::SANS.into()
    }
}
