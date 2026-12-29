//! Drawing what a cell holds, in a table, on a card, in a list, or in a field.

use crate::value::{Chip as Tag, Shown};
use gpui_kit::{
    AnyElement, App, FontWeight, Hsla, InteractiveElement, IntoElement, ParentElement, Pixels,
    SharedString, StatefulInteractiveElement, Styled, UnderlineStyle, Window, canvas, div, fill,
    img, point, prelude::FluentBuilder, px, size,
};
use gpui_kit::{Bounds, PathBuilder, StyledImage};
use phoenix_model::PageIcon;
use phoenix_model::database::{LinkedFile, LinkedPage, Person};
use phoenix_ui::{ActiveTheme, Avatar, Images, icon, page_icon};

/// What a value is drawn in, which decides its size and whether it can break onto more lines.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Within {
    Table {
        wrap: bool,
    },
    Card,
    /// At the end of a row in a list.
    List,
    /// Beside a property's name, with room for all of it.
    Field,
}

impl Within {
    fn wraps(self) -> bool {
        !matches!(self, Self::Table { wrap: false } | Self::List)
    }

    fn quiet(self) -> bool {
        matches!(self, Self::Card | Self::List)
    }
}

/// The colours people without a picture get (lib/colors.ts).
const PEOPLE: [u32; 10] = [
    0xeb5757, 0xdd6b20, 0xd9a406, 0x0f9d58, 0x0b8043, 0x2383e2, 0x6940a5, 0xad1a72, 0xc14c8a,
    0x337ea9,
];

pub fn person_color(id: &str) -> Hsla {
    let hash =
        id.encode_utf16().fold(0u32, |hash, unit| hash.wrapping_mul(31).wrapping_add(unit.into()));
    gpui_kit::rgb(PEOPLE[hash as usize % PEOPLE.len()]).into()
}

pub fn face(person: &Person, size: Pixels) -> Avatar {
    Avatar::new(SharedString::from(person.name.clone()), size)
        .picture(person.avatar_url.clone().map(SharedString::from))
        .color(person_color(&person.id))
}

/// Text on one line that ends in an ellipsis, or on as many as it needs.
fn words(text: SharedString, wrap: bool) -> gpui_kit::Div {
    let line = div().min_w_0().child(text);
    if wrap { line } else { line.truncate() }
}

