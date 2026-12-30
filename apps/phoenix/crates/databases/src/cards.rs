//! A row drawn as a card, for boards and galleries.

use crate::cells::{self, Within};
use crate::data::Data;
use crate::value::Shown;
use gpui_kit::base::input::{self, Input, InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, AvailableSpace, BoxShadow, Context, Div, Entity, FontWeight,
    InteractiveElement, IntoElement, ObjectFit, ParentElement, Render, SharedString, Styled,
    StyledImage, Subscription, Window, div, img, prelude::FluentBuilder, px, size,
};
use phoenix_model::database::{Id, Property, Row, View};
use phoenix_model::{Cover, PageIcon};
use phoenix_ui::{ActiveTheme, Images, cover_gradient, page_icon};
use std::collections::HashMap;
use std::rc::Rc;

use crate::surface::Surface;

/// What goes along the top of a card.
#[derive(Clone, Debug, PartialEq)]
enum Picture {
    None,
    /// Where to fetch it.
    At(SharedString),
    Gradient(SharedString),
    /// A gallery's card without one shows its icon there instead.
    Blank,
}

/// How a view wants its cards.
#[derive(Clone, Debug, PartialEq)]
pub struct Look {
    pub width: f32,
    /// The page's own cover, or else the first file in a property.
    cover: bool,
    preview: String,
    picture: f32,
    fit: bool,
    icons: bool,
    blank: bool,
}

impl Look {
    pub fn board(view: &View, width: f32) -> Self {
        let large = view.text("cardSize") == Some("large");
        let preview = view.text("cardPreview").unwrap_or("none");
        Self {
            width,
            cover: matches!(preview, "none" | "cover"),
            preview: preview.into(),
            picture: if large { 180. } else { 120. },
            fit: view.flag("fitImage").unwrap_or(false),
            icons: view.flag("pageIcons").unwrap_or(true),
            blank: false,
        }
    }

    pub fn gallery(view: &View, width: f32) -> Self {
        let preview = view.text("cardPreview").unwrap_or("cover");
        Self {
            width,
            cover: preview == "cover",
            preview: preview.into(),
            picture: match view.text("cardSize") {
                Some("small") => 120.,
                Some("large") => 260.,
                _ => 180.,
            },
            fit: view.flag("fitImage").unwrap_or(false),
            icons: view.flag("pageIcons").unwrap_or(true),
            blank: preview != "none",
        }
    }
}

/// Everything a card shows, read once and kept until the rows change.
#[derive(Clone)]
pub struct Face {
    pub row: Id,
    pub title: SharedString,
    icon: Option<PageIcon>,
    picture: Picture,
    values: Rc<Vec<(SharedString, Rc<Shown>)>>,
}

impl PartialEq for Face {
    fn eq(&self, other: &Self) -> bool {
        self.row == other.row
            && self.title == other.title
            && self.icon == other.icon
            && self.picture == other.picture
            && (Rc::ptr_eq(&self.values, &other.values) || self.values == other.values)
    }
}

impl Face {
    pub fn of(data: &Data, row: &Row, properties: &[&Property], look: &Look) -> Self {
        let file = |id: &str| SharedString::from(format!("/api/files/{id}?v=medium"));
        let picture = if look.cover {
            match &row.cover {
                Some(Cover::File { file_id, .. }) => Picture::At(file(file_id)),
                // A board leaves these out, as it does on the web.
                Some(Cover::Gradient { id }) if look.blank => {
                    Picture::Gradient(SharedString::from(id.clone()))
                }
                _ => Picture::None,
            }
        } else {
            let value = row.values.get(look.preview.as_str());
            let first = value.and_then(|value| value.as_array()?.first()?.as_str());
            first.map_or(Picture::None, |id| Picture::At(file(id)))
        };
        let picture = match picture {
            Picture::None if look.blank => Picture::Blank,
            picture => picture,
        };
        let values = properties.iter().filter_map(|property| {
            let shown = data.cell(row, property);
            let always = matches!(property.kind.as_ref(), "checkbox" | "button");
            (always || !shown.is_empty())
                .then(|| (SharedString::from(property.name.clone()), shown))
        });
        Self {
            row: row.id.clone(),
            title: data.title(row),
            icon: row.icon.clone(),
            picture,
            values: Rc::new(values.collect()),
        }
    }
}

