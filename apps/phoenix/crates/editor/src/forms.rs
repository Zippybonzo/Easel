//! The small panels that ask for something: an equation, an address, a page, a day, a link.

use crate::act::Ask;
use crate::clipboard::{is_link, kind_of_file};
use crate::dates;
use crate::editor::{Editor, EditorEvent, TITLE};
use crate::embed;
use crate::float;
use crate::host::PageHit;
use crate::math::{LARGER, Math, MathView};
use gpui_kit::base::input::{InputEvent, InputState, TextareaState};
use gpui_kit::{
    App, AppContext, Bounds, ClickEvent, Context, DismissEvent, Entity, EventEmitter,
    ExternalPaths, FocusHandle, Focusable, FontWeight, InteractiveElement, IntoElement,
    ParentElement, PathPromptOptions, Pixels, Point, Render, Role, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Task, WeakEntity, Window, div,
    prelude::FluentBuilder, px,
};
use jiff::civil::Date;
use phoenix_doc::{BlockId, Kind};
use phoenix_ui::{
    ActiveTheme, Button, ButtonKind, Calendar, IconButton, PickList, PickRow, Place, Switch,
    TextArea, TextInput, icon, open_popover, page_icon,
};
use serde_json::json;
use std::ops::Range;
use std::path::PathBuf;
use std::rc::Rc;

type Save = Rc<dyn Fn(&mut Editor, String, &mut Context<Editor>)>;

/// Gives the editor the keyboard back and lets it do something.
fn back(
    editor: &WeakEntity<Editor>,
    window: &mut Window,
    cx: &mut App,
    run: impl FnOnce(&mut Editor, &mut Context<Editor>),
) {
    let _ = editor.update(cx, |this, cx| {
        let focus = this.focus.clone();
        window.focus(&focus, cx);
        run(this, cx);
    });
}

/// LaTeX, with what it makes under it.
struct EquationForm {
    editor: WeakEntity<Editor>,
    source: Entity<TextareaState>,
    display: bool,
    save: Save,
    _typing: Subscription,
}

impl EquationForm {
    fn new(
        editor: WeakEntity<Editor>,
        latex: &str,
        display: bool,
        save: Save,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let source = cx.new(|cx| {
            TextareaState::new(window, cx)
                .rows(3)
                .submit_on_enter(true)
                .placeholder("E = mc^2")
                .default_value(latex.to_string())
        });
        source.update(cx, |source, cx| source.select_all(window, cx));
        let typing = cx.subscribe_in(&source, window, |this, _, event, window, cx| match event {
            InputEvent::PressEnter { shift: false, .. } => this.done(window, cx),
            InputEvent::Change => cx.notify(),
            _ => {}
        });
        Self { editor, source, display, save, _typing: typing }
    }

    fn done(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let latex = self.source.read(cx).value().trim().to_string();
        let save = self.save.clone();
        cx.emit(DismissEvent);
        back(&self.editor, window, cx, |this, cx| save(this, latex, cx));
    }
}

impl EventEmitter<DismissEvent> for EquationForm {}

impl Focusable for EquationForm {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.source.focus_handle(cx)
    }
}

impl Render for EquationForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let latex = self.source.read(cx).value();
        let shown = if latex.trim().is_empty() {
            div().text_color(theme.text_tertiary).child("Preview").into_any_element()
        } else {
            match Math::cached(latex.trim(), self.display) {
                Ok(math) => MathView { math, size: px(16.) * LARGER, color: theme.text_primary }
                    .into_any_element(),
                Err(why) => div()
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .text_color(theme.danger)
                    .child(why)
                    .into_any_element(),
            }
        };
        div()
            .id("equation-form")
            .w(px(420.))
            .p(px(12.))
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(
                div()
                    .font_family(phoenix_ui::MONO)
                    .text_size(px(13.))
                    .child(TextArea::new(&self.source)),
            )
            .child(
                div()
                    .id("equation-preview")
                    .min_h(px(48.))
                    .p(px(8.))
                    .rounded(px(6.))
                    .bg(theme.bg_hover)
                    .overflow_x_scroll()
                    .flex()
                    .items_center()
                    .child(shown),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .text_size(px(12.))
                    .text_color(theme.text_tertiary)
                    .child("Enter to save · Shift+Enter for a new line")
                    .child(
                        Button::new("equation-done", "Done")
                            .kind(ButtonKind::Primary)
                            .small()
                            .on_click(cx.listener(|this, _: &ClickEvent, window, cx| {
                                this.done(window, cx);
                            })),
                    ),
            )
    }
}

