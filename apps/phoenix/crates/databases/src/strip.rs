//! A row's properties as a list of names and values: what's above the body of its page.

use crate::cells::{Within, cell};
use crate::data::{Data, DataEvent};
use crate::kind::property_icon;
use crate::{pickers, property};
use gpui_kit::{
    App, AppContext, ClickEvent, Context, Entity, InteractiveElement, IntoElement, ParentElement,
    Render, SharedString, StatefulInteractiveElement, Styled, Subscription, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_model::database::{Id, Property};
use phoenix_ui::{ActiveTheme, Menu, Place, Toast, icon};

/// The names' column (ui/properties-strip.tsx).
const NAMES: f32 = 180.;

pub struct Strip {
    data: Entity<Data>,
    row: Id,
    /// Showing the properties that are hidden by default.
    all: bool,
    /// Properties someone else shows, such as an email's sender.
    but: Vec<Id>,
    _subscriptions: Vec<Subscription>,
}

impl Strip {
    /// For a row of a database that's already open, such as an email in Mail.
    pub fn new(data: Entity<Data>, row: Id, cx: &mut Context<Self>) -> Self {
        let watch = cx.observe(&data, |_, _, cx| cx.notify());
        Self { data, row, all: false, but: Vec::new(), _subscriptions: vec![watch] }
    }

    /// For a row on its own page: nothing else of its database is read.
    pub fn open(database: Id, row: Id, cx: &mut Context<Self>) -> Self {
        let data = Data::open_row(database, row.clone(), cx);
        let mut this = Self::new(data.clone(), row, cx);
        this._subscriptions.push(cx.subscribe(&data, |_, _, event, cx| match event {
            DataEvent::Trouble(words) => Toast::new(words.clone()).error().show(cx),
        }));
        this
    }

    /// Leaves these out, and with nothing else to show it isn't there at all.
    pub fn without(mut self, but: Vec<Id>) -> Self {
        self.but = but;
        self
    }

    /// On screen or not.
    pub fn show(&mut self, on: bool, cx: &mut Context<Self>) {
        self.data.update(cx, |data, cx| data.show(on, cx));
    }

    fn line(
        &self,
        property: &Property,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let data = self.data.read(cx);
        let shown = data.row(&self.row).map(|row| (data.cell(row, property), data.can_change(row)));
        let (shown, can_change) = shown.unzip();
        let can_change = can_change.unwrap_or(false);
        let can_shape = data.can_shape();
        let value = shown.map(|shown| cell(&shown, Within::Field, window, cx));
        let theme = cx.theme();
        let (quiet, hover) = (theme.text_secondary, theme.bg_hover);
        let id = property.id.clone();
        let about = property.clone();

        let name = div()
            .id(SharedString::from(format!("name-{id}")))
            .w(px(NAMES))
            .h(px(28.))
            .flex_none()
            .flex()
            .items_center()
            .gap(px(6.))
            .px(px(6.))
            .rounded(px(6.))
            .text_color(quiet)
            .child(property_icon(property).size(px(15.)).color(quiet))
            .child(div().min_w_0().truncate().child(SharedString::from(property.name.clone())))
            .when(can_shape, |this| {
                this.cursor_pointer().hover(move |s| s.bg(hover)).on_click(cx.listener(
                    move |this, event: &ClickEvent, window, cx| {
                        let (data, about) = (this.data.clone(), about.clone());
                        let place = Place::at(event.position());
                        let at = place.clone();
                        Menu::show(place, window, cx, move |menu| {
                            let menu = property::entries(menu, &data, &about, at.clone());
                            property::ending(menu, &data, &about)
                        });
                    },
                ))
            });

        let value = div()
            .id(SharedString::from(format!("value-{id}")))
            .flex_1()
            .min_w_0()
            .min_h(px(28.))
            .flex()
            .items_center()
            .px(px(6.))
            .py(px(2.))
            .rounded(px(6.))
            .children(value)
            .when(can_change, |this| {
                this.cursor_pointer().hover(move |s| s.bg(hover)).on_click(cx.listener(
                    move |this, event: &ClickEvent, window, cx| {
                        let place = Place::at(event.position());
                        pickers::open(&this.data, &this.row, &id, place, None, window, cx);
                    },
                ))
            });

        div().flex().items_start().gap(px(8.)).child(name).child(value)
    }

    fn control(
        &self,
        id: &'static str,
        picture: &'static str,
        words: SharedString,
        cx: &Context<Self>,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        let theme = cx.theme();
        let (quiet, hover) = (theme.text_secondary, theme.bg_hover);
        div()
            .id(id)
            .h(px(28.))
            .flex()
            .items_center()
            .gap(px(6.))
            .px(px(6.))
            .rounded(px(6.))
            .cursor_pointer()
            .text_color(quiet)
            .hover(move |s| s.bg(hover))
            .child(icon(picture).size(px(15.)).color(quiet))
            .child(words)
    }
}

impl Render for Strip {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let data = self.data.read(cx);
        // Nothing until the row is here: an empty list of names would only jump.
        if data.row(&self.row).is_none() {
            return div();
        }
        let all: Vec<Property> = data
            .properties()
            .iter()
            .filter(|p| p.kind.as_ref() != "title" && !self.but.contains(&p.id))
            .cloned()
            .collect();
        if all.is_empty() && !self.but.is_empty() {
            return div();
        }
        let can_shape = data.can_shape();
        let hidden = all.iter().filter(|p| p.hidden_by_default).count();
        let mut lines = Vec::new();
        for property in all.iter().filter(|p| self.all || !p.hidden_by_default) {
            lines.push(self.line(property, window, cx).into_any_element());
        }

        let add = can_shape.then(|| {
            self.control("add-property", "Plus", "Add a property".into(), cx).on_click(cx.listener(
                |this, event: &ClickEvent, window, cx| {
                    property::ask_for_new(&this.data, Place::at(event.position()), window, cx);
                },
            ))
        });
        let more = (hidden > 0).then(|| {
            let (picture, words) = match (self.all, hidden) {
                (true, _) => ("ChevronDown", "Hide properties".to_string()),
                (false, 1) => ("ChevronRight", "1 more property".to_string()),
                (false, n) => ("ChevronRight", format!("{n} more properties")),
            };
            self.control("hidden-properties", picture, words.into(), cx).on_click(cx.listener(
                |this, _, _, cx| {
                    this.all = !this.all;
                    cx.notify();
                },
            ))
        });

        div()
            .flex()
            .flex_col()
            .gap(px(2.))
            .pb(px(12.))
            .text_size(px(14.))
            .line_height(px(21.))
            .children(lines)
            .child(div().flex().items_center().gap(px(8.)).mt(px(4.)).children(add).children(more))
    }
}

/// The strip for a row on its own page.
pub fn row_strip(database: Id, row: Id, cx: &mut App) -> Entity<Strip> {
    cx.new(|cx| Strip::open(database, row, cx))
}

/// The strip for a row of a database that's already open.
pub fn strip(data: Entity<Data>, row: Id, cx: &mut App) -> Entity<Strip> {
    cx.new(|cx| Strip::new(data, row, cx))
}