/// `text` is the value's own colour and size: cards and lists are quieter than tables.
pub fn cell(shown: &Shown, within: Within, window: &mut Window, cx: &mut App) -> AnyElement {
    let wrap = within.wraps();
    let quiet = within.quiet();
    let theme = cx.theme();
    let (dim, faint, edge) = (theme.text_secondary, theme.text_tertiary, theme.text_quaternary);
    let row = || {
        let row = div().flex().items_center().gap(px(4.)).min_w_0();
        if wrap { row.flex_wrap() } else { row.overflow_hidden() }
    };
    match shown {
        Shown::Empty if within == Within::Field => {
            div().text_color(faint).child("Empty").into_any_element()
        }
        Shown::Empty => div().into_any_element(),
        Shown::Text(text) | Shown::Number(text) => words(text.clone(), wrap).into_any_element(),
        Shown::Muted(text) => words(text.clone(), wrap).text_color(dim).into_any_element(),
        Shown::Meter { text, part, color, ring } => {
            // A list has no width to give a bar.
            if within == Within::List {
                return words(text.clone(), false).into_any_element();
            }
            let fill = theme.text_color(color).unwrap_or(theme.text_secondary);
            let track = theme.bg_active;
            div()
                .flex_1()
                .min_w_0()
                .w_full()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(if *ring { ring_of(*part, fill, track) } else { bar(*part, fill, track) })
                .child(
                    div()
                        .flex_none()
                        .text_size(px(12.))
                        .line_height(px(18.))
                        .text_color(dim)
                        .child(text.clone()),
                )
                .into_any_element()
        }
        Shown::Chips { chips, status } => {
            row().children(chips.iter().map(|tag| chip(tag, *status, cx))).into_any_element()
        }
        Shown::Check(on) => check(*on, cx).into_any_element(),
        Shown::People(people) if matches!(within, Within::Table { .. }) => row()
            .children(people.iter().map(|person| {
                div()
                    .flex_none()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .pr(px(4.))
                    .child(face(person, px(20.)))
                    .child(SharedString::from(person.name.clone()))
            }))
            .into_any_element(),
        Shown::People(people) => {
            let pill = theme.bg_hover;
            row()
                .children(people.iter().map(|person| {
                    div()
                        .flex_none()
                        .flex()
                        .items_center()
                        .gap(px(4.))
                        .h(px(22.))
                        .pl(px(2.))
                        .pr(px(6.))
                        .rounded_full()
                        .bg(pill)
                        .text_size(px(12.))
                        .child(face(person, px(16.)))
                        .child(SharedString::from(person.name.clone()))
                }))
                .into_any_element()
        }
        Shown::Pages(pages) => {
            row().children(pages.iter().map(|page| page_pill(page, cx))).into_any_element()
        }
        Shown::Files(files) => {
            let drawn: Vec<_> = files.iter().map(|file| file_pill(file, window, cx)).collect();
            row().children(drawn).into_any_element()
        }
        Shown::Link { text, address } => {
            let line = words(text.clone(), wrap).map(|this| underlined(this, edge));
            // On a card the whole card is the button.
            match address.clone().filter(|_| !quiet) {
                Some(address) => line
                    .id(text.clone())
                    .cursor_pointer()
                    .on_mouse_down(gpui_kit::MouseButton::Left, |_, _, cx| cx.stop_propagation())
                    .on_click(move |_, _, cx| {
                        cx.stop_propagation();
                        cx.open_url(&address);
                    })
                    .into_any_element(),
                None => line.into_any_element(),
            }
        }
        Shown::Place(name) => div()
            .flex()
            .items_center()
            .gap(px(4.))
            .min_w_0()
            .child(icon("MapPin").size(px(14.)).color(faint))
            .child(words(name.clone(), wrap))
            .into_any_element(),
        Shown::Button(label) => button_face(label, cx).into_any_element(),
        Shown::Verified { by, expired } => {
            let (name, color) = if *expired {
                ("Verification expired", theme.text_tertiary)
            } else {
                ("Verified", theme.accent_text)
            };
            let mark = if *expired { "CircleDashed" } else { "BadgeCheck" };
            div()
                .flex()
                .items_center()
                .gap(px(4.))
                .min_w_0()
                .child(icon(mark).size(px(14.)).color(color))
                .child(words(name.into(), wrap))
                .children(by.as_ref().map(|person| face(person, px(16.))))
                .into_any_element()
        }
    }
}

fn underlined<E: Styled>(mut element: E, color: Hsla) -> E {
    element.style().text.underline =
        Some(UnderlineStyle { thickness: px(1.), color: Some(color), wavy: false });
    element
}

/// A tag, or a status with its dot. Drawn here rather than with `phoenix_ui::Chip` because a table
/// has hundreds: this is two boxes and no closures.
pub fn chip(tag: &Tag, status: bool, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    div()
        .flex_none()
        .max_w_full()
        .flex()
        .items_center()
        .h(px(20.))
        .line_height(px(18.))
        .bg(theme.chip_color(&tag.color))
        .text_color(theme.text_primary)
        .map(|this| {
            if status {
                this.rounded_full().px(px(8.)).gap(px(6.)).text_size(px(13.)).child(
                    div().size(px(8.)).flex_none().rounded_full().bg(theme.dot_color(&tag.color)),
                )
            } else {
                this.rounded(px(4.)).px(px(6.)).text_size(px(12.))
            }
        })
        .child(div().min_w_0().truncate().child(tag.name.clone()))
}

pub fn check(on: bool, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    div().size(px(16.)).flex_none().flex().items_center().justify_center().rounded(px(3.)).map(
        |this| {
            if on {
                this.bg(theme.accent).child(icon("Check").size(px(12.)).color(Hsla::white()))
            } else {
                this.border_1().border_color(theme.border_strong).bg(theme.bg_primary)
            }
        },
    )
}