/// One line of text: a caption, or a tab's title.
struct TextForm {
    editor: WeakEntity<Editor>,
    text: Entity<InputState>,
    save: Save,
    /// Escape leaves it as it was.
    kept: String,
    done: bool,
    _typing: Subscription,
}

impl TextForm {
    fn new(
        editor: WeakEntity<Editor>,
        now: &str,
        placeholder: &'static str,
        save: Save,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let text = cx.new(|cx| {
            InputState::new(window, cx).placeholder(placeholder).default_value(now.to_string())
        });
        text.update(cx, |text, cx| text.select_all(window, cx));
        let typing = cx.subscribe_in(&text, window, |this, _, event, window, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.done(window, cx);
            }
        });
        Self { editor, text, save, kept: now.to_string(), done: false, _typing: typing }
    }

    fn done(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.text.read(cx).value().trim().to_string();
        if !std::mem::replace(&mut self.done, true) {
            let (save, changed) = (self.save.clone(), text != self.kept);
            cx.emit(DismissEvent);
            back(&self.editor, window, cx, |this, cx| {
                if changed {
                    save(this, text, cx);
                }
            });
        }
    }
}

impl EventEmitter<DismissEvent> for TextForm {}

impl Focusable for TextForm {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.text.focus_handle(cx)
    }
}

impl Render for TextForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .id("text-form")
            .w(px(320.))
            .p(px(8.))
            // A click anywhere else keeps what was typed, as leaving the field does on the web.
            .on_mouse_down_out(cx.listener(|this, _, window, cx| this.done(window, cx)))
            .child(TextInput::new(&self.text))
    }
}

/// Where a picture, a file, a bookmark or an embed comes from.
struct AddressForm {
    editor: WeakEntity<Editor>,
    block: BlockId,
    kind: Kind,
    provider: SharedString,
    link: Entity<InputState>,
    uploading: bool,
    wrong: Option<SharedString>,
    _typing: Subscription,
}

fn noun(kind: &Kind) -> &'static str {
    match kind {
        Kind::Image => "an image",
        Kind::Video => "a video",
        Kind::Audio => "an audio file",
        Kind::Pdf => "a PDF",
        _ => "a file",
    }
}

impl AddressForm {
    fn new(
        editor: WeakEntity<Editor>,
        block: &phoenix_doc::Block,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let link = cx.new(|cx| {
            let state = InputState::new(window, cx).placeholder("Paste in https://…");
            state.default_value(block.props.str("url").to_string())
        });
        link.update(cx, |link, cx| link.select_all(window, cx));
        let typing = cx.subscribe_in(&link, window, |this, _, event, window, cx| match event {
            InputEvent::PressEnter { .. } => this.use_link(window, cx),
            InputEvent::Change if this.wrong.take().is_some() => cx.notify(),
            _ => {}
        });
        Self {
            editor,
            block: block.id.clone(),
            kind: block.kind.clone(),
            provider: block.props.str("provider").to_string().into(),
            link,
            uploading: !matches!(block.kind, Kind::Bookmark | Kind::Embed),
            wrong: None,
            _typing: typing,
        }
    }

    fn takes_files(&self) -> bool {
        !matches!(self.kind, Kind::Bookmark | Kind::Embed)
    }

