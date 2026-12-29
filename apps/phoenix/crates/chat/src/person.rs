//! Someone's card: their banner, picture, what they're up to, and a way to write to them.

use crate::bits::person_avatar;
use crate::rooms::Rooms;
use gpui_kit::{
    App, AppContext, AsyncApp, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    FontWeight, Global, Hsla, InteractiveElement, IntoElement, ObjectFit, ParentElement, Pixels,
    Point, Render, SharedString, Styled, StyledImage, Window, div, img, linear_color_stop,
    linear_gradient, prelude::FluentBuilder, px, rgb,
};
use phoenix_core::{now, parse_time, store};
use phoenix_model::{ChatPerson, ChatStatus, Profile};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Images, Place, SANS, Skeleton, Toast, icon, open_bare_popover,
    person_color,
};
use std::collections::HashMap;
use std::sync::Arc;

/// What the dot by someone's picture says. What they chose to say beats whether they're here.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Tone {
    Online,
    Busy,
    Away,
    Offline,
}

impl Tone {
    pub fn of(person: &ChatPerson, cx: &App) -> Self {
        match live(person.status.as_ref()).and_then(|status| status.mode.as_deref()) {
            Some("busy") => return Self::Busy,
            Some("away") => return Self::Away,
            _ => {}
        }
        let store = store(cx).read(cx);
        let online = person.id == store.user.id
            || store.others_online().any(|user| user.user_id == person.id);
        if online { Self::Online } else { Self::Offline }
    }

    pub fn color(self, cx: &App) -> Hsla {
        let theme = cx.theme();
        match self {
            Self::Online => theme.success,
            Self::Busy => theme.danger,
            Self::Away => rgb(0xe8a317).into(),
            Self::Offline => theme.text_tertiary,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Online => "Online",
            Self::Busy => "Busy",
            Self::Away => "Away",
            Self::Offline => "Offline",
        }
    }
}

/// A status that hasn't run out.
pub(crate) fn live(status: Option<&ChatStatus>) -> Option<&ChatStatus> {
    status.filter(|status| {
        status.until.as_deref().and_then(parse_time).is_none_or(|until| until > now())
    })
}

/// The emoji and the words, on one line.
pub(crate) fn status_line(status: Option<&ChatStatus>) -> Option<gpui_kit::Div> {
    let status = live(status).filter(|status| !status.is_empty())?;
    let emoji = status.emoji.clone().filter(|emoji| !emoji.is_empty());
    let text = status.text.clone().filter(|text| !text.is_empty());
    Some(
        div()
            .flex()
            .items_center()
            .gap(px(5.))
            .min_w_0()
            .children(emoji.map(|emoji| div().flex_none().child(emoji.to_string())))
            .children(text.map(|text| div().min_w_0().truncate().child(text.to_string()))),
    )
}

#[derive(Default)]
struct Known(HashMap<Arc<str>, Profile>);
impl Global for Known {}

/// Opens someone's card by the pointer.
pub(crate) fn show(
    id: &Arc<str>,
    at: Point<Pixels>,
    rooms: &Entity<Rooms>,
    window: &mut Window,
    cx: &mut App,
) {
    show_at(id, Place::at(at).gap(px(8.)), rooms, window, cx);
}

pub(crate) fn show_at(
    id: &Arc<str>,
    place: Place,
    rooms: &Entity<Rooms>,
    window: &mut Window,
    cx: &mut App,
) {
    let card = cx.new(|cx| PersonCard::new(id.clone(), rooms.clone(), cx));
    open_bare_popover(place, card, window, cx);
}

struct PersonCard {
    id: Arc<str>,
    rooms: Entity<Rooms>,
    profile: Option<Profile>,
    loading: bool,
    opening: bool,
    focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for PersonCard {}
impl Focusable for PersonCard {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl PersonCard {
    fn new(id: Arc<str>, rooms: Entity<Rooms>, cx: &mut Context<Self>) -> Self {
        let profile = cx.default_global::<Known>().0.get(&id).cloned();
        let reply = store(cx).read(cx).client.profile(&id);
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let profile = reply.await;
            let _ = this.update(cx, |this, cx| {
                this.loading = false;
                if let Ok(profile) = profile {
                    let known = &mut cx.default_global::<Known>().0;
                    known.insert(this.id.clone(), profile.clone());
                    this.profile = Some(profile);
                }
                cx.notify();
            });
        })
        .detach();
        Self { id, rooms, loading: true, profile, opening: false, focus: cx.focus_handle() }
    }

    fn message(&mut self, cx: &mut Context<Self>) {
        self.opening = true;
        cx.notify();
        let id = self.id.clone();
        let opened = self.rooms.update(cx, |rooms, cx| rooms.message_person(&id, cx));
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let opened = opened.await;
            let _ = this.update(cx, |this, cx| {
                this.opening = false;
                match opened {
                    Ok(()) => cx.emit(DismissEvent),
                    Err(error) => Toast::new(error.to_string()).error().show(cx),
                }
                cx.notify();
            });
        })
        .detach();
    }
}

/// `#rrggbb` as someone picked it.
fn hex(color: Option<&Arc<str>>) -> Option<Hsla> {
    let digits = color?.strip_prefix('#')?;
    (digits.len() == 6).then(|| u32::from_str_radix(digits, 16).ok())?.map(|c| rgb(c).into())
}

