//! Blocks that aren't text: pictures, files, links to elsewhere, equations, tabs and synced blocks.

use crate::act::Ask;
use crate::editor::{Editor, EditorEvent};
use crate::embed;
use crate::float::spot;
use crate::gesture::{Edge, Gesture};
use crate::handle::does;
use crate::host::{Standing, Synced};
use crate::math::{LARGER, Math, MathView};
use crate::view::{COLUMN, Look, Spot, Within, solid};
use gpui_kit::{
    AnyElement, App, ClickEvent, ClipboardItem, Context, Div, ElementId, FontWeight, Hsla,
    InteractiveElement, IntoElement, MouseButton, MouseDownEvent, ParentElement, Pixels, Role,
    SharedString, Stateful, StatefulInteractiveElement, Styled, StyledImage, Window, div, img,
    prelude::FluentBuilder, px, relative,
};
use phoenix_doc::{Block, BlockId, Drop, Kind, NewBlock};
use phoenix_ui::{
    ActiveTheme, Icon, IconName, Images, MONO, Menu, PageIcon, Place, Skeleton, Toast, icon,
    page_icon, tooltip,
};
use serde_json::json;
use std::collections::HashMap;
use std::sync::Arc;

pub(crate) enum SyncedState {
    Loading,
    Ready(Vec<Arc<Block>>, u32),
    Missing,
    Denied,
    Failed,
}

/// What's been asked of the server for blocks on this page.
#[derive(Default)]
pub(crate) struct Fetched {
    /// Whether a site lets itself be shown in a page, by address.
    frames: HashMap<String, Option<bool>>,
    synced: HashMap<BlockId, SyncedState>,
}

/// A small button in a bar over a block.
pub(crate) fn bar_button(
    (name, id): (&'static str, &BlockId),
    label: &'static str,
    cx: &App,
) -> Stateful<Div> {
    let theme = cx.theme();
    let (hover, active, ink) = (theme.bg_hover, theme.bg_active, theme.text_primary);
    div()
        .id(ElementId::from(SharedString::from(format!("{name}-{id}"))))
        .role(Role::Button)
        .aria_label(label)
        .min_w(px(22.))
        .h(px(22.))
        .px(px(4.))
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .gap(px(4.))
        .rounded(px(6.))
        .text_size(px(12.))
        .line_height(px(16.))
        .text_color(theme.text_secondary)
        .cursor_pointer()
        .hover(move |s| s.bg(hover).text_color(ink))
        .active(move |s| s.bg(active))
        .tooltip(tooltip(label))
        .on_mouse_down(MouseButton::Left, |_, window, cx| {
            window.prevent_default();
            cx.stop_propagation();
        })
}

/// Something that only shows while the pointer is over its group.
pub(crate) fn reveal(this: Div, group: &'static str, shown: bool) -> Div {
    this.when(!shown, |this| this.opacity(0.).group_hover(group, |s| s.opacity(1.)))
}

/// Pinned to the right of a block's top edge, as the web app has it over embeds.
fn float_bar(group: &'static str, shown: bool, cx: &App) -> Div {
    let theme = cx.theme();
    reveal(div(), group, shown)
        .absolute()
        .right(px(8.))
        .h(px(28.))
        .px(px(3.))
        .flex()
        .items_center()
        .gap(px(1.))
        .rounded(px(8.))
        .bg(theme.bg_primary)
        .shadow(theme.shadow_popover.clone())
        .font_family(theme.sans())
}

pub(crate) fn still(this: Stateful<Div>) -> Stateful<Div> {
    this.on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
}

fn bytes(size: f64) -> String {
    match size {
        n if n < 1024. => format!("{n:.0} B"),
        n if n < 1024. * 1024. => format!("{:.0} KB", n / 1024.),
        n => format!("{:.1} MB", n / 1024. / 1024.),
    }
}

pub(crate) fn wants_text(kind: &Kind) -> &'static str {
    match kind {
        Kind::Image => "Add an image",
        Kind::Video => "Add a video",
        Kind::Audio => "Add an audio file",
        Kind::Pdf => "Add a PDF",
        Kind::Bookmark => "Add a web bookmark",
        Kind::Embed => "Embed anything",
        Kind::LinkToPage => "Link to a page",
        Kind::PageEmbed => "Embed a page",
        _ => "Add a file",
    }
}

impl Editor {
    pub(crate) fn focused_in(&self, id: &str) -> bool {
        self.selection.as_ref().is_some_and(|selection| selection.head.block.as_ref() == id)
    }