    fn use_link(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.link.read(cx).value().trim().to_string();
        let whole = if typed.contains("://") { typed } else { format!("https://{typed}") };
        let Some(url) = embed::web_address(&whole).filter(|url| {
            url.host_str().is_some_and(|host| host.contains('.')) && is_link(url.as_str())
        }) else {
            self.wrong = Some(
                "That isn’t a valid link. Paste a full address that starts with https://".into(),
            );
            return cx.notify();
        };
        let provider = embed::provider(&self.provider).filter(|p| p.id != "widget");
        if let Some(provider) = provider.filter(|_| self.kind == Kind::Embed)
            && embed::provider_of(&url).is_none_or(|own| own.id != provider.id)
        {
            self.wrong = Some(format!("That doesn’t look like a {} link", provider.name).into());
            return cx.notify();
        }
        let id = self.block.clone();
        cx.emit(DismissEvent);
        back(&self.editor, window, cx, |this, cx| this.set_address(&id, url.as_str(), cx));
    }

    fn browse(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let options = PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("Choose".into()),
        };
        let asked = cx.prompt_for_paths(options);
        cx.spawn_in(window, async move |this, cx| {
            let Ok(Ok(Some(paths))) = asked.await else {
                return;
            };
            let _ = this.update_in(cx, |this, window, cx| this.send(paths, window, cx));
        })
        .detach();
    }

    fn send(&mut self, paths: Vec<PathBuf>, window: &mut Window, cx: &mut Context<Self>) {
        let Some(path) = paths.into_iter().next() else {
            return;
        };
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if !matches!(self.kind, Kind::File) && kind_of_file(&name) != self.kind {
            self.wrong = Some(format!("“{name}” isn’t {}", noun(&self.kind)).into());
            return cx.notify();
        }
        let id = self.block.clone();
        cx.emit(DismissEvent);
        back(&self.editor, window, cx, |this, cx| {
            let sending = this.host.clone().upload(path, cx);
            this.change(cx, |doc| doc.set_prop(&id, "name", name.as_str()));
            this.fill(id, sending, cx);
        });
    }
}

impl EventEmitter<DismissEvent> for AddressForm {}

impl Focusable for AddressForm {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.link.focus_handle(cx)
    }
}

