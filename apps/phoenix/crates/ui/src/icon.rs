use gpui_kit::{
    App, Hsla, IntoElement, Pixels, RenderOnce, SharedString, Styled, Window, px, svg,
};

/// A name in the web app's icon set (`@/ui/icons`), such as `"FileText"`.
pub type IconName = &'static str;

/// One icon in one colour. It takes the text colour around it unless told otherwise.
#[derive(IntoElement)]
pub struct Icon {
    path: SharedString,
    size: Pixels,
    color: Option<Hsla>,
}

pub fn icon(name: IconName) -> Icon {
    debug_assert!(crate::assets::UI.contains_key(name), "no icon called {name}");
    Icon { path: format!("ui/{name}").into(), size: px(16.), color: None }
}

impl Icon {
    /// An icon picked by someone from the Lucide set. `None` if this version doesn't have it.
    pub fn lucide(name: &str) -> Option<Self> {
        crate::assets::LUCIDE.contains_key(name).then(|| Self {
            path: format!("lucide/{name}").into(),
            size: px(16.),
            color: None,
        })
    }

    pub fn size(mut self, size: impl Into<Pixels>) -> Self {
        self.size = size.into();
        self
    }

    pub fn color(mut self, color: Hsla) -> Self {
        self.color = Some(color);
        self
    }
}

impl RenderOnce for Icon {
    fn render(self, window: &mut Window, _: &mut App) -> impl IntoElement {
        let color = self.color.unwrap_or_else(|| window.text_style().color);
        svg().path(self.path).size(self.size).flex_none().text_color(color)
    }
}
