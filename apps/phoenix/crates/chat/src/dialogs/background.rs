//! What's behind a conversation: for yourself, or for everyone in it.

use super::{answer, holds, label, named, small};
use crate::backdrop::{self, BLUR_MAX, DIM_MAX, DIM_MIN, PRESETS, Picture, picture_at};
use crate::composer::picture_format;
use crate::rooms::rooms;
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    AnyElement, App, AppContext, AsyncApp, Context, DismissEvent, Div, Entity, EventEmitter,
    FocusHandle, Focusable, FontWeight, Image, InteractiveElement, IntoElement, ParentElement,
    PathPromptOptions, Render, Rgba, Role, SharedString, Stateful, StatefulInteractiveElement,
    Styled, Toggled, Window, div, prelude::FluentBuilder, px, relative, rgba,
};
use phoenix_client::Reply;
use phoenix_core::store;
use phoenix_model::{ChatBackground, Room};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Choice, DialogFrame, Segments, Slider, TextInput, Toast,
};
use std::sync::Arc;

const COLORS: [&str; 8] =
    ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#8b5cf6", "#ec4899"];
const MOST_BYTES: u64 = 8 * 1024 * 1024;

/// A picture just picked, uploaded when it's saved.
#[derive(Clone)]
struct Local {
    name: String,
    mime: &'static str,
    image: Arc<Image>,
}

pub(super) struct Background {
    room: Room,
    everyone: bool,
    draft: Option<ChatBackground>,
    local: Option<Local>,
    hex: Entity<InputState>,
    busy: bool,
    focus: FocusHandle,
}

impl EventEmitter<DismissEvent> for Background {}

impl Focusable for Background {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

/// `#rrggbb`, however it was typed.
fn hex(text: &str) -> Option<String> {
    let digits = text.trim().trim_start_matches('#').to_lowercase();
    let whole = digits.len() == 6 && digits.bytes().all(|byte| byte.is_ascii_hexdigit());
    whole.then(|| format!("#{digits}"))
}

impl Background {
    pub fn new(room: Room, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let hint = cx.new(|cx| InputState::new(window, cx).placeholder("#3b82f6"));
        cx.subscribe(&hint, |this, input, event, cx| {
            if matches!(event, InputEvent::Change)
                && let Some(color) = hex(&input.read(cx).value())
            {
                this.set(Some(ChatBackground::Color { color: color.into() }), cx);
            }
        })
        .detach();
        Self {
            everyone: false,
            draft: room.background.clone(),
            local: None,
            hex: hint,
            busy: false,
            focus: cx.focus_handle(),
            room,
        }
    }

    /// What this tab starts from.
    fn was(&self) -> Option<&ChatBackground> {
        match self.everyone {
            true => self.room.shared_background.as_ref(),
            false => self.room.background.as_ref(),
        }
    }

    fn set(&mut self, to: Option<ChatBackground>, cx: &mut Context<Self>) {
        (self.draft, self.local) = (to, None);
        cx.notify();
    }