impl Render for AddressForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let files = self.takes_files();
        let hint: SharedString = match self.kind {
            Kind::Bookmark => "Create a visual bookmark from a link".into(),
            Kind::Embed => match embed::provider(&self.provider).filter(|p| p.id != "widget") {
                Some(provider) => format!("Paste a link from {}", provider.name).into(),
                None => {
                    "Works with any site that allows embedding, including Google Drive, Figma, \
                         Miro, Loom and YouTube"
                        .into()
                }
            },
            _ => format!("Works with any link to {} on the web", noun(&self.kind)).into(),
        };
        let wrong = || {
            self.wrong.clone().map(|why| {
                div()
                    .id("wrong")
                    .role(Role::Alert)
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .text_color(theme.danger)
                    .child(why)
            })
        };
        let by_link = |this: gpui_kit::Div, cx: &mut Context<Self>| {
            let label = if self.kind == Kind::Bookmark { "Create bookmark" } else { "Embed link" };
            this.child(TextInput::new(&self.link).invalid(self.wrong.is_some()))
                .children(wrong())
                .child(div().w_full().flex().flex_col().child(
                    Button::new("use-link", label).kind(ButtonKind::Primary).on_click(cx.listener(
                        |this, _: &ClickEvent, window, cx| {
                            this.use_link(window, cx);
                        },
                    )),
                ))
                .child(
                    div()
                        .text_size(px(12.))
                        .line_height(px(16.))
                        .text_center()
                        .text_color(theme.text_tertiary)
                        .child(hint.clone()),
                )
        };
        let body = div().p(px(12.)).flex().flex_col().gap(px(8.));
        if !files {
            return div().id("address-form").w(px(460.)).child(by_link(body, cx));
        }
        let tab = |label: &'static str, upload: bool, cx: &mut Context<Self>| {
            let on = self.uploading == upload;
            let ink = theme.text_primary;
            div()
                .id(label)
                .role(Role::Tab)
                .aria_label(label)
                .aria_selected(on)
                .relative()
                .h(px(36.))
                .px(px(6.))
                .flex()
                .items_center()
                .font_weight(FontWeight::MEDIUM)
                .cursor_pointer()
                .text_color(if on { ink } else { theme.text_secondary })
                .hover(move |s| s.text_color(ink))
                .child(label)
                .when(on, |this| {
                    let line = div().absolute().bottom(px(-1.)).left(px(6.)).right(px(6.));
                    this.child(line.h(px(2.)).bg(ink))
                })
                .on_click(cx.listener(move |this, _: &ClickEvent, window, cx| {
                    this.uploading = upload;
                    this.wrong = None;
                    if !upload {
                        let link = this.link.focus_handle(cx);
                        window.focus(&link, cx);
                    }
                    cx.notify();
                }))
        };
        let tabs = div()
            .px(px(6.))
            .flex()
            .gap(px(4.))
            .text_size(px(14.))
            .border_b_1()
            .border_color(theme.border)
            .child(tab("Upload", true, cx))
            .child(tab("Embed link", false, cx));
        let (hover, wash) = (theme.bg_hover, theme.accent.opacity(0.08));
        let inside = if self.uploading {
            body.child(
                div()
                    .id("browse")
                    .role(Role::Button)
                    .aria_label("Choose a file")
                    .h(px(96.))
                    .flex()
                    .flex_col()
                    .items_center()
                    .justify_center()
                    .gap(px(6.))
                    .rounded(px(6.))
                    .border_1()
                    .border_dashed()
                    .border_color(theme.border_strong)
                    .text_size(px(14.))
                    .text_color(theme.text_secondary)
                    .cursor_pointer()
                    .hover(move |s| s.bg(hover))
                    .drag_over::<ExternalPaths>(move |s, _, _, _| s.bg(wash))
                    .on_drop(cx.listener(|this, paths: &ExternalPaths, window, cx| {
                        this.send(paths.paths().to_vec(), window, cx);
                    }))
                    .on_click(cx.listener(|this, _: &ClickEvent, window, cx| {
                        this.browse(window, cx);
                    }))
                    .child(icon("Upload").size(px(18.)).color(theme.text_tertiary))
                    .child(format!("Drop {} here, or click to browse", noun(&self.kind))),
            )
            .children(wrong())
            .child(
                div()
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .text_center()
                    .text_color(theme.text_tertiary)
                    .child("You can also paste one straight into the page."),
            )
        } else {
            by_link(body, cx)
        };
        div().id("address-form").w(px(420.)).child(tabs).child(inside)
    }
}

/// A day, and whether to be reminded of it.
struct DayForm {
    editor: WeakEntity<Editor>,
    block: BlockId,
    /// Where the mention starts.
    at: usize,
    month: Date,
    focus: FocusHandle,
}

impl DayForm {
    fn day(&self, cx: &App) -> (Option<Date>, String) {
        let text = self.editor.upgrade().and_then(|editor| editor.read(cx).text_of(&self.block));
        let atom = text
            .and_then(|text| text.atoms.iter().find(|atom| atom.range.start == self.at).cloned());
        atom.map_or((None, String::new()), |atom| {
            (dates::from_iso(atom.props.str("date")), atom.props.str("reminder").to_string())
        })
    }

    fn set(&self, day: Date, reminder: String, cx: &mut App) {
        let _ = self.editor.update(cx, |this, cx| {
            let me = this.host.me(cx).map(|me| me.id).filter(|_| !reminder.is_empty());
            let props = [
                ("date", json!(dates::iso(day))),
                ("label", json!(dates::long(day))),
                ("reminder", json!(reminder)),
                ("remindUser", json!(me.as_deref().unwrap_or(""))),
            ];
            let (id, at) = (self.block.clone(), self.at);
            this.change(cx, |doc| {
                doc.end_undo_group();
                doc.set_atom(&id, at, &props);
            });
        });
    }
}