pub fn button_face(label: &SharedString, cx: &App) -> gpui_kit::Div {
    let theme = cx.theme();
    div()
        .h(px(24.))
        .flex_none()
        .max_w_full()
        .flex()
        .items_center()
        .px(px(8.))
        .rounded(px(6.))
        .border_1()
        .border_color(theme.border_strong)
        .bg(theme.bg_primary)
        .text_size(px(12.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(theme.text_primary)
        .child(div().min_w_0().truncate().child(label.clone()))
}

fn page_pill(page: &LinkedPage, cx: &App) -> impl IntoElement + use<> {
    let theme = cx.theme();
    let title: SharedString = if page.title.is_empty() {
        "Untitled".into()
    } else {
        SharedString::from(page.title.clone())
    };
    div()
        .flex_none()
        .max_w(px(180.))
        .flex()
        .items_center()
        .gap(px(4.))
        .h(px(20.))
        .px(px(4.))
        .rounded(px(4.))
        .bg(theme.bg_hover)
        .text_size(px(12.))
        .child(page_icon(page.icon.as_ref(), "FileText", px(14.)))
        .child(underlined(div().min_w_0().truncate().child(title), theme.text_quaternary))
}

fn file_pill(file: &LinkedFile, window: &mut Window, cx: &mut App) -> impl IntoElement + use<> {
    let picture = file
        .mime
        .starts_with("image/")
        .then(|| {
            let address = SharedString::from(format!("/api/files/{}?v=thumb", file.id));
            Images::get(&address, window, cx)
        })
        .flatten();
    let theme = cx.theme();
    let has_picture = picture.is_some();
    div()
        .flex_none()
        .flex()
        .items_center()
        .gap(px(4.))
        .children(picture.map(|picture| {
            img(picture).size(px(20.)).rounded(px(3.)).object_fit(gpui_kit::ObjectFit::Cover)
        }))
        .when(!has_picture, |this| {
            this.h(px(20.))
                .px(px(4.))
                .rounded(px(4.))
                .bg(theme.bg_hover)
                .child(icon("File").size(px(14.)).color(theme.text_tertiary))
                .child(
                    div()
                        .max_w(px(120.))
                        .truncate()
                        .text_size(px(12.))
                        .child(SharedString::from(file.name.clone())),
                )
        })
}

fn bar(part: f32, color: Hsla, track: Hsla) -> AnyElement {
    canvas(
        |_, _, _| {},
        move |bounds, (), window, _| {
            let radius = bounds.size.height / 2.;
            window.paint_quad(fill(bounds, track).corner_radii(radius));
            if part > 0. {
                let full = Bounds::new(
                    bounds.origin,
                    size((bounds.size.width * part).max(bounds.size.height), bounds.size.height),
                );
                window.paint_quad(fill(full, color).corner_radii(radius));
            }
        },
    )
    .flex_1()
    .min_w(px(24.))
    .h(px(6.))
    .into_any_element()
}

/// A ring that fills clockwise from the top.
fn ring_of(part: f32, color: Hsla, track: Hsla) -> AnyElement {
    canvas(
        |_, _, _| {},
        move |bounds, (), window, _| {
            let mut draw = |part: f32, color: Hsla| {
                let (center, radius) = (bounds.center(), 7.);
                let steps = (part * 48.).ceil().max(1.) as usize;
                let mut path = PathBuilder::stroke(px(2.5));
                for step in 0..=steps {
                    let turn = part * step as f32 / steps as f32 * std::f32::consts::TAU;
                    let at = center + point(px(radius * turn.sin()), px(-radius * turn.cos()));
                    if step == 0 { path.move_to(at) } else { path.line_to(at) }
                }
                if let Ok(path) = path.build() {
                    window.paint_path(path, color);
                }
            };
            draw(1., track);
            if part > 0. {
                draw(part, color);
            }
        },
    )
    .size(px(18.))
    .flex_none()
    .into_any_element()
}

/// A row's own icon and name.
pub fn title(
    picture: Option<&PageIcon>,
    text: SharedString,
    with_icon: bool,
    wrap: bool,
    cx: &App,
) -> gpui_kit::Div {
    let empty = text.is_empty();
    let faint = cx.theme().text_tertiary;
    div()
        .flex()
        .min_w_0()
        .items_center()
        .gap(px(6.))
        .when(with_icon, |this| this.child(page_icon(picture, "FileText", px(16.))))
        .child(
            words(if empty { "Untitled".into() } else { text }, wrap)
                .font_weight(FontWeight::MEDIUM)
                .when(empty, |this| this.text_color(faint)),
        )
}

/// How tall a cell's content is when it can take as many lines as it needs.
pub fn measure(shown: &Shown, bold: bool, width: f32, window: &Window) -> f32 {
    const LINE: f32 = 21.;
    let lines = |text: &SharedString| {
        let weight = if bold { FontWeight::MEDIUM } else { FontWeight::NORMAL };
        let run = gpui_kit::TextRun {
            len: text.len(),
            font: gpui_kit::Font { weight, ..gpui_kit::font(phoenix_ui::SANS) },
            color: Hsla::default(),
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        let shaped =
            window.text_system().shape_text(text.clone(), px(14.), &[run], Some(px(width)), None);
        let count = shaped.map_or(1, |lines| {
            lines.iter().map(|line| line.wrap_boundaries().len() + 1).sum::<usize>()
        });
        count as f32 * LINE
    };
    let long = |text: &str, size: f32| {
        self::width(&SharedString::from(text.to_string()), size, FontWeight::NORMAL, window)
    };
    // Pills one after another, onto a new line when the next doesn't fit.
    let flow = |widths: Vec<f32>, tall: f32| {
        let (mut rows, mut at) = (1, 0.);
        for pill in widths {
            if at > 0. && at + pill > width {
                rows += 1;
                at = 0.;
            }
            at += pill + 4.;
        }
        rows as f32 * (tall + 4.) - 4.
    };
    match shown {
        Shown::Text(text) | Shown::Muted(text) | Shown::Link { text, .. } | Shown::Place(text) => {
            lines(text)
        }
        Shown::Chips { chips, status } => {
            let around = if *status { 28. } else { 12. };
            flow(chips.iter().map(|c| long(&c.name, 13.) + around).collect(), 20.)
        }
        Shown::People(people) => {
            flow(people.iter().map(|p| long(&p.name, 14.) + 30.).collect(), 22.)
        }
        Shown::Pages(pages) => flow(pages.iter().map(|p| long(&p.title, 14.) + 26.).collect(), 22.),
        Shown::Files(files) => flow(files.iter().map(|_| 60.).collect(), 24.),
        _ => LINE,
    }
}

/// How wide some words are on one line.
pub fn width(text: &SharedString, size: f32, weight: FontWeight, window: &Window) -> f32 {
    let text = SharedString::from(text.replace('\n', " "));
    let run = gpui_kit::TextRun {
        len: text.len(),
        font: gpui_kit::Font { weight, ..gpui_kit::font(phoenix_ui::SANS) },
        color: Hsla::default(),
        background_color: None,
        underline: None,
        strikethrough: None,
    };
    f32::from(window.text_system().shape_line(text, px(size), &[run], None).width())
}

/// How wide a cell would be with room for all of it.
pub fn natural_width(shown: &Shown, title: bool, window: &Window) -> f32 {
    let words = |text: &SharedString| width(text, 14., FontWeight::NORMAL, window);
    let pills = |each: Vec<f32>| each.iter().sum::<f32>() + 4. * each.len().max(1) as f32 - 4.;
    match shown {
        Shown::Text(text) if title => width(text, 14., FontWeight::MEDIUM, window) + 22.,
        Shown::Text(text) | Shown::Muted(text) | Shown::Number(text) => words(text),
        Shown::Link { text, .. } | Shown::Place(text) => words(text) + 18.,
        Shown::Button(text) => words(text) + 24.,
        Shown::Chips { chips, status } => {
            let around = if *status { 28. } else { 12. };
            let wide = |name| width(name, 13., FontWeight::NORMAL, window) + around;
            pills(chips.iter().map(|chip| wide(&chip.name)).collect())
        }
        Shown::People(people) => {
            pills(people.iter().map(|p| words(&SharedString::from(p.name.clone())) + 30.).collect())
        }
        Shown::Pages(pages) => {
            pills(pages.iter().map(|p| words(&SharedString::from(p.title.clone())) + 26.).collect())
        }
        Shown::Files(files) => pills(files.iter().map(|_| 60.).collect()),
        Shown::Meter { .. } => 160.,
        Shown::Verified { .. } => 150.,
        Shown::Empty | Shown::Check(_) => 24.,
    }
}