    fn choose(&mut self, cx: &mut Context<Self>) {
        let chosen = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("Choose".into()),
        });
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let Ok(Ok(Some(paths))) = chosen.await else { return };
            let Some(path) = paths.into_iter().next() else { return };
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let read = cx.background_executor().spawn(async move {
                let small = std::fs::metadata(&path)?.len() <= MOST_BYTES;
                small.then(|| std::fs::read(&path)).transpose()
            });
            let bytes: std::io::Result<Option<Vec<u8>>> = read.await;
            let _ = this.update(cx, |this, cx| {
                let bytes = match bytes {
                    Ok(Some(bytes)) => bytes,
                    Ok(None) => return Toast::new("Pick a picture under 8 MB").error().show(cx),
                    Err(_) => return Toast::new("Couldn’t read that file").error().show(cx),
                };
                let Some((format, mime)) = picture_format(&bytes) else {
                    return Toast::new("Use a PNG, JPEG, WebP or GIF").error().show(cx);
                };
                this.local =
                    Some(Local { name, mime, image: Arc::new(Image::from_bytes(format, bytes)) });
                // Its id comes with the upload.
                this.draft = Some(ChatBackground::Image { file_id: "".into(), blur: 0., dim: 55. });
                cx.notify();
            });
        })
        .detach();
    }

    fn save(&mut self, cx: &mut Context<Self>) {
        let client = store(cx).read(cx).client.clone();
        let (local, mut next) = (self.local.clone(), self.draft.clone());
        let (id, everyone) = (self.room.id.clone(), self.everyone);
        let shared = self.room.shared_background.is_some();
        let reply: Reply<()> = Box::pin(async move {
            if let (Some(local), Some(ChatBackground::Image { file_id, .. })) = (local, &mut next) {
                let bytes = local.image.bytes.clone();
                *file_id = client.upload(&local.name, local.mime, bytes).await?;
            }
            match &next {
                next if everyone => client.set_shared_background(&id, next.as_ref()).await,
                // Choosing nothing, when the conversation has something, is a choice to keep.
                None if shared => client.set_no_background(&id).await,
                next => client.set_own_background(&id, next.as_ref()).await,
            }
            .map(drop)
        });
        self.finish(reply, cx);
    }

    /// Lets go of this person's own, for what everyone else sees.
    fn follow(&mut self, cx: &mut Context<Self>) {
        let client = store(cx).read(cx).client.clone();
        let id = self.room.id.clone();
        let reply = async move { client.set_own_background(&id, None).await.map(drop) };
        self.finish(Box::pin(reply), cx);
    }

    fn finish(&mut self, reply: Reply<()>, cx: &mut Context<Self>) {
        self.busy = true;
        let client = store(cx).read(cx).client.clone();
        let id = self.room.id.clone();
        // The server works out which of the two backgrounds shows now.
        let reply: Reply<Room> = Box::pin(async move {
            reply.await?;
            client.chat_room(&id).await
        });
        answer(reply, cx, |this, room, cx| {
            this.busy = false;
            if let Some(room) = room {
                rooms(cx).update(cx, |rooms, cx| {
                    rooms.patch(
                        &room.id,
                        |known| {
                            known.background = room.background;
                            known.background_source = room.background_source;
                            known.shared_background = room.shared_background;
                        },
                        cx,
                    );
                });
                cx.emit(DismissEvent);
            }
        });
        cx.notify();
    }

    /// The picture is the conversation's own, so one person can only swap it.
    fn borrowed(&self) -> bool {
        let id = |background: &Option<ChatBackground>| match background {
            Some(ChatBackground::Image { file_id, .. }) => Some(file_id.clone()),
            _ => None,
        };
        !self.everyone
            && self.local.is_none()
            && id(&self.draft).is_some_and(|mine| id(&self.room.shared_background) == Some(mine))
    }

    fn preview(&self, window: &mut Window, cx: &mut App) -> Div {
        let theme = cx.theme().clone();
        let picture = match (&self.local, &self.draft) {
            (Some(local), _) => Some(Picture::Local(local.image.clone())),
            (None, Some(ChatBackground::Image { file_id, .. })) => {
                Some(picture_at(&self.room, file_id, self.everyone || self.borrowed()))
            }
            _ => None,
        };
        let behind = self.draft.as_ref().map(|draft| backdrop::draw(draft, picture, window, cx));
        let bar = |width: f32, strength: f32| {
            div()
                .h(px(8.))
                .w(relative(width))
                .rounded_full()
                .bg(theme.text_primary.opacity(0.22 * strength))
        };
        let message = |color: gpui_kit::Hsla, first: f32, second: f32| {
            div()
                .flex()
                .items_center()
                .gap(px(8.))
                .child(div().size(px(28.)).flex_none().rounded_full().bg(color.opacity(0.55)))
                .child(
                    div()
                        .flex_1()
                        .flex()
                        .flex_col()
                        .gap(px(6.))
                        .child(bar(first, 1.))
                        .child(bar(second, 0.7)),
                )
        };
        div()
            .relative()
            .h(px(120.))
            .flex_none()
            .overflow_hidden()
            .rounded(px(10.))
            .bg(theme.bg_primary)
            .children(behind)
            .child(
                div()
                    .absolute()
                    .inset_0()
                    .p(px(12.))
                    .rounded(px(10.))
                    .border_1()
                    .border_color(theme.border)
                    .flex()
                    .flex_col()
                    .justify_end()
                    .gap(px(8.))
                    .child(message(theme.text_tertiary, 0.38, 0.72))
                    .child(message(theme.accent, 0.52, 0.46)),
            )
    }

    fn tile(
        &self,
        name: &'static str,
        what: Option<ChatBackground>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Stateful<Div> {
        let theme = cx.theme().clone();
        let on = self.draft == what;
        let behind: Option<AnyElement> =
            what.as_ref().map(|what| backdrop::draw(what, None, window, cx));
        div()
            .id(name)
            .role(Role::RadioButton)
            .aria_label(name)
            .aria_toggled(if on { Toggled::True } else { Toggled::False })
            .relative()
            .h(px(64.))
            .cursor_pointer()
            .when(on, |tile| {
                tile.child(
                    div()
                        .absolute()
                        .inset(px(-4.))
                        .rounded(px(12.))
                        .border_2()
                        .border_color(theme.accent),
                )
            })
            .child(
                div()
                    .relative()
                    .size_full()
                    .overflow_hidden()
                    .rounded(px(8.))
                    .bg(theme.bg_primary)
                    .children(behind)
                    .child(
                        div()
                            .absolute()
                            .inset_0()
                            .rounded(px(8.))
                            .border_1()
                            .border_color(theme.border)
                            .flex()
                            .items_end()
                            .px(px(6.))
                            .py(px(3.))
                            .child(
                                div()
                                    .px(px(4.))
                                    .rounded(px(4.))
                                    .bg(theme.bg_primary.opacity(0.78))
                                    .text_size(px(12.))
                                    .line_height(px(18.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(name),
                            ),
                    ),
            )
            .on_click(cx.listener(move |this, _, _, cx| this.set(what.clone(), cx)))
    }

    fn colors(&self, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme().clone();
        let mine = match &self.draft {
            Some(ChatBackground::Color { color }) => Some(color.clone()),
            _ => None,
        };
        let dots = COLORS.map(|color| {
            let on = mine.as_deref() == Some(color);
            div()
                .id(color)
                .role(Role::Button)
                .aria_label(format!("Colour {color}"))
                .size(px(32.))
                .p(px(2.))
                .rounded_full()
                .border_2()
                .border_color(if on { theme.accent } else { theme.accent.opacity(0.) })
                .cursor_pointer()
                .child(
                    div()
                        .size_full()
                        .rounded_full()
                        .border_1()
                        .border_color(rgba(0x80808059))
                        .bg(Rgba::try_from(color).unwrap()),
                )
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.set(Some(ChatBackground::Color { color: color.into() }), cx);
                }))
        });
        div()
            .flex()
            .items_center()
            .gap(px(2.))
            .children(dots)
            .child(div().ml(px(8.)).w(px(104.)).child(TextInput::new(&self.hex)))
    }

    fn picture(&self, cx: &mut Context<Self>) -> Div {
        let image = match self.draft {
            Some(ChatBackground::Image { blur, dim, .. }) => Some((blur, dim)),
            _ => None,
        };
        let secondary = cx.theme().text_secondary;
        let buttons = div()
            .flex()
            .gap(px(8.))
            .child(
                Button::new(
                    "upload",
                    if image.is_some() { "Choose another" } else { "Upload a picture" },
                )
                .icon("ImagePlus")
                .on_click(cx.listener(|this, _, _, cx| this.choose(cx))),
            )
            .when(image.is_some(), |row| {
                row.child(
                    Button::new("remove", "Remove")
                        .kind(ButtonKind::Subtle)
                        .icon("X")
                        .on_click(cx.listener(|this, _, _, cx| this.set(None, cx))),
                )
            });
        let name = if self.everyone { "A picture" } else { "Your own picture" };
        let field = named(label(name, false, cx), buttons);
        if self.borrowed() {
            let hint = "This is the conversation’s picture. Upload your own to adjust it.";
            return field.child(small(hint, cx));
        }
        let Some((blur, dim)) = image else {
            let hint = "PNG, JPEG, WebP or GIF up to 8 MB. It counts toward your workspace’s \
                        storage.";
            return field.child(small(hint, cx));
        };
        let slide = |name: &'static str, value: f32, from: f32, to: f32, blurs: bool| {
            let this = cx.weak_entity();
            let slider =
                Slider::new(name, name, value).range(from, to, 1.).on_change(move |to, _, cx| {
                    let _ = this.update(cx, |this, cx| {
                        if let Some(ChatBackground::Image { blur, dim, .. }) = &mut this.draft {
                            *(if blurs { blur } else { dim }) = to;
                            cx.notify();
                        }
                    });
                });
            div()
                .flex()
                .items_center()
                .gap(px(12.))
                .text_size(px(13.))
                .child(div().w(px(72.)).text_color(secondary).child(name))
                .child(div().flex_1().child(slider))
        };
        field
            .child(slide("Blur", blur, 0., BLUR_MAX, true))
            .child(slide("Fade", dim, DIM_MIN, DIM_MAX, false))
    }
}