impl EventEmitter<DismissEvent> for DayForm {}

impl Focusable for DayForm {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Render for DayForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let (day, reminder) = self.day(cx);
        let time = dates::reminder_clock(&reminder);
        let (this, picks) = (cx.weak_entity(), cx.weak_entity());
        let calendar = Calendar::new(
            self.month,
            move |month, _, cx| {
                let _ = this.update(cx, |this, cx| {
                    this.month = month;
                    cx.notify();
                });
            },
            move |day, _, cx| {
                let _ = picks.update(cx, |this, cx| {
                    let (h, m) = time.unwrap_or_default();
                    let reminder = time.map(|_| dates::reminder_at(day, h, m)).unwrap_or_default();
                    this.set(day, reminder, cx);
                    cx.notify();
                });
            },
        )
        .selected(day, None);
        let remind = match dates::reminder_time(&reminder) {
            Some(at) => format!("Remind me at {at}"),
            None => "Remind me".into(),
        };
        let switch = cx.weak_entity();
        div()
            .id("day-form")
            .track_focus(&self.focus)
            .w(px(264.))
            .p(px(8.))
            .text_size(px(14.))
            .line_height(px(20.))
            .text_color(theme.text_primary)
            .child(
                div()
                    .px(px(4.))
                    .pb(px(8.))
                    .font_weight(FontWeight::MEDIUM)
                    .child(day.map_or("Pick a date".into(), dates::long)),
            )
            .child(calendar)
            .child(
                div()
                    .mt(px(8.))
                    .min_h(px(30.))
                    .px(px(4.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(icon("AlarmClock").size(px(15.)).color(theme.text_tertiary))
                            .child(remind),
                    )
                    .child(Switch::new("remind", "Remind me", !reminder.is_empty()).on_change(
                        move |on, _, cx| {
                            let _ = switch.update(cx, |this, cx| {
                                let day = this.day(cx).0.unwrap_or_else(dates::today);
                                let at =
                                    if on { dates::usual_reminder(day) } else { String::new() };
                                this.set(day, at, cx);
                                cx.notify();
                            });
                        },
                    )),
            )
    }
}

/// Where the selected text links to.
struct LinkForm {
    editor: WeakEntity<Editor>,
    ranges: Vec<(BlockId, Range<usize>)>,
    now: SharedString,
    link: Entity<InputState>,
    pages: Vec<PageHit>,
    looking: Task<()>,
    wrong: bool,
    _typing: Subscription,
}

