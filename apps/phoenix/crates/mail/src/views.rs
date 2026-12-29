//! Making, naming and removing the views in the sidebar.

use crate::desk::Desk;
use crate::line::Folder;
use crate::parts::{parse_icon, write_icon};
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, ParentElement, Render, Role, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Window, div, px,
};
use phoenix_core::{Route, open_in_browser};
use phoenix_model::PageIcon;
use phoenix_model::database::{Id, View};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Confirm, DialogFrame, IconPicked, IconPicker, MarksSpot, Menu,
    Place, Spot, TextInput, Toast, open_dialog, open_popover, page_icon,
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
struct Made {
    view: View,
}

/// What can be done to a view: the same from its row and from the title above the list.
pub fn menu(desk: &Entity<Desk>, view: &View, cx: &App) -> impl FnOnce(Menu) -> Menu + use<> {
    let folder = Folder::of(view);
    let only = desk.read(cx).views(cx).len() <= 1;
    let database = desk.read(cx).data.as_ref().map(|data| data.read(cx).id.clone());
    let (rename, copy, delete) = (desk.clone(), desk.clone(), desk.clone());
    let (id, name) = (view.id.clone(), view.name.clone());
    move |menu: Menu| {
        menu.width(px(220.))
            .item("Pencil", "Rename", {
                let id = id.clone();
                move |window, cx| edit(&rename, &id, window, cx)
            })
            .item("Copy", "Duplicate", {
                let id = id.clone();
                move |_, cx| duplicate(&copy, &id, cx)
            })
            .item("Database", "Open as database", {
                let id = id.clone();
                move |_, cx| {
                    if let Some(database) = &database {
                        open_in_browser(&Route::Page(format!("{database}?v={id}").into()), cx);
                    }
                }
            })
            .when(folder.is_none_or(|folder| folder == Folder::Inbox), |menu| {
                menu.rule()
                    .item("Trash2", "Delete view", move |window, cx| {
                        remove(&delete, &id, &name, window, cx);
                    })
                    .danger()
                    .disabled(only || folder.is_some())
            })
    }
}

fn duplicate(desk: &Entity<Desk>, id: &Id, cx: &mut App) {
    let Some(data) = desk.read(cx).data.clone() else {
        return;
    };
    let (desk, path) = (desk.clone(), format!("/api/views/{id}/duplicate"));
    data.update(cx, |data, cx| {
        let wrong = "Couldn’t duplicate the view";
        data.ask(Method::POST, &path, &json!({}), wrong, cx, move |data, made: Made, cx| {
            let (id, options) = (made.view.id.clone(), made.view.options.clone());
            data.database.views.push(made.view);
            // A copy of a folder is an ordinary view of the member's own.
            if options.get("mailFolder").is_some_and(Value::is_string) {
                data.change_a_view(&id, json!({ "options": { "mailFolder": null } }), cx);
            }
            cx.defer(move |cx| desk.update(cx, |desk, cx| desk.go_to_view(&id, cx)));
        });
    });
}

fn remove(desk: &Entity<Desk>, id: &Id, name: &str, window: &mut Window, cx: &mut App) {
    let (desk, id) = (desk.clone(), id.clone());
    Confirm::new(format!("Delete the view “{name}”?"))
        .detail("The emails stay where they are; only this way of looking at them goes.")
        .action("Delete view")
        .ask(window, cx, move |_, cx| {
            desk.update(cx, |desk, cx| {
                if desk.view(cx).is_some_and(|view| view.id == id) {
                    desk.go_to_folder(Folder::Inbox, cx);
                }
                if let Some(data) = &desk.data {
                    data.update(cx, |data, cx| data.delete_view(&id, cx));
                }
            });
        });
}

/// A new view starts in the Inbox's shape, and asks for its name.
pub fn add(desk: &Entity<Desk>, window: &mut Window, cx: &mut App) {
    let this = desk.read(cx);
    let (Some(data), Some(boot)) = (this.data.clone(), this.boot(cx)) else {
        return;
    };
    let Some(info) = &boot.database else {
        return;
    };
    let inbox = this.views(cx).iter().find(|view| Folder::of(view) == Some(Folder::Inbox));
    let sorts = json!([{ "property": info.props.date, "direction": "desc" }]);
    let start = json!({
        "name": "New view",
        "icon": "🏷️",
        "filter": inbox.and_then(|view| view.filter.clone()),
        "sorts": inbox.map_or(sorts, |view| json!(view.sorts)),
        "visibleProperties": inbox.and_then(|view| view.visible_properties.clone()),
        "options": { "openAs": "side", "hideFilterBar": true },
    });
    let (desk, window) = (desk.clone(), window.window_handle());
    let path = format!("/api/databases/{}/views", info.id);
    data.update(cx, |data, cx| {
        let body = json!({ "layout": "table" });
        let wrong = "Couldn’t add a view";
        data.ask(Method::POST, &path, &body, wrong, cx, move |data, made: Made, cx| {
            let id = made.view.id.clone();
            data.database.views.push(made.view);
            data.change_a_view(&id, start, cx);
            cx.defer(move |cx| {
                let _ = window.update(cx, |_, window, cx| {
                    desk.update(cx, |desk, cx| desk.go_to_view(&id, cx));
                    edit(&desk, &id, window, cx);
                    Toast::new("New view. Name it, then filter it to what belongs here.").show(cx);
                });
            });
        });
    });
}