impl Render for Background {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let mut body = div().flex().flex_col().gap(px(16.));
        if self.room.can_share_background {
            let this = cx.weak_entity();
            let choices = [Choice::new("me", "Just me"), Choice::new("everyone", "Everyone")];
            let who = if self.everyone { "everyone" } else { "me" };
            body = body.child(Segments::new("who", who, choices).on_change(move |who, _, cx| {
                let _ = this.update(cx, |this, cx| {
                    this.everyone = who.as_ref() == "everyone";
                    this.set(this.was().cloned(), cx);
                });
            }));
        }
        if !self.everyone && self.room.shared_background.is_some() {
            let own = self.room.background_source.as_deref() == Some("own");
            let words: SharedString = match own {
                true => "You’re using your own background here.".into(),
                false => {
                    "This conversation has a background. Pick one to use your own instead.".into()
                }
            };
            body = body.child(
                div()
                    .px(px(12.))
                    .py(px(8.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(12.))
                    .rounded(px(10.))
                    .bg(theme.bg_hover)
                    .text_size(px(13.))
                    .text_color(theme.text_secondary)
                    .child(words)
                    .when(own, |row| {
                        row.child(
                            Button::new("follow", "Use the chat’s")
                                .small()
                                .on_click(cx.listener(|this, _, _, cx| this.follow(cx))),
                        )
                    }),
            );
        }
        let preview = self.preview(window, cx);
        let mut tiles = vec![self.tile("None", None, window, cx)];
        for (id, name) in PRESETS {
            let what = ChatBackground::Preset { id: id.into() };
            tiles.push(self.tile(name, Some(what), window, cx));
        }
        body = body
            .child(preview)
            .child(div().grid().grid_cols(5).gap(px(8.)).children(tiles))
            .child(named(label("Colour", false, cx), self.colors(cx)))
            .child(self.picture(cx));
        let changed = self.local.is_some() || self.draft.as_ref() != self.was();
        let frame = DialogFrame::new("Chat background")
            .description(match self.everyone {
                true => "Everyone in this conversation sees it, unless they picked their own.",
                false => "Only you see it, and only in this conversation.",
            })
            .child(body)
            .footer(
                Button::new("cancel", "Cancel")
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(DismissEvent))),
            )
            .footer(
                Button::new("save", "Save")
                    .kind(ButtonKind::Primary)
                    .icon("Check")
                    .disabled(!changed)
                    .busy(self.busy)
                    .on_click(cx.listener(|this, _, _, cx| this.save(cx))),
            );
        holds(&self.focus).child(frame)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_colors() {
        assert_eq!(super::hex(" 3B82F6"), Some("#3b82f6".into()));
        assert_eq!(super::hex("#3b82f"), None);
        assert_eq!(super::hex("#3b82fg"), None);
    }
}