impl LinkForm {
    fn new(
        editor: WeakEntity<Editor>,
        ranges: Vec<(BlockId, Range<usize>)>,
        now: SharedString,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let link = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("Paste a link or search pages")
                .default_value(now.clone())
        });
        link.update(cx, |link, cx| link.select_all(window, cx));
        let typing = cx.subscribe_in(&link, window, |this, _, event, window, cx| match event {
            InputEvent::PressEnter { .. } => this.done(window, cx),
            InputEvent::Change => {
                this.wrong = false;
                this.look(cx);
                cx.notify();
            }
            _ => {}
        });
        let looking = Task::ready(());
        Self {
            editor,
            ranges,
            now,
            link,
            pages: Vec::new(),
            looking,
            wrong: false,
            _typing: typing,
        }
    }

    fn look(&mut self, cx: &mut Context<Self>) {
        let typed = self.link.read(cx).value().trim().to_string();
        let host = self.editor.upgrade().map(|editor| editor.read(cx).host.clone());
        let Some(host) = host.filter(|_| !typed.is_empty() && !typed.contains("://")) else {
            self.pages.clear();
            return;
        };
        let found = host.find_pages(&typed, 5, cx);
        self.looking = cx.spawn(async move |this, cx| {
            let pages = found.await;
            let _ = this.update(cx, |this, cx| {
                this.pages = pages;
                cx.notify();
            });
        });
    }

    fn set(&mut self, url: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let ranges = std::mem::take(&mut self.ranges);
        cx.emit(DismissEvent);
        back(&self.editor, window, cx, |this, cx| {
            let selection = this.selection.clone();
            this.change(cx, |doc| {
                doc.end_undo_group();
                for (id, range) in ranges {
                    doc.set_link(&id, range, url.as_deref());
                }
            });
            this.keep(selection, cx);
        });
    }

    fn done(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let typed = self.link.read(cx).value().trim().to_string();
        if typed.is_empty() {
            return self.set(None, window, cx);
        }
        let mail = typed.contains('@') && !typed.contains("://") && !typed.contains(' ');
        let whole = match typed {
            typed if typed.contains("://") || typed.starts_with("mailto:") => typed,
            typed if mail => format!("mailto:{typed}"),
            typed => format!("https://{typed}"),
        };
        let fine = whole.starts_with("mailto:")
            || embed::web_address(&whole).is_some_and(|url| {
                url.host_str().is_some_and(|h| h.contains('.') || h == "localhost")
            });
        if fine && !whole.contains(' ') {
            return self.set(Some(whole), window, cx);
        }
        // Not an address, so the best page found for it.
        match self.pages.first().map(|page| page.id.clone()) {
            Some(page) => self.link_page(&page, window, cx),
            None => {
                self.wrong = true;
                cx.notify();
            }
        }
    }

    fn link_page(&mut self, page: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.set(Some(format!("/{page}")), window, cx);
    }
}

impl EventEmitter<DismissEvent> for LinkForm {}

impl Focusable for LinkForm {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.link.focus_handle(cx)
    }
}

impl Render for LinkForm {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme().clone();
        let hover = theme.bg_hover;
        let pages = self.pages.iter().map(|page| {
            let id = page.id.clone();
            let title = if page.title.is_empty() { "Untitled".into() } else { page.title.clone() };
            div()
                .id(SharedString::from(format!("link-{id}")))
                .role(Role::Button)
                .aria_label(title.clone())
                .h(px(30.))
                .px(px(8.))
                .flex()
                .items_center()
                .gap(px(8.))
                .rounded(px(6.))
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .child(page_icon(page.icon.as_ref(), "FileText", px(16.)))
                .child(div().min_w_0().truncate().child(title))
                .on_click(cx.listener(move |this, _: &ClickEvent, window, cx| {
                    this.link_page(&id, window, cx);
                }))
        });
        let pages: Vec<_> = pages.collect();
        let linked = !self.now.is_empty();
        let open = self.now.clone();
        div()
            .id("link-form")
            .w(px(340.))
            .p(px(8.))
            .flex()
            .flex_col()
            .gap(px(4.))
            .text_size(px(14.))
            .line_height(px(20.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .child(TextInput::new(&self.link).icon("Link2").invalid(self.wrong)),
                    )
                    .when(linked, |this| {
                        this.child(
                            IconButton::new("open-link", "ExternalLink", "Open link").on_click(
                                cx.listener(move |this, _: &ClickEvent, window, cx| {
                                    cx.emit(DismissEvent);
                                    let open = open.clone();
                                    back(&this.editor, window, cx, |this, cx| {
                                        this.follow_link(&open, cx)
                                    });
                                }),
                            ),
                        )
                        .child(
                            IconButton::new("remove-link", "Unlink", "Remove link").on_click(
                                cx.listener(|this, _: &ClickEvent, window, cx| {
                                    this.set(None, window, cx);
                                }),
                            ),
                        )
                    }),
            )
            .children(pages)
    }
}

fn page_rows(pages: &[PageHit]) -> Vec<PickRow> {
    pages
        .iter()
        .map(|page| {
            let title = if page.title.is_empty() { "Untitled".into() } else { page.title.clone() };
            let (own, plain) =
                (page.icon.clone(), if page.database { "Table2" } else { "FileText" });
            PickRow::new(page.id.to_string(), title)
                .mark(move |_, _| page_icon(own.as_ref(), plain, px(16.)))
        })
        .collect()
}