    pub(crate) fn caption(&self, block: &Block, text: &str, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme();
        let id = block.id.clone();
        still(
            div()
                .id(SharedString::from(format!("caption-{id}")))
                .mt(px(6.))
                .px(px(2.))
                .text_size(px(14.))
                .line_height(px(19.6))
                .font_family(theme.sans())
                .text_color(theme.text_secondary)
                .child(SharedString::from(text.to_string())),
        )
        .when(self.can_edit(), |this| {
            this.cursor_text().on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                this.asking = Some(Ask::Caption(id.clone()));
                cx.notify();
            }))
        })
        .into_any_element()
    }

    /// A block that still needs a file, a link or a page.
    fn empty_media(
        &self,
        block: &Block,
        mark: IconName,
        label: SharedString,
        ask: Ask,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme();
        let active = theme.bg_active;
        let sending = self.sending.contains(&block.id);
        let row = div()
            .id(SharedString::from(format!("empty-{}", block.id)))
            .flex()
            .items_center()
            .gap(px(10.))
            .w_full()
            .min_h(px(46.))
            .px(px(14.))
            .rounded(px(6.))
            .bg(theme.bg_hover)
            .text_color(theme.text_secondary)
            .text_size(px(14.))
            .line_height(px(20.))
            .font_family(theme.sans())
            .map(|this| {
                if sending {
                    let name = block.props.str_or("name", "file").to_string();
                    this.child(phoenix_ui::Spinner::new(px(16.)))
                        .child(format!("Uploading {name}…"))
                } else {
                    this.child(icon(mark).size(px(16.)).color(theme.text_tertiary)).child(label)
                }
            });
        div().when(self.can_edit() || sending, |this| {
            this.child(still(row).when(!sending, |this| {
                this.role(Role::Button).cursor_pointer().hover(move |s| s.bg(active)).on_click(
                    cx.listener(move |this, _: &ClickEvent, _, cx| {
                        this.asking = Some(ask.clone());
                        cx.notify();
                    }),
                )
            }))
        })
    }

    /// How wide something is drawn: as it's being dragged to, or as it was left.
    pub(crate) fn width_of(&self, block: &Block) -> Option<Pixels> {
        match &self.gesture {
            Some(Gesture::Resize { block: id, edge: Edge::Left | Edge::Right, now, .. })
                if *id == block.id =>
            {
                Some(px(*now))
            }
            _ => block.props.number("previewWidth").filter(|w| *w > 0.).map(|w| px(w as f32)),
        }
    }

    pub(crate) fn height_of(&self, block: &Block, usual: f64) -> Pixels {
        match &self.gesture {
            Some(Gesture::Resize { block: id, edge: Edge::Bottom, now, .. }) if *id == block.id => {
                px(*now)
            }
            _ => px(block.props.number("height").unwrap_or(usual).clamp(80., 2000.) as f32),
        }
    }

    /// The grips at the sides of something that can be made bigger or smaller.
    pub(crate) fn grips(
        &self,
        block: &Block,
        tall: bool,
        web: bool,
        cx: &mut Context<Self>,
    ) -> Vec<AnyElement> {
        if !self.can_edit() {
            return Vec::new();
        }
        let edges = [Edge::Left, Edge::Right, Edge::Bottom];
        let ink = Hsla { h: 0., s: 0., l: 0.06, a: 0.6 };
        let held =
            matches!(&self.gesture, Some(Gesture::Resize { block: id, .. }) if *id == block.id);
        // A web page takes the pointer for itself, so there's no telling that it's over one.
        let near = web && self.hovered.as_ref() == Some(&block.id);
        let held = held || near;
        let edges = edges.into_iter().filter(|edge| tall || *edge != Edge::Bottom);
        edges
            .map(|edge| {
                let id = block.id.clone();
                let centered = block.props.str("textAlignment") == "center";
                let cover = near.then(|| {
                    phoenix_webview::cover(SharedString::from(format!(
                        "grip-{edge:?}-{}",
                        block.id
                    )))
                });
                let bar = div()
                    .relative()
                    .children(cover)
                    .rounded(px(4.))
                    .bg(ink)
                    .border_1()
                    .border_color(Hsla::white().opacity(0.9));
                let grip = div()
                    .id(SharedString::from(format!("grip-{edge:?}-{id}")))
                    .absolute()
                    .flex()
                    .items_center()
                    .justify_center()
                    .map(|this| match edge {
                        Edge::Left => this.left(px(2.)),
                        Edge::Right => this.right(px(2.)),
                        Edge::Bottom => this.bottom(px(-5.)),
                    })
                    .map(|this| match edge {
                        Edge::Bottom => this
                            .left_0()
                            .right_0()
                            .h(px(10.))
                            .child(reveal(bar.w(px(48.)).h(px(6.)), "sized", held))
                            .cursor_row_resize(),
                        _ => this
                            .top_0()
                            .bottom_0()
                            .w(px(14.))
                            .child(reveal(
                                bar.w(px(6.)).h(px(48.)).max_h(relative(0.4)),
                                "sized",
                                held,
                            ))
                            .cursor_col_resize(),
                    });
                grip.on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                        cx.stop_propagation();
                        window.prevent_default();
                        let Some(area) = this.lines.spot(&format!("sized-{id}")) else {
                            return;
                        };
                        let start = match edge {
                            Edge::Bottom => area.size.height,
                            _ => area.size.width,
                        };
                        let most = this.lines.block(&id).map_or(COLUMN, |block| block.size.width);
                        let (start, most) = (f32::from(start), f32::from(most));
                        let (block, from) = (id.clone(), event.position);
                        let resize = Gesture::Resize {
                            block,
                            edge,
                            centered,
                            from,
                            start,
                            now: start,
                            most,
                        };
                        this.begin(resize, window, cx);
                    }),
                )
                .into_any_element()
            })
            .collect()
    }

    pub(crate) fn image(&self, block: &Block, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let props = &block.props;
        let address = SharedString::from(props.str("url").to_string());
        if address.is_empty() {
            let label = wants_text(&block.kind).into();
            return self.empty_media(block, "Image", label, Ask::Address(block.id.clone()), cx);
        }
        if props.0.get("showPreview").and_then(|v| v.as_bool()) == Some(false) {
            return self.file(block, cx);
        }
        let width = self.width_of(block);
        let picture = match Images::get(&address, window, cx) {
            Some(image) => img(image)
                .max_w_full()
                .when_some(width, |this, width| this.w(width))
                .rounded(px(3.))
                .into_any_element(),
            None => Skeleton::new(
                SharedString::from(format!("image-{}", block.id)),
                width.unwrap_or(COLUMN),
                px(200.),
            )
            .into_any_element(),
        };
        let name = props.str_or("caption", props.str_or("name", "Image")).to_string();
        let caption = props.str("caption").to_string();
        div()
            .flex()
            .flex_col()
            .map(|this| match props.str("textAlignment") {
                "center" => this.items_center(),
                "right" => this.items_end(),
                _ => this.items_start(),
            })
            .child(
                div()
                    .id(SharedString::from(format!("picture-{}", block.id)))
                    .role(Role::Image)
                    .aria_label(name)
                    .group("sized")
                    .relative()
                    .max_w_full()
                    .child(picture)
                    .child(spot(format!("sized-{}", block.id), &self.lines))
                    .children(self.grips(block, false, false, cx)),
            )
            .children((!caption.is_empty()).then(|| self.caption(block, &caption, cx)))
    }

    /// A file by name, for what this version opens elsewhere.
    pub(crate) fn file(&self, block: &Block, cx: &mut Context<Self>) -> Div {
        let props = &block.props;
        let mark = match block.kind {
            Kind::Image => "Image",
            Kind::Video => "Video",
            Kind::Audio => "Music",
            Kind::Pdf => "FileText",
            _ => "Paperclip",
        };
        let url = SharedString::from(props.str("url").to_string());
        if url.is_empty() {
            let label = wants_text(&block.kind).into();
            return self.empty_media(block, mark, label, Ask::Address(block.id.clone()), cx);
        }
        let theme = cx.theme();
        let hover = theme.bg_hover;
        let plays = matches!(block.kind, Kind::Video | Kind::Audio);
        let name = match props.str("name") {
            "" => embed::link_label(&url),
            name => name.to_string(),
        };
        let note = match (props.number("size"), plays) {
            (Some(size), _) => bytes(size),
            (None, true) => "Play in browser".into(),
            (None, false) if block.kind == Kind::Pdf => "Open PDF".into(),
            _ => String::new(),
        };
        let caption = props.str("caption").to_string();
        let row = div()
            .id(SharedString::from(format!("file-{}", block.id)))
            .role(Role::Link)
            .aria_label(format!("{name}, open"))
            .flex()
            .items_center()
            .gap(px(8.))
            .min_h(px(if plays || block.kind == Kind::Pdf { 46. } else { 32. }))
            .px(px(if plays || block.kind == Kind::Pdf { 14. } else { 4. }))
            .when(plays || block.kind == Kind::Pdf, |this| {
                this.border_1().border_color(theme.border_strong)
            })
            .rounded(px(6.))
            .text_size(px(14.))
            .line_height(px(20.))
            .text_color(theme.text_primary)
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .child(
                icon(if plays { "PlayCircle" } else { mark })
                    .size(px(18.))
                    .color(theme.text_secondary),
            )
            .child(div().min_w_0().truncate().child(name))
            .child(div().flex_none().text_size(px(12.)).text_color(theme.text_tertiary).child(note))
            .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                cx.emit(EditorEvent::OpenUrl(url.clone()));
            }));
        div()
            .child(still(row))
            .children((!caption.is_empty()).then(|| self.caption(block, &caption, cx)))
    }

    /// Whether a site can be shown here. `None` while that's being found out.
    fn can_frame(&self, url: &str, cx: &mut Context<Self>) -> Option<bool> {
        if let Some(known) = self.fetched.borrow().frames.get(url) {
            return *known;
        }
        self.fetched.borrow_mut().frames.insert(url.to_string(), None);
        let (asked, url) = (self.host.clone().can_frame(url, cx), url.to_string());
        cx.spawn(async move |this, cx| {
            let can = asked.await;
            let _ = this.update(cx, |this, cx| {
                this.fetched.borrow_mut().frames.insert(url, Some(can));
                cx.notify();
            });
        })
        .detach();
        None
    }

    pub(crate) fn embed(&self, block: &Block, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let props = &block.props;
        let url = SharedString::from(props.str("url").to_string());
        let id = &block.id;
        if url.is_empty() {
            let label = match props.str("provider") {
                "" => wants_text(&Kind::Embed).to_string(),
                "widget" => "Embed a widget".into(),
                id => format!("Embed {}", embed::provider(id).map_or(id, |p| p.name)),
            };
            return self.empty_media(block, "Globe", label.into(), Ask::Address(id.clone()), cx);
        }
        let theme = cx.theme().clone();
        let parsed = embed::web_address(&url);
        let ours = self.host.page_at(&url, cx).is_some();
        let source = parsed.as_ref().filter(|_| !ours).and_then(embed::source);
        let host = embed::link_host(&url);
        let provider = parsed.as_ref().and_then(embed::provider_of);
        // The ones we know about all allow it.
        let known = provider.is_some_and(|provider| provider.id != "widget");
        let allowed = source.is_some() && (known || self.can_frame(&url, cx) != Some(false));
        let height = self.height_of(block, 420.);
        let title = match provider {
            Some(provider) => format!("{} embed", provider.name),
            None => format!("{host} embed"),
        };
        let web = source.as_ref().filter(|_| allowed).and_then(|source| {
            self.host.clone().web_box(id, source, title.clone().into(), window, cx)
        });
        let framed = web.is_some();
        let near = framed && self.hovered.as_ref() == Some(id);
        let dragging = matches!(
            &self.gesture,
            Some(Gesture::Resize { .. } | Gesture::Carry { going: true, .. })
        );
        let body = match web {
            // It would swallow the pointer half way through a drag.
            Some(web) => div()
                .h(height)
                .w_full()
                .rounded(px(6.))
                .overflow_hidden()
                .bg(theme.bg_hover)
                .when(!dragging, |this| this.child(web))
                .into_any_element(),
            None => {
                let name = provider.map_or(host.clone(), |provider| provider.name.to_string());
                let (mark, line, detail) = if source.is_none() {
                    ("Link2", "This link can’t be embedded".to_string(), url.to_string())
                } else if !allowed {
                    let detail = "The site blocks being shown inside other pages.";
                    ("ShieldAlert", format!("{host} doesn’t allow embedding"), detail.to_string())
                } else {
                    ("Globe", name, embed::link_label(&url))
                };
                self.notice(id, mark, line, detail, url.clone(), cx).into_any_element()
            }
        };
        let (open, copy, more) = (url.clone(), url.clone(), block.clone());
        let this = cx.weak_entity();
        let edits = self.can_edit();
        let cover =
            near.then(|| phoenix_webview::cover(SharedString::from(format!("embed-bar-{id}"))));
        let bar = float_bar("sized", near, cx).top(px(8.)).children(cover).child(
            bar_button(("open-embed", id), "View original", cx)
                .child(icon("ExternalLink").size(px(14.)))
                .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                    cx.emit(EditorEvent::OpenUrl(open.clone()));
                })),
        );
        let bar = bar.when(edits, |bar| {
            bar.child(
                bar_button(("more-embed", id), "More options", cx)
                    .child(icon("MoreHorizontal").size(px(14.)))
                    .on_click(move |event, window, cx| {
                        let ask = |ask: fn(BlockId) -> Ask| {
                            let id = more.id.clone();
                            does(&this, move |this, _, cx| {
                                this.asking = Some(ask(id.clone()));
                                cx.notify();
                            })
                        };
                        let (id, url, copy) = (more.id.clone(), copy.clone(), copy.clone());
                        let bookmark = does(&this, move |this, _, cx| {
                            let props = [("url", json!(url.as_ref()))];
                            this.change(cx, |doc| doc.set_kind(&id, Kind::Bookmark, &props));
                            this.set_address(&id, &url, cx);
                        });
                        Menu::show(Place::at(event.position()), window, cx, |menu| {
                            menu.item("Pencil", "Replace link", ask(Ask::Address))
                                .item("MessageSquareText", "Caption", ask(Ask::Caption))
                                .item("Copy", "Copy link", move |_, cx| {
                                    cx.write_to_clipboard(ClipboardItem::new_string(
                                        copy.to_string(),
                                    ));
                                    Toast::new("Link copied").show(cx);
                                })
                                .rule()
                                .item("Bookmark", "Turn into bookmark", bookmark)
                        });
                    }),
            )
        });
        let caption = props.str("caption").to_string();
        let width = self.width_of(block);
        div()
            .flex()
            .flex_col()
            .map(|this| match props.str("textAlignment") {
                "center" => this.items_center(),
                "right" => this.items_end(),
                _ => this.items_start(),
            })
            .child(
                div()
                    .id(SharedString::from(format!("embed-{id}")))
                    .role(Role::Group)
                    .aria_label(title)
                    .group("sized")
                    .relative()
                    .max_w_full()
                    .map(|this| match width.filter(|_| framed) {
                        Some(width) => this.w(width),
                        None => this.w_full(),
                    })
                    .child(body)
                    .child(spot(format!("sized-{id}"), &self.lines))
                    .child(bar)
                    .when(framed, |this| this.children(self.grips(block, true, true, cx))),
            )
            .children((!caption.is_empty()).then(|| self.caption(block, &caption, cx)))
    }

    /// Something that can't be shown, what it is, and a way to open it.
    fn notice(
        &self,
        id: &BlockId,
        mark: IconName,
        title: String,
        detail: String,
        url: SharedString,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let theme = cx.theme();
        let (hover, active, ink) = (theme.bg_hover, theme.bg_active, theme.text_primary);
        div()
            .flex()
            .items_center()
            .gap(px(10.))
            .min_h(px(56.))
            .px(px(12.))
            .py(px(10.))
            .rounded(px(6.))
            .border_1()
            .border_color(theme.border_strong)
            .bg(theme.bg_primary)
            .font_family(theme.sans())
            .child(
                div()
                    .size(px(32.))
                    .flex()
                    .flex_none()
                    .items_center()
                    .justify_center()
                    .rounded(px(6.))
                    .bg(hover)
                    .child(icon(mark).size(px(16.)).color(theme.text_secondary)),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .truncate()
                            .text_size(px(14.))
                            .line_height(px(20.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(ink)
                            .child(title),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(px(12.))
                            .line_height(px(16.))
                            .text_color(theme.text_secondary)
                            .child(detail),
                    ),
            )
            .child(
                still(
                    div()
                        .id(SharedString::from(format!("open-{id}")))
                        .role(Role::Link)
                        .aria_label("Open in browser")
                        .h(px(28.))
                        .px(px(8.))
                        .flex()
                        .flex_none()
                        .items_center()
                        .gap(px(4.))
                        .rounded(px(6.))
                        .text_size(px(14.))
                        .line_height(px(20.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(theme.text_secondary)
                        .cursor_pointer()
                        .hover(move |s| s.bg(hover).text_color(ink))
                        .active(move |s| s.bg(active))
                        .child("Open")
                        .child(icon("ArrowUpRight").size(px(14.))),
                )
                .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                    cx.emit(EditorEvent::OpenUrl(url.clone()));
                })),
            )
    }

    pub(crate) fn bookmark(
        &self,
        block: &Block,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let props = &block.props;
        let url = SharedString::from(props.str("url").to_string());
        if url.is_empty() {
            let label = wants_text(&block.kind).into();
            return self.empty_media(block, "Bookmark", label, Ask::Address(block.id.clone()), cx);
        }
        let own = |name: &str| SharedString::from(props.str(name).to_string());
        let (title, description, picture, favicon) =
            (own("title"), own("description"), own("imageUrl"), own("favicon"));
        let picture = (!picture.is_empty()).then(|| Images::get(&picture, window, cx)).flatten();
        let favicon = (!favicon.is_empty()).then(|| Images::get(&favicon, window, cx)).flatten();
        let theme = cx.theme();
        let hover = theme.bg_hover;
        let open = url.clone();
        let name = if title.is_empty() { url.clone() } else { title };
        let card = div()
            .id(SharedString::from(format!("bookmark-{}", block.id)))
            .role(Role::Link)
            .aria_label(name.clone())
            .flex()
            .w_full()
            .min_h(px(72.))
            .overflow_hidden()
            .rounded(px(6.))
            .border_1()
            .border_color(theme.border_strong)
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                cx.emit(EditorEvent::OpenUrl(open.clone()));
            }))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .justify_center()
                    .gap(px(4.))
                    .px(px(16.))
                    .py(px(12.))
                    .text_color(theme.text_primary)
                    .child(div().truncate().text_size(px(14.)).line_height(px(20.)).child(name))
                    .when(!description.is_empty(), |this| {
                        this.child(
                            div()
                                .line_clamp(2)
                                .text_size(px(12.))
                                .line_height(px(16.))
                                .text_color(theme.text_secondary)
                                .child(description),
                        )
                    })
                    .child(
                        div()
                            .mt(px(4.))
                            .flex()
                            .items_center()
                            .gap(px(6.))
                            .text_size(px(12.))
                            .line_height(px(16.))
                            .child(match favicon {
                                Some(image) => img(image)
                                    .size(px(16.))
                                    .flex_none()
                                    .rounded(px(3.))
                                    .into_any_element(),
                                None => icon("Globe")
                                    .size(px(14.))
                                    .color(theme.text_tertiary)
                                    .into_any_element(),
                            })
                            .child(div().min_w_0().truncate().child(url)),
                    ),
            )
            .when_some(picture, |this, picture| {
                this.child(
                    img(picture)
                        .w(relative(0.33))
                        .max_w(px(250.))
                        .min_h(px(106.))
                        .flex_none()
                        .object_fit(gpui_kit::ObjectFit::Cover),
                )
            });
        div().child(still(card))
    }

    pub(crate) fn equation(&self, block: &Block, look: &Look, cx: &mut Context<Self>) -> Div {
        let theme = cx.theme();
        let latex = block.props.str("latex");
        let hover = theme.bg_hover;
        let id = block.id.clone();
        let inside = if latex.trim().is_empty() {
            div()
                .text_size(look.size)
                .line_height(look.line_height)
                .text_color(theme.text_tertiary)
                .child("Add an equation")
                .into_any_element()
        } else {
            match Math::cached(latex, true) {
                Ok(math) => MathView { math, size: look.size * LARGER, color: look.color }
                    .into_any_element(),
                // As KaTeX has it: the source, in red.
                Err(_) => div()
                    .font_family(MONO)
                    .text_size(look.size * 0.85)
                    .text_color(theme.danger)
                    .child(SharedString::from(latex.to_string()))
                    .into_any_element(),
            }
        };
        let row = div()
            .id(SharedString::from(format!("equation-{id}")))
            .role(Role::Math)
            .aria_label(if latex.is_empty() { "Empty equation".into() } else { latex.to_string() })
            .my(px(4.))
            .px(px(8.))
            .py(px(12.))
            .w_full()
            .rounded(px(4.))
            .overflow_x_scroll()
            .child(div().min_w_full().flex().flex_none().justify_center().child(inside));
        div().child(still(row).when(self.can_edit(), |this| {
            this.cursor_pointer().hover(move |s| s.bg(hover)).on_click(cx.listener(
                move |this, _: &ClickEvent, _, cx| {
                    this.asking = Some(Ask::Equation(id.clone()));
                    cx.notify();
                },
            ))
        }))
    }

    /// Every heading on the page.
    pub(crate) fn contents(&self, look: &Look, cx: &mut Context<Self>) -> Div {
        fn walk(blocks: &[Arc<Block>], out: &mut Vec<Arc<Block>>) {
            for block in blocks {
                if matches!(block.kind, Kind::Heading | Kind::ToggleHeading) {
                    out.push(block.clone());
                }
                walk(&block.children, out);
            }
        }
        let mut headings = Vec::new();
        walk(self.blocks(), &mut headings);
        headings.retain(|heading| !heading.text.is_empty());
        let theme = cx.theme().clone();
        if headings.is_empty() {
            return div()
                .py(px(4.))
                .text_size(look.size)
                .line_height(look.line_height)
                .text_color(theme.text_tertiary)
                .child("Add headings to create a table of contents");
        }
        let hover = theme.bg_hover;
        div().py(px(4.)).children(headings.into_iter().map(|heading| {
            let id = heading.id.clone();
            let text = heading.text.readable(0..heading.text.len());
            still(
                div()
                    .id(SharedString::from(format!("contents-{id}")))
                    .role(Role::Link)
                    .rounded(px(4.))
                    .py(px(2.))
                    .pr(px(4.))
                    .pl(px(20. * (heading.props.level() as f32 - 1.)))
                    .flex()
                    .text_size(px(14.))
                    .line_height(px(21.))
                    .text_color(theme.text_primary)
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .child(
                        div()
                            .min_w_0()
                            .truncate()
                            .underline()
                            .text_decoration_color(solid(theme.text_quaternary, &theme))
                            .child(text),
                    ),
            )
            .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                this.go_to(&id, cx);
            }))
        }))
    }

    /// Brings a block to the top of the window, and lights it for a moment. `false` if it isn't
    /// here, which may only mean not yet.
    pub fn go_to(&mut self, id: &str, cx: &mut Context<Self>) -> bool {
        let Some(row) = self.rows.row_of(id) else {
            return false;
        };
        self.list.scroll_to(gpui_kit::ListOffset { item_ix: row + 1, offset_in_item: px(-60.) });
        let id: BlockId = id.into();
        self.lit = Some((id, std::time::Instant::now()));
        cx.notify();
        true
    }

    pub(crate) fn page_link(&self, block: &Block, cx: &mut Context<Self>) -> Div {
        let id = SharedString::from(block.props.str("pageId").to_string());
        let link = block.kind == Kind::LinkToPage;
        if id.is_empty() && link {
            let label = wants_text(&block.kind).into();
            return self.empty_media(block, "Link2", label, Ask::Page(block.id.clone()), cx);
        }
        let page = self.host.page(&id, cx);
        let theme = cx.theme();
        let (hover, active) = (theme.bg_hover, theme.bg_active);
        let title = page
            .as_ref()
            .map(|page| page.title.clone())
            .or_else(|| Some(SharedString::from(block.props.str("title").to_string())))
            .filter(|title| !title.is_empty())
            .unwrap_or_else(|| "Untitled".into());
        let standing = page.as_ref().map(|page| page.standing).unwrap_or_default();
        if standing == Standing::Private {
            let row = div()
                .id(SharedString::from(format!("page-{}", block.id)))
                .flex()
                .items_center()
                .gap(px(6.))
                .py(px(4.))
                .pl(px(4.))
                .text_size(self.look(cx).size)
                .line_height(px(24.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(theme.text_tertiary)
                .tooltip(tooltip("You don’t have access to this page, or it was deleted"))
                .child(
                    div()
                        .size(px(20.))
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(icon("Lock").size(px(16.)).color(theme.text_tertiary)),
                )
                .child("Private page");
            return div().child(still(row));
        }
        let trashed = standing == Standing::Trashed;
        let row = div()
            .id(SharedString::from(format!("page-{}", block.id)))
            .group("page-link")
            .role(Role::Link)
            .aria_label(title.clone())
            .flex()
            .items_center()
            .gap(px(6.))
            .rounded(px(6.))
            .py(px(4.))
            .pl(px(4.))
            .pr(px(8.))
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .active(move |s| s.bg(active))
            .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                cx.emit(EditorEvent::OpenPage(id.clone()));
            }))
            .child(page_icon(page.and_then(|p| p.icon).as_ref(), "FileText", px(20.)))
            .child(
                div()
                    .min_w_0()
                    .truncate()
                    .text_size(self.look(cx).size)
                    .line_height(px(24.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(theme.text_primary)
                    .underline()
                    .text_decoration_color(solid(theme.text_quaternary, theme))
                    .when(trashed, |this| this.line_through().opacity(0.6))
                    .child(title),
            )
            .when(trashed, |this| this.tooltip(tooltip("This page is in the trash")))
            .when(link, |this| {
                this.child(
                    reveal(div(), "page-link", false)
                        .flex_none()
                        .text_size(px(12.))
                        .text_color(theme.text_tertiary)
                        .child("Linked page"),
                )
            });
        div().child(still(row))
    }

    pub(crate) fn tabs(
        &self,
        block: &Arc<Block>,
        within: Within,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let theme = cx.theme().clone();
        let props = &block.props;
        let (pills, full) = (props.str("tabStyle") == "pills", props.bool("fullWidth"));
        let front = self.shown.tab(block).map(|tab| tab.id.clone());
        let edits = self.can_edit() && !within.inert;
        let count = block.children.len();
        let tabs = block.children.iter().enumerate().map(|(ix, tab)| {
            let on = front.as_ref() == Some(&tab.id);
            let title = match tab.props.str("title") {
                "" => "Untitled".to_string(),
                title => title.to_string(),
            };
            let (hover, active, ink) = (theme.bg_hover, theme.bg_active, theme.text_primary);
            let (tabs, id) = (block.id.clone(), tab.id.clone());
            let menu = tab.clone();
            still(
                div()
                    .id(SharedString::from(format!("tab-{id}")))
                    .role(Role::Tab)
                    .aria_label(title.clone())
                    .aria_selected(on)
                    .relative()
                    .h(px(28.))
                    .px(px(10.))
                    .flex()
                    .flex_none()
                    .when(full, |this| this.flex_1().justify_center())
                    .items_center()
                    .gap(px(6.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .text_size(px(14.))
                    .line_height(px(20.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(if on { ink } else { theme.text_secondary })
                    .when(on && pills, |this| this.bg(hover))
                    .hover(move |s| s.bg(if on && pills { active } else { hover }).text_color(ink))
                    .children(tab_icon(tab.props.str("icon")))
                    .child(div().max_w(px(220.)).truncate().child(title))
                    .child(spot(format!("tab-{id}"), &self.lines))
                    .when(on && !pills, |this| {
                        this.child(
                            div()
                                .absolute()
                                .left(px(6.))
                                .right(px(6.))
                                .bottom(px(-5.))
                                .h(px(2.))
                                .rounded(px(2.))
                                .bg(ink),
                        )
                    }),
            )
            .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                if event.click_count() == 2 && edits {
                    this.asking = Some(Ask::Title(id.clone()));
                    cx.notify();
                } else if !on {
                    this.show_tab(&tabs, &id, cx);
                } else if edits {
                    this.open_tab_menu(&tabs, &menu, ix, count, window, cx);
                }
            }))
        });
        let tabs: Vec<_> = tabs.collect();
        let add = block.clone();
        let strip = div()
            .id(SharedString::from(format!("tabs-{}", block.id)))
            .role(Role::TabList)
            .aria_label("Tabs")
            .flex()
            .items_center()
            .gap(px(2.))
            .font_family(theme.sans())
            .overflow_x_scroll()
            .when(!pills, |this| this.pb(px(5.)).border_b_1().border_color(theme.border))
            .when(props.str("align") == "center", |this| this.justify_center())
            .children(tabs)
            .when(edits, |this| {
                let (hover, ink) = (theme.bg_hover, theme.text_secondary);
                this.child(
                    still(
                        div()
                            .id(SharedString::from(format!("add-tab-{}", block.id)))
                            .role(Role::Button)
                            .aria_label("Add tab")
                            .size(px(28.))
                            .flex()
                            .flex_none()
                            .items_center()
                            .justify_center()
                            .rounded(px(6.))
                            .text_color(theme.text_tertiary)
                            .cursor_pointer()
                            .hover(move |s| s.bg(hover).text_color(ink))
                            .tooltip(tooltip("Add tab"))
                            .child(icon("Plus").size(px(16.))),
                    )
                    .on_click(cx.listener(
                        move |this, _: &ClickEvent, _, cx| {
                            this.add_tab(&add, cx);
                        },
                    )),
                )
            });
        let inside = self.shown.tab(block).cloned();
        let inside = inside.map(|tab| {
            self.nested(
                &tab.children,
                Within { depth: 0, bullets: 0, spot: Spot::Usual, ..within },
                window,
                cx,
            )
        });
        div().child(strip).child(div().pt(px(6.)).children(inside.into_iter().flatten()))
    }

    fn show_tab(&mut self, tabs: &BlockId, tab: &BlockId, cx: &mut Context<Self>) {
        self.shown.tabs.insert(tabs.clone(), tab.clone());
        self.update_rows(cx);
    }

    fn add_tab(&mut self, block: &Block, cx: &mut Context<Self>) {
        let Some(last) = block.children.last() else {
            return;
        };
        let title = format!("Tab {}", block.children.len() + 1);
        let tab =
            NewBlock::new(Kind::Tab).prop("title", title).children(vec![NewBlock::paragraph("")]);
        let new = self.change(cx, |doc| {
            doc.end_undo_group();
            doc.insert_after(Some(&last.id), &[tab]).pop()
        });
        if let Some(new) = new {
            self.show_tab(&block.id, &new, cx);
            self.asking = Some(Ask::Title(new));
        }
    }

    fn open_tab_menu(
        &mut self,
        tabs: &BlockId,
        tab: &Arc<Block>,
        ix: usize,
        count: usize,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(at) = self.lines.spot(&format!("tab-{}", tab.id)) else {
            return;
        };
        let this = cx.weak_entity();
        let act = |run: fn(&mut Self, &BlockId, &BlockId, &mut Context<Self>)| {
            let (tabs, tab) = (tabs.clone(), tab.id.clone());
            does(&this, move |this, _, cx| run(this, &tabs, &tab, cx))
        };
        Menu::show(Place::around(at).gap(px(6.)), window, cx, |menu| {
            menu.width(px(220.))
                .item(
                    "Pencil",
                    "Rename",
                    act(|this, _, tab, cx| {
                        this.asking = Some(Ask::Title(tab.clone()));
                        cx.notify();
                    }),
                )
                .item(
                    "Copy",
                    "Duplicate",
                    act(|this, tabs, tab, cx| {
                        let new = this.change(cx, |doc| {
                            doc.end_undo_group();
                            doc.duplicate(std::slice::from_ref(tab)).pop()
                        });
                        if let Some(new) = new {
                            this.show_tab(tabs, &new, cx);
                        }
                    }),
                )
                .rule()
                .item(
                    "ArrowLeft",
                    "Move left",
                    act(|this, tabs, tab, cx| this.move_tab(tabs, tab, false, cx)),
                )
                .disabled(ix == 0)
                .item(
                    "ArrowRight",
                    "Move right",
                    act(|this, tabs, tab, cx| this.move_tab(tabs, tab, true, cx)),
                )
                .disabled(ix + 1 == count)
                .rule()
                .item(
                    "Trash2",
                    "Delete tab",
                    act(|this, tabs, tab, cx| this.remove_tab(tabs, tab, cx)),
                )
                .danger()
        });
    }

    fn move_tab(&mut self, tabs: &BlockId, tab: &BlockId, right: bool, cx: &mut Context<Self>) {
        let Some(block) = self.block(tabs) else {
            return;
        };
        let Some(at) = block.children.iter().position(|own| own.id == *tab) else {
            return;
        };
        let to = if right {
            block.children.get(at + 1)
        } else {
            at.checked_sub(1).map(|i| &block.children[i])
        };
        if let Some(to) = to.map(|to| to.id.clone()) {
            let to = if right { Drop::After(to) } else { Drop::Before(to) };
            self.change(cx, |doc| {
                doc.end_undo_group();
                doc.move_blocks(std::slice::from_ref(tab), &to)
            });
            self.show_tab(tabs, tab, cx);
        }
    }

    fn remove_tab(&mut self, tabs: &BlockId, tab: &BlockId, cx: &mut Context<Self>) {
        let Some(block) = self.block(tabs) else {
            return;
        };
        let last = block.children.len() <= 1;
        let own = block.children.iter().find(|own| own.id == *tab);
        let kept = own.is_some_and(|own| own.children.iter().any(|child| !child.is_blank()));
        let title = own.map_or("", |own| own.props.str_or("title", "Untitled")).to_string();
        self.change(cx, |doc| {
            doc.end_undo_group();
            doc.remove(std::slice::from_ref(if last { tabs } else { tab }));
            doc.end_undo_group();
        });
        if kept {
            let this = cx.weak_entity();
            Toast::new(format!("Deleted “{title}”"))
                .action("Undo", move |_, cx| {
                    let _ = this.update(cx, |this, cx| this.step_history(false, cx));
                })
                .show(cx);
        }
    }

    pub(crate) fn synced(
        &self,
        block: &Arc<Block>,
        within: Within,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let (page, source) = (block.props.str("sourcePageId"), block.props.str("sourceBlockId"));
        let copy = !page.is_empty() && !source.is_empty();
        let places = self.ask_synced(block, page, source, cx);
        let theme = cx.theme().clone();
        let inert = Within { depth: 0, bullets: 0, inert: true, spot: Spot::Usual, ..within };
        let say = |text: &'static str| {
            div()
                .px(px(4.))
                .py(px(4.))
                .text_size(px(14.))
                .line_height(px(20.))
                .text_color(theme.text_tertiary)
                .child(text)
                .into_any_element()
        };
        let inside: Vec<AnyElement> = if copy {
            // What's nested in a copy belongs to another page, so it can be read but not edited.
            let blocks = match self.fetched.borrow().synced.get(&block.id) {
                Some(SyncedState::Ready(blocks, _)) => Ok(blocks.clone()),
                Some(SyncedState::Missing) => Err("The original synced block was deleted"),
                Some(SyncedState::Denied) => {
                    Err("You don’t have access to the original of this synced block")
                }
                Some(SyncedState::Failed) => {
                    Err("Couldn’t load the original synced block. Check your connection.")
                }
                Some(SyncedState::Loading) | None => Err(""),
            };
            match blocks {
                Ok(blocks) if blocks.is_empty() => vec![say("This synced block is empty")],
                Ok(blocks) => self.nested(&blocks, inert, window, cx),
                Err("") => vec![
                    Skeleton::new(
                        SharedString::from(format!("synced-{}", block.id)),
                        COLUMN,
                        px(24.),
                    )
                    .into_any_element(),
                ],
                Err(why) => vec![say(why)],
            }
        } else {
            self.nested(
                &block.children,
                Within { depth: 0, bullets: 0, spot: Spot::Usual, ..within },
                window,
                cx,
            )
        };
        let orange = theme.text_color("orange").unwrap_or(theme.accent);
        let label = match places {
            Some(places) if places > 1 => format!("Synced in {places} places"),
            _ => "Synced block".into(),
        };
        let (id, edits) = (block.id.clone(), self.can_edit() && !within.inert);
        let (to_page, own) = (SharedString::from(page.to_string()), block.clone());
        let this = cx.weak_entity();
        let more = id.clone();
        let bar = reveal(div(), "synced", false)
            .absolute()
            .top(px(-30.))
            .right_0()
            .h(px(28.))
            .px(px(2.))
            .flex()
            .items_center()
            .gap(px(2.))
            .rounded(px(6.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone())
            .font_family(theme.sans())
            .child(
                div()
                    .px(px(6.))
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(orange)
                    .child(icon("RefreshCw").size(px(14.)))
                    .child(label),
            )
            .child(if copy {
                bar_button(("original", &id), "Edit original", cx)
                    .child(icon("ArrowUpRight").size(px(14.)))
                    .child("Edit original")
                    .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                        cx.emit(EditorEvent::OpenPage(to_page.clone()));
                    }))
            } else {
                bar_button(("sync", &id), "Copy and sync", cx)
                    .child(icon("Copy").size(px(14.)))
                    .child("Copy and sync")
                    .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                        this.copy_synced(&own, cx);
                    }))
            })
            .when(edits, |bar| {
                bar.child(
                    bar_button(("more-synced", &id), "More options", cx)
                        .child(icon("ChevronDown").size(px(14.)))
                        .on_click(move |event, window, cx| {
                            let id = more.clone();
                            let unsync = does(&this, move |this, _, cx| this.unsync(&id, cx));
                            Menu::show(Place::at(event.position()), window, cx, |menu| {
                                menu.item("Unlink", "Unsync", unsync)
                            });
                        }),
                )
            });
        div()
            .group("synced")
            .relative()
            .child(
                // On hover, and while the caret is in it.
                div()
                    .absolute()
                    .top_0()
                    .bottom_0()
                    .left(px(-4.))
                    .right(px(-4.))
                    .rounded(px(6.))
                    .border_1()
                    .border_color(orange.opacity(0.))
                    .group_hover("synced", move |s| s.border_color(orange.opacity(0.5))),
            )
            .children(inside)
            .child(bar)
    }

    /// How many places a synced block is in, asking the server if it hasn't been.
    fn ask_synced(
        &self,
        block: &Block,
        page: &str,
        source: &str,
        cx: &mut Context<Self>,
    ) -> Option<u32> {
        if let Some(state) = self.fetched.borrow().synced.get(&block.id) {
            return match state {
                SyncedState::Ready(_, places) => Some(*places),
                _ => None,
            };
        }
        self.fetched.borrow_mut().synced.insert(block.id.clone(), SyncedState::Loading);
        let source = if source.is_empty() { block.id.to_string() } else { source.to_string() };
        let asked = self.host.clone().synced(page, &source, cx);
        let id = block.id.clone();
        cx.spawn(async move |this, cx| {
            let found = asked.await;
            let _ = this.update(cx, |this, cx| {
                let state = match found {
                    Synced::Found { blocks, places } => {
                        SyncedState::Ready(phoenix_doc::blocks_from_json(&blocks), places)
                    }
                    Synced::Missing => SyncedState::Missing,
                    Synced::Denied => SyncedState::Denied,
                    Synced::Failed => SyncedState::Failed,
                };
                this.fetched.borrow_mut().synced.insert(id.clone(), state);
                if let Some(row) = this.rows.row_of(&id) {
                    this.list.remeasure_items(row + 1..row + 2);
                }
                cx.notify();
            });
        })
        .detach();
        None
    }

    /// Leaves what's in a synced block where it is, as blocks of this page.
    fn unsync(&mut self, id: &BlockId, cx: &mut Context<Self>) {
        let Some(block) = self.block(id) else {
            return;
        };
        let copy = match self.fetched.borrow().synced.get(id) {
            Some(SyncedState::Ready(blocks, _)) => blocks.clone(),
            _ => Vec::new(),
        };
        let own = if block.children.is_empty() { &copy } else { &block.children };
        let mut new: Vec<NewBlock> = own.iter().map(|child| NewBlock::from(&**child)).collect();
        if new.is_empty() {
            new.push(NewBlock::paragraph(""));
        }
        self.change(cx, |doc| {
            doc.end_undo_group();
            doc.insert_after(Some(id), &new);
            doc.remove(std::slice::from_ref(id));
            doc.end_undo_group();
        });
    }
}

/// A tab's icon: an emoji, or `lucide:name`.
fn tab_icon(value: &str) -> Option<AnyElement> {
    if value.is_empty() {
        return None;
    }
    let icon = match value.strip_prefix("lucide:") {
        Some(name) => {
            let name = name.split(':').next().unwrap_or(name);
            return Icon::lucide(name).map(|icon| icon.size(px(15.)).into_any_element());
        }
        None if value.starts_with("file:") => return None,
        None => PageIcon::Emoji { emoji: value.into() },
    };
    Some(page_icon(Some(&icon), "FileText", px(15.)).into_any_element())
}
