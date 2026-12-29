//! Code blocks: their colours, which are worked out away from the page so that typing never waits
//! for them, and the bar over the top.

use crate::editor::Editor;
use crate::media::{bar_button, reveal};
use crate::view::Look;
use giallo::{FontStyle, HighlightOptions, Registry, ThemeVariant};
use gpui_kit::{
    AnyElement, AppContext, ClickEvent, ClipboardItem, Context, Div, Hsla, InteractiveElement,
    IntoElement, ParentElement, Role, ScrollHandle, SharedString, StatefulInteractiveElement,
    Styled, Window, canvas, div, prelude::FluentBuilder, px,
};
use phoenix_doc::{Block, BlockId, Kind};
use phoenix_ui::{ActiveTheme, Menu, PickList, PickRow, Place, icon, open_popover};
use std::collections::HashMap;
use std::ops::Range;
use std::rc::Rc;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

/// As the web app: longer than this isn't worth colouring.
const LONGEST: usize = 20_000;

/// The web app's list (apps/web/src/editor/code-languages.ts): id, name, other names.
const LANGUAGES: [(&str, &str, &[&str]); 48] = [
    ("text", "Plain Text", &["txt", "plain"]),
    ("c", "C", &[]),
    ("cpp", "C++", &["c++"]),
    ("css", "CSS", &[]),
    ("glsl", "GLSL", &[]),
    ("graphql", "GraphQL", &["gql"]),
    ("haml", "Ruby Haml", &[]),
    ("html", "HTML", &[]),
    ("java", "Java", &[]),
    ("javascript", "JavaScript", &["js"]),
    ("json", "JSON", &[]),
    ("jsonc", "JSON with Comments", &[]),
    ("jsonl", "JSON Lines", &[]),
    ("jsx", "JSX", &[]),
    ("julia", "Julia", &["jl"]),
    ("less", "Less", &[]),
    ("markdown", "Markdown", &["md"]),
    ("mdx", "MDX", &[]),
    ("php", "PHP", &[]),
    ("postcss", "PostCSS", &[]),
    ("pug", "Pug", &["jade"]),
    ("python", "Python", &["py"]),
    ("r", "R", &[]),
    ("regexp", "RegExp", &["regex"]),
    ("sass", "Sass", &[]),
    ("scss", "SCSS", &[]),
    ("shellscript", "Shell", &["bash", "sh", "shell", "zsh"]),
    ("sql", "SQL", &[]),
    ("svelte", "Svelte", &[]),
    ("typescript", "TypeScript", &["ts"]),
    ("vue", "Vue", &[]),
    ("vue-html", "Vue HTML", &[]),
    ("wasm", "WebAssembly", &[]),
    ("wgsl", "WGSL", &[]),
    ("xml", "XML", &[]),
    ("yaml", "YAML", &["yml"]),
    ("tsx", "TSX", &["typescriptreact"]),
    ("haskell", "Haskell", &["hs"]),
    ("csharp", "C#", &["c#", "cs"]),
    ("latex", "LaTeX", &[]),
    ("lua", "Lua", &[]),
    ("mermaid", "Mermaid", &["mmd"]),
    ("ruby", "Ruby", &["rb"]),
    ("rust", "Rust", &["rs"]),
    ("scala", "Scala", &[]),
    ("swift", "Swift", &[]),
    ("kotlin", "Kotlin", &["kt", "kts"]),
    ("objective-c", "Objective C", &["objc"]),
];

fn languages()
-> impl Iterator<Item = &'static (&'static str, &'static str, &'static [&'static str])> {
    LANGUAGES.iter()
}

pub(crate) fn language(named: &str) -> Option<&'static str> {
    let named = named.to_lowercase();
    let found = languages().find(|(id, _, also)| *id == named || also.contains(&named.as_str()));
    found.map(|(id, ..)| *id)
}

fn name_of(id: &str) -> SharedString {
    let known = language(id).and_then(|id| languages().find(|(own, ..)| *own == id));
    match known {
        Some((_, name, _)) => (*name).into(),
        None if id.is_empty() => "Plain Text".into(),
        None => SharedString::from(id.to_string()),
    }
}

/// Part of some code in a colour of its own.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Paint {
    pub range: Range<usize>,
    pub color: Hsla,
    pub bold: bool,
    pub italic: bool,
}

#[derive(Default)]
struct Colored {
    text: Arc<str>,
    lang: &'static str,
    dark: bool,
    paints: Rc<Vec<Paint>>,
    working: bool,
}