impl Editor {
    /// Where a form about something goes, once that's on screen.
    pub(crate) fn place_of_ask(&self, ask: &Ask) -> Option<Bounds<Pixels>> {
        match ask {
            Ask::Inline(id, at) => float::Place::Text(id.clone(), *at..*at).find(&self.lines),
            Ask::Title(id) => self.lines.spot(&format!("tab-{id}")),
            _ => self.lines.block(ask.block()),
        }
    }

    pub(crate) fn open_form(
        &mut self,
        ask: Ask,
        around: Bounds<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let place = Place::around(around).gap(px(4.));
        let this = cx.weak_entity();
        let id = ask.block().clone();
        let Some(block) = self.block(&id).filter(|_| self.can_edit()) else {
            return;
        };
        match ask {
            Ask::Equation(_) => {
                let latex = block.props.str("latex").to_string();
                let save: Save = Rc::new(move |this, latex, cx| {
                    this.change(cx, |doc| {
                        doc.end_undo_group();
                        doc.set_prop(&id, "latex", latex.as_str());
                    });
                });
                let form = cx.new(|cx| EquationForm::new(this, &latex, true, save, window, cx));
                open_popover(place.center(), form, window, cx);
            }
            Ask::Inline(_, at) => {
                let atom = block.text.atoms.iter().find(|atom| atom.range.start == at);
                let latex = atom.map_or(String::new(), |atom| atom.props.str("latex").to_string());
                let save: Save = Rc::new(move |this, latex, cx| {
                    let text = this.text_of(&id).unwrap_or_default();
                    let Some(atom) = text.atoms.iter().find(|atom| atom.range.start == at) else {
                        return;
                    };
                    let range = atom.range.clone();
                    this.change(cx, |doc| {
                        doc.end_undo_group();
                        if latex.is_empty() {
                            doc.delete_range(&id, range);
                        } else {
                            doc.set_atom(&id, at, &[("latex", json!(latex))]);
                        }
                    });
                    let text = this.text_of(&id).unwrap_or_default();
                    let end = text.atoms.iter().find(|a| a.range.start == at).map(|a| a.range.end);
                    this.move_to(id.clone(), text.snap(end.unwrap_or(at)), cx);
                });
                let form = cx.new(|cx| EquationForm::new(this, &latex, false, save, window, cx));
                open_popover(place, form, window, cx);
            }
            Ask::Caption(_) | Ask::Title(_) => {
                let (prop, hint) = match ask {
                    Ask::Title(_) => ("title", "Tab name"),
                    _ => ("caption", "Write a caption…"),
                };
                let save: Save = Rc::new(move |this, text, cx| {
                    this.change(cx, |doc| {
                        doc.end_undo_group();
                        doc.set_prop(&id, prop, text.as_str());
                    });
                });
                let now = block.props.str(prop).to_string();
                let form = cx.new(|cx| TextForm::new(this, &now, hint, save, window, cx));
                open_popover(place, form, window, cx);
            }
            Ask::Address(_) => {
                let form = cx.new(|cx| AddressForm::new(this, &block, window, cx));
                open_popover(place.center(), form, window, cx);
            }
            Ask::Page(_) => self.pick_page(id, place, window, cx),
        }
    }