/// Dragged into another order. The places these views already had are shared out again, so the
/// folders between them keep theirs.
pub fn reorder(desk: &Entity<Desk>, ids: &[Id], cx: &mut App) {
    let Some(data) = desk.read(cx).data.clone() else {
        return;
    };
    let views = &data.read(cx).database.views;
    let place = |id: &Id| views.iter().find(|view| view.id == *id).map(|view| view.sort_index);
    let mut places: Vec<f64> = ids.iter().map(|id| place(id).unwrap_or_default()).collect();
    places.sort_by(f64::total_cmp);
    if places.windows(2).any(|pair| pair[0] == pair[1]) {
        places = (1..=ids.len()).map(|nth| nth as f64 * 1024.).collect();
    }
    let moved: Vec<(Id, f64)> =
        ids.iter().cloned().zip(places).filter(|(id, to)| place(id) != Some(*to)).collect();
    data.update(cx, |data, cx| {
        for (id, to) in moved {
            data.change_a_view(&id, json!({ "sortIndex": to }), cx);
        }
        data.database.views.sort_by(|a, b| a.sort_index.total_cmp(&b.sort_index));
        cx.notify();
    });
}

pub fn edit(desk: &Entity<Desk>, id: &Id, window: &mut Window, cx: &mut App) {
    let Some(view) = desk.read(cx).views(cx).iter().find(|view| view.id == *id).cloned() else {
        return;
    };
    let dialog = cx.new(|cx| Editing::new(desk.clone(), &view, window, cx));
    open_dialog(dialog, px(420.), window, cx);
}

/// Name and icon of a view.
struct Editing {
    desk: Entity<Desk>,
    id: Id,
    icon: Option<PageIcon>,
    fallback: &'static str,
    name: Entity<InputState>,
    spot: Spot,
    _typed: Subscription,
}

impl EventEmitter<DismissEvent> for Editing {}

impl Focusable for Editing {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.name.focus_handle(cx)
    }
}

impl Editing {
    fn new(desk: Entity<Desk>, view: &View, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let name = view.name.clone();
        let name = cx.new(|cx| {
            let mut state =
                InputState::new(window, cx).placeholder("View name").default_value(name);
            state.select_all(window, cx);
            state
        });
        let typed = cx.subscribe_in(&name, window, |this, _, event, _, cx| match event {
            InputEvent::PressEnter { .. } => this.save(cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        });
        Self {
            desk,
            id: view.id.clone(),
            icon: view.icon.as_deref().filter(|icon| !icon.is_empty()).map(parse_icon),
            fallback: Folder::of(view).map_or("view.table", Folder::icon),
            name,
            spot: Spot::default(),
            _typed: typed,
        }
    }

    fn typed(&self, cx: &App) -> String {
        self.name.read(cx).value().trim().chars().take(120).collect()
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        let name = self.typed(cx);
        if name.is_empty() {
            return;
        }
        let change = json!({ "name": name, "icon": self.icon.as_ref().map(write_icon) });
        if let Some(data) = self.desk.read(cx).data.clone() {
            data.update(cx, |data, cx| data.change_a_view(&self.id, change, cx));
        }
        cx.emit(DismissEvent);
    }

    fn pick_icon(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let picker = cx.new(|cx| IconPicker::new(self.icon.clone(), window, cx));
        cx.subscribe(&picker, |this, _, IconPicked(icon), cx| {
            this.icon = icon.clone();
            cx.notify();
        })
        .detach();
        open_popover(Place::below(&self.spot), picker, window, cx);
    }
}

impl Render for Editing {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let hover = theme.bg_hover;
        let empty = self.typed(cx).is_empty();
        DialogFrame::new("Rename view")
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        div()
                            .id("icon")
                            .role(Role::Button)
                            .aria_label(SharedString::from("Change icon"))
                            .size(px(36.))
                            .flex_none()
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded(px(6.))
                            .border_1()
                            .border_color(theme.border)
                            .cursor_pointer()
                            .hover(move |style| style.bg(hover))
                            .child(page_icon(self.icon.as_ref(), self.fallback, px(18.)))
                            .spot(&self.spot)
                            .on_click(
                                cx.listener(|this, _, window, cx| this.pick_icon(window, cx)),
                            ),
                    )
                    .child(div().flex_1().min_w_0().child(TextInput::new(&self.name))),
            )
            .footer(
                Button::new("cancel", "Cancel")
                    .kind(ButtonKind::Subtle)
                    .small()
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent))),
            )
            .footer(
                Button::new("save", "Save")
                    .kind(ButtonKind::Primary)
                    .small()
                    .disabled(empty)
                    .on_click(cx.listener(|this, _, _, cx| this.save(cx))),
            )
    }
}