impl Render for PersonCard {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let person = self.rooms.read(cx).person(&self.id).cloned();
        let profile = self.profile.clone().unwrap_or_default();
        let name: SharedString = person
            .as_ref()
            .map_or(profile.name.clone(), |person| person.name.clone())
            .to_string()
            .into();
        let own = person_color(&self.id);
        let accent = hex(profile.accent.as_ref());
        let first = accent.unwrap_or(own.blend(Hsla::black().opacity(0.2)));
        let last = hex(profile.accent2.as_ref()).or(accent).unwrap_or(own);
        let tint = |amount: f32| accent.map(|color| color.opacity(amount));
        let body = tint(0.06).map_or(theme.bg_primary, |tint| theme.bg_primary.blend(tint));
        let status = person.as_ref().and_then(|person| person.status.as_ref());
        let status = status.or(profile.status.as_ref());
        let known = person.clone().unwrap_or_else(|| ChatPerson {
            id: self.id.clone(),
            name: profile.name.clone(),
            avatar_url: profile.avatar_url.clone(),
            ..Default::default()
        });
        let tone = Tone::of(&known, cx);
        let banner = profile.banner_url.as_ref().map(|address| address.to_string().into());
        let banner = banner.and_then(|address| Images::get(&address, window, cx));
        let mine = self.id == *self.rooms.read(cx).me();
        let role = match profile.role.as_ref() {
            "owner" => Some("Workspace owner"),
            "admin" => Some("Workspace admin"),
            "guest" => Some("Guest"),
            _ => None,
        };
        let since = profile
            .member_since
            .as_deref()
            .and_then(|at| Some(at.parse::<jiff::Timestamp>().ok()?.strftime("%b %Y").to_string()));
        let small = |words: String| {
            div()
                .truncate()
                .text_size(px(13.))
                .line_height(px(19.))
                .text_color(theme.text_secondary)
                .child(words)
        };
        let waiting = self.loading && self.profile.is_none();
        div()
            .track_focus(&self.focus)
            .w(px(300.))
            .rounded(px(12.))
            .overflow_hidden()
            .font_family(SANS)
            .text_color(theme.text_primary)
            .bg(body)
            .border_1()
            .border_color(theme.border)
            .shadow(theme.shadow_popover.clone())
            .child(
                div()
                    .h(px(92.))
                    .rounded_t(px(11.))
                    .overflow_hidden()
                    .bg(linear_gradient(
                        135.,
                        linear_color_stop(first, 0.),
                        linear_color_stop(last, 1.),
                    ))
                    .children(banner.map(|image| {
                        img(image).size_full().rounded_t(px(11.)).object_fit(ObjectFit::Cover)
                    })),
            )
            .child(
                div()
                    .px(px(16.))
                    .pb(px(16.))
                    .child(
                        div()
                            .relative()
                            .size(px(80.))
                            .mt(px(-38.))
                            .p(px(4.))
                            .rounded_full()
                            .bg(body)
                            .child(person_avatar(Some(&known), px(72.)))
                            .child(
                                div()
                                    .absolute()
                                    .right(px(3.))
                                    .bottom(px(3.))
                                    .size(px(16.))
                                    .rounded_full()
                                    .border_3()
                                    .border_color(body)
                                    .bg(tone.color(cx)),
                            ),
                    )
                    .child(
                        div()
                            .mt(px(10.))
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(
                                div()
                                    .truncate()
                                    .text_size(px(18.))
                                    .line_height(px(24.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .child(name),
                            )
                            .children(profile.pronouns.clone().map(|pronouns| {
                                div()
                                    .flex_none()
                                    .px(px(8.))
                                    .py(px(1.))
                                    .rounded_full()
                                    .bg(tint(0.14).unwrap_or(theme.bg_hover))
                                    .text_size(px(12.))
                                    .line_height(px(17.))
                                    .text_color(theme.text_secondary)
                                    .child(pronouns.to_string())
                            })),
                    )
                    .when(!profile.username.is_empty(), |this| {
                        let role = role.map(|role| format!(" · {role}")).unwrap_or_default();
                        this.child(small(format!("@{}{role}", profile.username)))
                    })
                    .when(waiting, |this| {
                        this.child(div().mt(px(6.)).child(Skeleton::new("name", px(96.), px(12.))))
                    })
                    .children(status_line(status).map(|line| {
                        div()
                            .mt(px(10.))
                            .px(px(10.))
                            .py(px(8.))
                            .rounded(px(8.))
                            .bg(tint(0.11).unwrap_or(theme.bg_hover))
                            .text_size(px(13.))
                            .line_height(px(19.))
                            .child(line)
                    }))
                    .children(profile.bio.clone().filter(|bio| !bio.is_empty()).map(|bio| {
                        div()
                            .mt(px(12.))
                            .pt(px(10.))
                            .border_t_1()
                            .border_color(theme.border)
                            .text_size(px(13.))
                            .line_height(px(19.))
                            .child(
                                div()
                                    .mb(px(3.))
                                    .text_size(px(11.))
                                    .line_height(px(16.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .text_color(theme.text_tertiary)
                                    .child("ABOUT"),
                            )
                            .child(bio.to_string())
                    }))
                    .children(since.map(|since| {
                        div()
                            .mt(px(12.))
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .text_size(px(12.5))
                            .line_height(px(18.))
                            .text_color(theme.text_tertiary)
                            .child(icon("CalendarDays").size(px(13.)).color(theme.text_tertiary))
                            .child(format!("Member since {since}"))
                    }))
                    .when(!mine, |this| {
                        this.child(
                            div().mt(px(12.)).child(
                                Button::new("message", "Message")
                                    .kind(ButtonKind::Primary)
                                    .icon("MessageSquare")
                                    .busy(self.opening)
                                    .wide()
                                    .on_click(cx.listener(|this, _, _, cx| this.message(cx))),
                            ),
                        )
                    }),
            )
    }
}