/// What's happening to a card right now.
#[derive(Clone, Default)]
pub struct Now {
    pub ticked: bool,
    /// The keyboard is on it.
    pub focused: bool,
    /// In the air.
    pub lifted: bool,
    /// Left behind while it's in the air.
    pub faded: bool,
    pub naming: Option<Entity<InputState>>,
}

/// A property's value on a card or at the end of a list's row, smaller and quieter than in a
/// table. A tick alone wouldn't say what's ticked, so its name follows.
pub fn value(
    name: &SharedString,
    shown: &Shown,
    within: Within,
    window: &mut Window,
    cx: &mut App,
) -> Div {
    let dim = cx.theme().text_secondary;
    div()
        .min_w_0()
        .min_h(px(20.))
        .flex()
        .items_center()
        .text_size(px(12.))
        .line_height(px(18.))
        .text_color(dim)
        .child(cells::cell(shown, within, window, cx))
        .when(matches!(shown, Shown::Check(_)), |this| {
            this.gap(px(6.)).child(div().min_w_0().truncate().child(name.clone()))
        })
}

fn picture(face: &Face, look: &Look, window: &mut Window, cx: &mut App) -> Option<Div> {
    // The card's own corners, as nothing clips a picture to them.
    let slot = div().w_full().h(px(look.picture)).flex_none().rounded_t(px(6.)).overflow_hidden();
    let (wash, faint) = (cx.theme().bg_hover, cx.theme().text_quaternary);
    Some(match &face.picture {
        Picture::None => return None,
        Picture::Gradient(id) => slot.child(cover_gradient(id)),
        Picture::At(address) => {
            let fit = if look.fit { ObjectFit::Contain } else { ObjectFit::Cover };
            let there = Images::get(address, window, cx);
            slot.bg(wash).children(
                there.map(|picture| img(picture).size_full().rounded_t(px(6.)).object_fit(fit)),
            )
        }
        Picture::Blank => {
            slot.bg(wash).text_color(faint).flex().items_center().justify_center().child(page_icon(
                face.icon.as_ref(),
                "FileText",
                px(28.),
            ))
        }
    })
}

pub fn card(face: &Face, look: &Look, now: &Now, window: &mut Window, cx: &mut App) -> Div {
    let theme = cx.theme();
    let empty = face.title.is_empty();
    let faint = theme.text_tertiary;
    let mut shadows: Vec<BoxShadow> = match (now.lifted, now.faded) {
        (true, _) => theme.shadow_popover.clone(),
        // It would show through the card.
        (_, true) => Vec::new(),
        _ => theme.shadow_card.clone(),
    };
    let around = if now.naming.is_some() || now.focused {
        Some((theme.accent, 1.))
    } else {
        now.ticked.then_some((theme.accent_ring, 2.))
    };
    shadows.extend(around.map(|(color, width)| BoxShadow {
        spread_radius: px(width),
        ..BoxShadow::new(px(0.), px(0.), color)
    }));
    let wash = theme.accent_bg;
    let ground = div()
        .w_full()
        .flex()
        .flex_col()
        .rounded(px(6.))
        .bg(theme.bg_primary)
        .shadow(shadows)
        .relative()
        .text_size(px(14.))
        .text_color(theme.text_primary)
        .when(now.faded, |this| this.opacity(0.4));
    let title = div()
        .flex()
        .items_start()
        .gap(px(6.))
        .line_height(px(20.))
        .children(face.icon.as_ref().filter(|_| look.icons).map(|icon| {
            div().flex_none().pt(px(2.)).child(page_icon(Some(icon), "FileText", px(16.)))
        }))
        .child(match &now.naming {
            Some(state) => div()
                .flex_1()
                .min_w_0()
                .font_weight(FontWeight::MEDIUM)
                .child(Input::new(state))
                .into_any_element(),
            None => div()
                .flex_1()
                .min_w_0()
                .font_weight(FontWeight::MEDIUM)
                .when(empty, |this| this.text_color(faint))
                .child(if empty { "Untitled".into() } else { face.title.clone() })
                .into_any_element(),
        });
    let values: Vec<Div> = face
        .values
        .iter()
        .map(|(name, shown)| value(name, shown, Within::Card, window, cx))
        .collect();
    ground
        .children(picture(face, look, window, cx))
        .child(
            div().w_full().px(px(10.)).py(px(8.)).child(title).when(!values.is_empty(), |this| {
                this.child(div().mt(px(6.)).flex().flex_col().gap(px(4.)).children(values))
            }),
        )
        .when(now.ticked, |this| this.child(div().absolute().inset_0().rounded(px(6.)).bg(wash)))
}