#[derive(Default)]
pub(crate) struct Codes {
    colored: HashMap<BlockId, Colored>,
    scrolls: HashMap<BlockId, ScrollHandle>,
    pub copied: Option<BlockId>,
}

fn registry() -> Option<&'static Registry> {
    static REGISTRY: OnceLock<Option<Registry>> = OnceLock::new();
    let load = || {
        let mut registry = Registry::builtin().ok()?;
        registry.link_grammars();
        Some(registry)
    };
    REGISTRY.get_or_init(load).as_ref()
}

fn paint(code: &str, lang: &str, dark: bool) -> Vec<Paint> {
    let Some(registry) = registry() else {
        return Vec::new();
    };
    let theme = if dark { "github-dark" } else { "github-light" };
    let options = HighlightOptions::new(lang, ThemeVariant::Single(theme));
    // Someone's odd code shouldn't be able to take the app down.
    let painted = std::panic::catch_unwind(|| registry.highlight(code, &options).ok());
    let Ok(Some(painted)) = painted else {
        return Vec::new();
    };
    let mut out: Vec<Paint> = Vec::new();
    let mut start = 0;
    for (line, tokens) in code.split('\n').zip(painted.tokens) {
        let mut at = start;
        let end = start + line.len();
        for token in tokens {
            let range = at..(at + token.text.trim_end_matches('\n').len()).min(end);
            at = range.end;
            let ThemeVariant::Single(style) = token.style else {
                continue;
            };
            let color = crate::peers::hex(&style.foreground.as_hex());
            let Some(color) =
                color.filter(|_| !range.is_empty() && code.is_char_boundary(range.end))
            else {
                continue;
            };
            let bold = style.font_style.contains(FontStyle::BOLD);
            let italic = style.font_style.contains(FontStyle::ITALIC);
            out.push(Paint { range, color, bold, italic });
        }
        start = end + 1;
    }
    out
}

/// Colours for `new` from those of `old`, for while the right ones are being worked out: what's
/// before and after the edit keeps its own.
fn carried(paints: &[Paint], old: &str, new: &str) -> Vec<Paint> {
    let head = old.bytes().zip(new.bytes()).take_while(|(a, b)| a == b).count();
    let most = old.len().min(new.len()) - head;
    let tail = old.bytes().rev().zip(new.bytes().rev()).take(most).take_while(|(a, b)| a == b);
    let tail = tail.count();
    let (old_end, new_end) = (old.len() - tail, new.len() - tail);
    let mut out: Vec<Paint> = Vec::with_capacity(paints.len() + 1);
    let mut put = |paint: &Paint, range: Range<usize>| {
        let whole = new.is_char_boundary(range.start) && new.is_char_boundary(range.end);
        if range.start < range.end && whole {
            out.push(Paint { range, ..paint.clone() });
        }
    };
    for paint in paints {
        let Range { start, end } = paint.range;
        let shift = |at: usize| new_end + (at - old_end);
        match (start <= head, end >= old_end) {
            // The word being typed in goes on in its colour.
            (true, true) => put(paint, start..shift(end)),
            (true, false) if end == head => put(paint, start..new_end.max(head)),
            (true, false) => put(paint, start..end.min(head)),
            (false, true) => put(paint, shift(start.max(old_end))..shift(end)),
            (false, false) => {}
        }
    }
    let mut last = 0;
    out.retain_mut(|paint| {
        paint.range.start = paint.range.start.max(last);
        last = last.max(paint.range.end);
        paint.range.start < paint.range.end
    });
    out
}

impl Editor {
    fn paints(&self, block: &Block, cx: &mut Context<Self>) -> Rc<Vec<Paint>> {
        let lang = language(block.props.str("language")).unwrap_or("text");
        let text = block.text.text.clone();
        if lang == "text" || text.len() > LONGEST {
            return Rc::default();
        }
        let dark = cx.theme().dark;
        let mut codes = self.codes.borrow_mut();
        let kept = codes.colored.entry(block.id.clone()).or_default();
        if kept.text == text && kept.lang == lang && kept.dark == dark {
            return kept.paints.clone();
        }
        let shown = if kept.lang == lang && kept.dark == dark {
            Rc::new(carried(&kept.paints, &kept.text, &text))
        } else {
            Rc::default()
        };
        if !std::mem::replace(&mut kept.working, true) {
            let id = block.id.clone();
            let work = cx.background_spawn({
                let text = text.clone();
                async move { paint(&text, lang, dark) }
            });
            cx.spawn(async move |this, cx| {
                let paints = Rc::new(work.await);
                let _ = this.update(cx, |this, cx| {
                    let done = Colored { text, lang, dark, paints, working: false };
                    this.codes.borrow_mut().colored.insert(id, done);
                    cx.notify();
                });
            })
            .detach();
        }
        shown
    }