    fn pick_page(
        &mut self,
        block: BlockId,
        place: Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let (host, this) = (self.host.clone(), cx.weak_entity());
        let first = host.find_pages("", 20, cx);
        let list = cx.new(|cx| {
            let me = cx.weak_entity();
            PickList::new(Vec::new(), window, cx)
                .placeholder("Search for a page…", window, cx)
                .width(px(320.))
                .empty("No pages found")
                .on_pick(move |page, window, cx| {
                    back(&this, window, cx, |this, cx| {
                        let title = this.host.page(&page, cx).map(|page| page.title);
                        let title = title.unwrap_or_default();
                        this.change(cx, |doc| {
                            doc.end_undo_group();
                            let props = [
                                ("pageId", json!(page.as_ref())),
                                ("title", json!(title.as_ref())),
                            ];
                            let kind = doc.block(&block).map(|block| block.kind.clone());
                            doc.set_kind(&block, kind.unwrap_or(Kind::LinkToPage), &props);
                        });
                    });
                })
                .on_search(move |text, _, cx| {
                    let found = host.find_pages(&text, 20, cx);
                    let me = me.clone();
                    cx.spawn(async move |cx| {
                        let pages = found.await;
                        let _ = me.update(cx, |list, cx| {
                            // Unless something else has been typed since.
                            if list.text(cx) == text {
                                list.set_rows(page_rows(&pages), cx);
                            }
                        });
                    })
                    .detach();
                })
        });
        let shown = list.downgrade();
        cx.spawn(async move |_, cx| {
            let pages = first.await;
            let _ = shown.update(cx, |list, cx| {
                if list.text(cx).is_empty() {
                    list.set_rows(page_rows(&pages), cx);
                }
            });
        })
        .detach();
        open_popover(place, list, window, cx);
    }

    /// Opens what a click on an equation or a date in the text is for.
    pub(crate) fn open_atom(
        &mut self,
        at: Point<Pixels>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some((block, _)) = self.lines.within(at).filter(|_| self.can_edit()) else {
            return false;
        };
        let text = self.text_of(&block).unwrap_or_default();
        let found = text.atoms.iter().find_map(|atom| {
            let area = self.lines.range(&block, atom.range.clone())?;
            area.contains(&at).then_some((atom.clone(), area))
        });
        let Some((atom, area)) = found else {
            return false;
        };
        let start = atom.range.start;
        if atom.name.as_ref() == "inlineEquation" {
            self.open_form(Ask::Inline(block, start), area, window, cx);
            return true;
        }
        if atom.props.str("kind") != "date" {
            return false;
        }
        let month = dates::from_iso(atom.props.str("date")).unwrap_or_else(dates::today);
        let editor = cx.weak_entity();
        let form = cx.new(|cx| {
            let focus = cx.focus_handle();
            DayForm { editor, block, at: start, month, focus }
        });
        open_popover(Place::around(area).gap(px(4.)), form, window, cx);
        true
    }

    /// Links the selected text, or changes the link the caret is in.
    pub(crate) fn edit_link(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.can_edit() {
            return;
        }
        let mut ranges: Vec<_> =
            self.ranges().into_iter().filter(|(_, range)| !range.is_empty()).collect();
        if ranges.is_empty() {
            let Some(caret) = self.caret() else {
                return;
            };
            let text = self.text_of(&caret.block).unwrap_or_default();
            let here = text.spans.iter().find(|span| {
                span.marks.link.is_some()
                    && span.range.start <= caret.offset
                    && caret.offset <= span.range.end
            });
            let Some(here) = here else {
                return;
            };
            ranges.push((caret.block, here.range.clone()));
        }
        if ranges.iter().any(|(id, _)| {
            id.as_ref() == TITLE || self.block(id).is_none_or(|block| block.kind.is_code())
        }) {
            return;
        }
        let (id, range) = ranges[0].clone();
        let Some(area) = self.lines.range(&id, range.clone()) else {
            return;
        };
        let text = self.text_of(&id).unwrap_or_default();
        let now = text.marks_at((range.start + 1).min(text.len())).link.clone();
        let now = SharedString::from(now.as_deref().unwrap_or("").to_string());
        let this = cx.weak_entity();
        let form = cx.new(|cx| LinkForm::new(this, ranges, now, window, cx));
        open_popover(Place::around(area).gap(px(6.)), form, window, cx);
    }

    pub(crate) fn follow_link(&mut self, url: &str, cx: &mut Context<Self>) {
        cx.emit(match self.host.page_at(url, cx) {
            Some(page) => EditorEvent::OpenPage(page.into()),
            None => EditorEvent::OpenUrl(url.to_string().into()),
        });
    }
}