/// How tall each card is, measured once and again only when it changes.
#[derive(Default)]
pub struct Heights(HashMap<Id, (Face, Look, f32)>);

impl Heights {
    pub fn of(&mut self, face: &Face, look: &Look, window: &mut Window, cx: &mut App) -> f32 {
        if let Some((known, how, height)) = self.0.get(&face.row)
            && how == look
            && known == face
        {
            return *height;
        }
        let mut drawn: AnyElement =
            card(face, look, &Now::default(), window, cx).into_any_element();
        let room = size(AvailableSpace::Definite(px(look.width)), AvailableSpace::MinContent);
        let height = f32::from(drawn.layout_as_root(room, window, cx).height).ceil();
        self.0.insert(face.row.clone(), (face.clone(), look.clone(), height));
        height
    }

    pub fn known(&self, row: &Id) -> f32 {
        self.0.get(row).map_or(80., |(_, _, height)| *height)
    }

    pub fn keep(&mut self, there: impl Fn(&Id) -> bool) {
        self.0.retain(|id, _| there(id));
    }
}

/// The card that follows the pointer, exactly as it looked where it was.
pub struct Lifted {
    face: Face,
    look: Look,
}

impl Lifted {
    pub fn new(face: Face, look: Look, cx: &mut App) -> Entity<Self> {
        cx.new(|_| Self { face, look })
    }
}

impl Render for Lifted {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let now = Now { lifted: true, ..Now::default() };
        div().w(px(self.look.width)).child(card(&self.face, &self.look, &now, window, cx))
    }
}

/// A row that's just been added, waiting for its name to be typed where it is.
pub struct Naming {
    pub row: Id,
    pub state: Entity<InputState>,
    _typing: Subscription,
}

impl Surface {
    pub fn name_in_place(&mut self, id: &Id, window: &mut Window, cx: &mut Context<Self>) {
        self.end_naming(false, window, cx);
        let state = cx.new(|cx| InputState::new(window, cx).placeholder("Untitled"));
        let typing = cx.subscribe_in(&state, window, |this, _, event, window, cx| match event {
            InputEvent::PressEnter { .. } => this.end_naming(true, window, cx),
            InputEvent::Blur => this.end_naming(false, window, cx),
            _ => {}
        });
        state.update(cx, |state, cx| state.focus(window, cx));
        self.naming = Some(Naming { row: id.clone(), state, _typing: typing });
        cx.notify();
    }

    /// Whatever was typed is kept, however it ended.
    pub fn end_naming(&mut self, refocus: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(naming) = self.naming.take() else {
            return;
        };
        let text = crate::value::squeeze(&naming.state.read(cx).value());
        if !text.is_empty() {
            self.data.update(cx, |data, cx| {
                let Some(property) = data.title_property().map(|p| p.id.clone()) else {
                    return;
                };
                let value = crate::value::rich(&text);
                data.edit(vec![crate::data::Edit { row: naming.row.clone(), property, value }], cx);
            });
        }
        if refocus {
            self.board.at = Some(naming.row);
            window.focus(&self.focus, cx);
        }
        cx.notify();
    }

    pub fn is_naming(&self, row: &Id) -> Option<Entity<InputState>> {
        self.naming.as_ref().filter(|naming| naming.row == *row).map(|naming| naming.state.clone())
    }

    /// Ctrl- and Shift-click pick cards; a plain click opens one.
    pub fn press_card(
        &mut self,
        id: &Id,
        event: &gpui_kit::ClickEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let held = event.modifiers();
        let more = held.shift && !self.grid.ticked.is_empty();
        if more || held.secondary(cx) {
            if let Some(rows) = &self.data.read(cx).rows {
                self.grid.tick(id, more, rows);
            }
            window.focus(&self.focus, cx);
            return cx.notify();
        }
        self.grid.ticked.clear();
        self.open_row(id, cx);
    }

    /// Escape gives up a name's box the way Enter does.
    pub fn naming_keys<E: InteractiveElement>(&self, element: E, cx: &Context<Self>) -> E {
        if self.naming.is_none() {
            return element;
        }
        element.capture_action(cx.listener(|this, _: &input::Escape, window, cx| {
            this.end_naming(true, window, cx);
            cx.stop_propagation();
        }))
    }
}