    pub(crate) fn code(
        &self,
        block: &Arc<Block>,
        look: &Look,
        own: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Div {
        let id = &block.id;
        let theme = cx.theme().clone();
        let wrap = block.props.bool("wrap");
        let mut look = look.clone();
        look.paints = self.paints(block, cx);
        let mut line = self.line(own.then_some(id), &block.text, &look, None, window, cx);
        line.wrap = wrap;
        let scroll = self.codes.borrow_mut().scrolls.entry(id.clone()).or_default().clone();
        let caret = self.selection.as_ref().filter(|_| self.reveal).map(|s| s.head.clone());
        let caret = caret.filter(|caret| caret.block == *id && !wrap);
        let follow = {
            let (scroll, lines, page) = (scroll.clone(), self.lines.clone(), cx.entity_id());
            canvas(
                move |view, window, _| {
                    let Some(at) = caret.and_then(|c| lines.caret(&c.block, c.offset)) else {
                        return;
                    };
                    // Sideways, the caret keeps clear of the edges.
                    let edge = px(24.);
                    let past = (at.right() - (view.right() - edge)).max(px(0.))
                        - (view.left() + px(4.) - at.left()).max(px(0.));
                    if past != px(0.) {
                        let mut offset = scroll.offset();
                        offset.x = (offset.x - past).min(px(0.));
                        scroll.set_offset(offset);
                        window.on_next_frame(move |_, cx| cx.notify(page));
                    }
                },
                |_, (), _, _| {},
            )
            .absolute()
            .top_0()
            .left_0()
            .size_full()
        };
        let area = self.lines.clone();
        let marked = own.then(|| id.clone());
        let caption = block.props.str("caption").to_string();
        div()
            .child(
                div()
                    .id(SharedString::from(format!("code-{id}")))
                    .group("code")
                    .relative()
                    .rounded(px(6.))
                    .bg(theme.bg_sidebar)
                    .child(
                        canvas(
                            move |bounds, _, _| {
                                if let Some(id) = marked {
                                    area.mark_area(id, bounds);
                                }
                            },
                            |_, (), _, _| {},
                        )
                        .absolute()
                        .top_0()
                        .left_0()
                        .size_full(),
                    )
                    .child(
                        div()
                            .id(SharedString::from(format!("code-text-{id}")))
                            .track_scroll(&scroll)
                            .when(!wrap, |this| this.overflow_x_scroll())
                            .child(
                                div()
                                    .flex()
                                    .flex_none()
                                    .min_w_full()
                                    .when(wrap, |this| this.w_full())
                                    .pt(px(30.))
                                    .px(px(20.))
                                    .pb(px(26.))
                                    .child(line),
                            ),
                    )
                    .child(follow)
                    .child(self.code_bar(block, cx)),
            )
            .children((!caption.is_empty()).then(|| self.caption(block, &caption, cx)))
    }

    fn code_bar(&self, block: &Arc<Block>, cx: &mut Context<Self>) -> AnyElement {
        let theme = cx.theme().clone();
        let id = block.id.clone();
        let edits = self.can_edit();
        let hover = theme.bg_hover;
        let copied = self.codes.borrow().copied.as_ref() == Some(&id);
        let text = block.text.text.clone();
        let (own, pick) = (id.clone(), id.clone());
        let more = block.clone();
        let this = cx.weak_entity();
        reveal(div(), "code", self.focused_in(&id))
            .absolute()
            .top(px(4.))
            .left(px(6.))
            .right(px(6.))
            .flex()
            .items_center()
            .gap(px(2.))
            .font_family(theme.sans())
            .child(
                div()
                    .id(SharedString::from(format!("language-{id}")))
                    .role(Role::Button)
                    .aria_label(format!("Language: {}", name_of(block.props.str("language"))))
                    .h(px(22.))
                    .pl(px(6.))
                    .pr(px(4.))
                    .flex()
                    .items_center()
                    .gap(px(2.))
                    .rounded(px(6.))
                    .text_size(px(12.))
                    .line_height(px(16.))
                    .text_color(theme.text_secondary)
                    .child(name_of(block.props.str("language")))
                    .when(edits, |this| {
                        this.cursor_pointer()
                            .hover(move |s| s.bg(hover))
                            .child(icon("ChevronDown").size(px(14.)))
                            .on_mouse_down(gpui_kit::MouseButton::Left, |_, _, cx| {
                                cx.stop_propagation()
                            })
                            .on_click(cx.listener(move |this, event: &ClickEvent, window, cx| {
                                this.pick_language(&pick, Place::at(event.position()), window, cx);
                            }))
                    }),
            )
            .child(div().flex_1())
            .child(
                bar_button(("copy-code", &id), if copied { "Copied" } else { "Copy" }, cx)
                    .child(icon(if copied { "Check" } else { "Copy" }).size(px(14.)))
                    .when(copied, |this| this.child("Copied"))
                    .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                        cx.write_to_clipboard(ClipboardItem::new_string(text.to_string()));
                        this.codes.borrow_mut().copied = Some(own.clone());
                        cx.notify();
                        cx.spawn(async move |this, cx| {
                            cx.background_executor().timer(Duration::from_millis(1500)).await;
                            let _ = this.update(cx, |this, cx| {
                                this.codes.borrow_mut().copied = None;
                                cx.notify();
                            });
                        })
                        .detach();
                    })),
            )
            .when(edits, |bar| {
                let caption = id.clone();
                bar.child(
                    bar_button(("caption-code", &id), "Caption", cx)
                        .child(icon("MessageSquareText").size(px(14.)))
                        .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                            this.asking = Some(crate::act::Ask::Caption(caption.clone()));
                            cx.notify();
                        })),
                )
                .child(
                    bar_button(("more-code", &id), "More options", cx)
                        .child(icon("MoreHorizontal").size(px(14.)))
                        .on_click(move |event, window, cx| {
                            let (this, id) = (this.clone(), more.id.clone());
                            let wrap = more.props.bool("wrap");
                            Menu::show(Place::at(event.position()), window, cx, |menu| {
                                menu.toggle("Wrap code", wrap, move |on, _, cx| {
                                    let _ = this.update(cx, |this, cx| {
                                        this.change(cx, |doc| doc.set_prop(&id, "wrap", on));
                                    });
                                })
                            });
                        }),
                )
            })
            .into_any_element()
    }

    pub(crate) fn pick_language(
        &mut self,
        id: &BlockId,
        place: Place,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(block) = self.block(id).filter(|block| block.kind == Kind::CodeBlock) else {
            return;
        };
        let now = language(block.props.str("language")).unwrap_or("text");
        let rows = languages()
            .map(|(id, name, also)| {
                PickRow::new(*id, *name).also(also.join(" ")).checked(*id == now)
            })
            .collect();
        let (this, id) = (cx.weak_entity(), id.clone());
        let list = cx.new(|cx| {
            PickList::new(rows, window, cx)
                .placeholder("Search languages…", window, cx)
                .empty("No matching languages")
                .width(px(220.))
                .on_pick(move |lang, _, cx| {
                    let _ = this.update(cx, |this, cx| {
                        this.change(cx, |doc| {
                            doc.end_undo_group();
                            doc.set_prop(&id, "language", lang.as_ref());
                        });
                    });
                })
        });
        open_popover(place, list, window, cx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_languages_by_other_names() {
        assert_eq!(language("TS"), Some("typescript"));
        assert_eq!(language("bash"), Some("shellscript"));
        assert_eq!(language("klingon"), None);
        assert_eq!(name_of("klingon"), "klingon");
    }

    #[test]
    fn colours_every_language() {
        for (id, ..) in languages().filter(|(id, ..)| *id != "text") {
            assert!(registry().unwrap().contains_grammar(id), "{id}");
        }
        let code = "// hé\nlet x = \"a\";\n";
        let paints = paint(code, "rust", false);
        let of = |word: &str| {
            let at = code.find(word).unwrap();
            paints.iter().find(|paint| paint.range.contains(&at)).unwrap().color
        };
        assert_ne!(of("// hé"), of("let"));
        assert_ne!(of("let"), of("\"a\""));
        assert!(paints.windows(2).all(|pair| pair[0].range.end <= pair[1].range.start));
    }

    #[test]
    fn keeps_colours_while_typing() {
        let black = Hsla::black();
        let one = |range| Paint { range, color: black, bold: false, italic: false };
        let paints = [one(0..3), one(4..5), one(8..11)];
        let next = carried(&paints, "let x = \"a\"", "let xy = \"a\"");
        let ranges: Vec<_> = next.iter().map(|paint| paint.range.clone()).collect();
        assert_eq!(ranges, [0..3, 4..6, 9..12]);
        let next = carried(&paints, "let x = \"a\"", "let ");
        assert!(next.iter().all(|paint| paint.range.end <= 4));
    }
}
