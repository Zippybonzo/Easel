//! The buttons beside a block, its menu, and the bar over selected text.

use crate::act::Ask;
use crate::catalog::{TURN_INTO, name_of};
use crate::editor::{Editor, TITLE};
use crate::float::{Floating, Side, spot};
use crate::gesture::Gesture;
use crate::popup::Badge;
use gpui_kit::{
    AnyElement, App, ClickEvent, Context, InteractiveElement, IntoElement, MouseButton,
    MouseDownEvent, ParentElement, Pixels, Role, SharedString, StatefulInteractiveElement, Styled,
    WeakEntity, Window, deferred, div, prelude::FluentBuilder, px,
};
use phoenix_doc::{BlockId, Kind, Mark, NewBlock};
use phoenix_ui::{
    ActiveTheme, COLORS, Hint, Icon, IconName, Menu, OverlayOpen, Place, color_swatch, icon,
};
use serde_json::json;

/// What a colour is for.
#[derive(Clone)]
pub(crate) enum Colors {
    Text,
    Blocks(Vec<BlockId>),
    Cells(Vec<BlockId>),
}

/// Something for a menu to do to the editor that opened it, which has the keyboard back by then.
pub(crate) fn does(
    this: &WeakEntity<Editor>,
    run: impl Fn(&mut Editor, &mut Window, &mut Context<Editor>) + 'static,
) -> impl Fn(&mut Window, &mut App) + 'static {
    let this = this.clone();
    move |window, cx| {
        let _ = this.update(cx, |this, cx| {
            let focus = this.focus.clone();
            window.focus(&focus, cx);
            run(this, window, cx);
        });
    }
}

/// `now` is the text and background colours it has, to tick.
pub(crate) fn color_menu(
    this: &WeakEntity<Editor>,
    of: Colors,
    now: (String, String),
) -> impl Fn(Menu) -> Menu + 'static {
    let this = this.clone();
    move |menu| {
        let row = |menu: Menu, background: bool, name: &'static str, tick: bool| {
            let label = COLORS.iter().find(|(own, _)| *own == name).map_or("", |(_, label)| label);
            let label = format!("{label} {}", if background { "background" } else { "text" });
            let (of, current) = (of.clone(), if background { &now.1 } else { &now.0 });
            menu.plain(label, does(&this, move |this, _, cx| this.paint(&of, background, name, cx)))
                .mark(move |_, cx| color_swatch(name, background, cx))
                .checked(tick && current == name)
        };
        let last = LAST.with(|last| last.borrow().clone());
        let menu = menu.when(!last.is_empty(), |menu| {
            let menu = menu.label("Last used");
            last.iter().fold(menu, |menu, (back, name)| row(menu, *back, name, false)).rule()
        });
        let menu = menu.label("Text color");
        let menu = COLORS.iter().fold(menu, |menu, (name, _)| row(menu, false, name, true));
        let menu = menu.rule().label("Background color");
        COLORS.iter().fold(menu, |menu, (name, _)| row(menu, true, name, true))
    }
}

thread_local! {
    /// The colours used last, latest first: whether it's a background, and its name.
    static LAST: std::cell::RefCell<Vec<(bool, &'static str)>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn can_color(kind: &Kind) -> bool {
    kind.has_text() && !kind.is_code() && !kind.is_cell()
}

impl Editor {
    fn paint(&mut self, of: &Colors, background: bool, name: &'static str, cx: &mut Context<Self>) {
        if !self.can_edit() {
            return;
        }
        LAST.with(|last| {
            let mut last = last.borrow_mut();
            last.retain(|have| *have != (background, name));
            last.insert(0, (background, name));
            last.truncate(3);
        });
        let prop = if background { "backgroundColor" } else { "textColor" };
        match of {
            Colors::Cells(ids) => self.change(cx, |doc| {
                doc.end_undo_group();
                doc.set_cells(ids, prop, name);
            }),
            Colors::Blocks(ids) => {
                let kinds: Vec<_> = (ids.iter())
                    .filter_map(|id| self.block(id))
                    .filter(|block| can_color(&block.kind))
                    .collect();
                let selection = self.selection.clone();
                self.change(cx, |doc| {
                    doc.end_undo_group();
                    for block in &kinds {
                        if background && block.kind == Kind::Callout {
                            // A callout's own colour is its background.
                            let props =
                                [("color", json!(name)), ("backgroundColor", json!("default"))];
                            doc.set_kind(&block.id, Kind::Callout, &props);
                        } else {
                            doc.set_prop(&block.id, prop, name);
                        }
                    }
                });
                self.keep(selection, cx);
            }
            Colors::Text => {
                let ranges = self.ranges();
                let color = (name != "default").then_some(name);
                self.change(cx, |doc| {
                    doc.end_undo_group();
                    for (id, range) in &ranges {
                        doc.set_color(id, range.clone(), prop, color);
                    }
                });
                self.reveal = false;
            }
        }
    }

    /// Follows the pointer to the block it's beside. True if that's another one.
    pub(crate) fn hover(&mut self, at: gpui_kit::Point<Pixels>, cx: &mut Context<Self>) {
        self.hover_cell(at, cx);
        if self.gesture.is_some() || !self.can_edit() {
            return;
        }
        let view = self.list.viewport_bounds();
        let over = self.block_near(at).filter(|(_, area)| {
            // Level with it, give or take the space between blocks.
            view.contains(&at) && at.y > area.top() - px(4.) && at.y < area.bottom() + px(4.)
        });
        let over = over.map(|(id, _)| id).filter(|id| {
            self.block(id).is_some_and(|block| !matches!(block.kind, Kind::ColumnList))
        });
        if self.hovered != over {
            self.hovered = over;
            cx.notify();
        }
    }

    /// Where the page scrolls. A small editor has no scrolling of its own.
    fn scroll_area(&self) -> Option<gpui_kit::Bounds<gpui_kit::Pixels>> {
        self.setup.compact.is_none().then(|| self.list.viewport_bounds())
    }

    /// The "+" and the handle to the left of the block under the pointer.
    pub(crate) fn side_buttons(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let carrying = match &self.gesture {
            Some(Gesture::Carry { ids, .. }) => ids.first().cloned(),
            Some(_) => return None,
            None => None,
        };
        let id = carrying.or_else(|| self.hovered.clone()).filter(|_| self.can_edit())?;
        let block = self.block(&id)?;
        let theme = cx.theme().clone();
        let hover = theme.bg_hover;
        let button = |name: &'static str, width: f32, mark: IconName, size: f32| {
            div()
                .id(name)
                .role(Role::Button)
                .w(px(width))
                .h(px(24.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(6.))
                .text_color(theme.text_tertiary)
                .hover(move |s| s.bg(hover))
                .child(icon(mark).size(px(size)))
        };
        let (plus, grip) = (id.clone(), id.clone());
        let row = div()
            .id("block-buttons")
            .occlude()
            .flex()
            .gap(px(2.))
            // Clear of the handle on a table's edge.
            .when(block.kind == Kind::Table, |this| this.pr(px(8.)))
            .child(
                button("block-add", 24., "Plus", 18.)
                    .aria_label("Add a block below")
                    .cursor_pointer()
                    .tooltip(Hint::new("Add a block below").build())
                    .on_mouse_down(MouseButton::Left, |_, window, cx| {
                        window.prevent_default();
                        cx.stop_propagation();
                    })
                    .on_click(cx.listener(move |this, _: &ClickEvent, window, cx| {
                        this.add_below(&plus, window, cx);
                    })),
            )
            .child(
                button("block-grip", 18., "GripVertical", 18.)
                    .relative()
                    .aria_label(format!("{} options", name_of(&block.kind, &block.props)))
                    .cursor_grab()
                    .child(spot("block-grip", &self.lines))
                    .when(self.gesture.is_none(), |this| {
                        this.tooltip(
                            Hint::new("Drag to move").detail("Click to open the menu").build(),
                        )
                    })
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                            cx.stop_propagation();
                            window.prevent_default();
                            let ids = if this.picked.contains(&grip) {
                                this.picked.clone()
                            } else {
                                vec![grip.clone()]
                            };
                            let from = event.position;
                            let gesture = Gesture::Carry { ids, from, going: false, over: None };
                            this.begin(gesture, window, cx);
                        }),
                    ),
            );
        let floating = Floating {
            child: row.into_any_element(),
            lines: self.lines.clone(),
            place: crate::float::Place::FirstLine(id),
            side: Side::Left,
            gap: px(4.),
            within: self.scroll_area(),
        };
        Some(floating.into_any_element())
    }

    /// "+": an empty line below with the slash menu open in it, or in this one if it's empty.
    fn add_below(&mut self, id: &BlockId, window: &mut Window, cx: &mut Context<Self>) {
        let focus = self.focus.clone();
        window.focus(&focus, cx);
        let blank = self.block(id).is_some_and(|block| block.is_blank());
        let line = if blank {
            Some(id.clone())
        } else {
            self.change(cx, |doc| {
                doc.end_undo_group();
                doc.insert_after(Some(id), &[NewBlock::paragraph("")]).pop()
            })
        };
        if let Some(line) = line {
            self.move_to(line.clone(), 0, cx);
            self.replace(0..0, "/", cx);
            self.start_suggest(crate::suggest::Trigger::Slash, line, 0, true, cx);
        }
    }

    /// From the keyboard, for the block the caret is in.
    pub(crate) fn open_menu_here(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let ids = self.blocks_in_hand();
        if !ids.is_empty() {
            self.open_block_menu(ids, window, cx);
        }
    }

    pub(crate) fn open_block_menu(
        &mut self,
        ids: Vec<BlockId>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(first) = ids.first().cloned() else {
            return;
        };
        let Some(block) = self.block(&first).filter(|_| self.can_edit()) else {
            return;
        };
        let hovered = self.hovered.as_ref().is_some_and(|over| ids.contains(over));
        let grip = self.lines.spot("block-grip").filter(|_| hovered);
        let Some(around) = grip.or_else(|| self.lines.block(&first)) else {
            return;
        };
        self.pick_blocks(ids.clone(), cx);
        self.pick_ends = ids.first().cloned().zip(ids.last().cloned());
        let blocks: Vec<_> = ids.iter().filter_map(|id| self.block(id)).collect();
        let one = ids.len() == 1;
        let text = blocks.iter().any(|block| block.kind.has_text());
        let colors = blocks.iter().any(|block| can_color(&block.kind));
        let background = if block.kind == Kind::Callout { "color" } else { "backgroundColor" };
        let now = (
            block.props.str_or("textColor", "default").to_string(),
            block.props.str_or(background, "default").to_string(),
        );
        let title: SharedString = if one {
            name_of(&block.kind, &block.props).into()
        } else {
            format!("{} blocks", ids.len()).into()
        };
        let aligns = block.props.0.contains_key("textAlignment")
            || matches!(block.kind, Kind::Paragraph | Kind::Heading | Kind::Image);
        let align = block.props.str_or("textAlignment", "left").to_string();
        let can_link = self.host.link_to(&first, cx).is_some();
        let table = block.table.clone().filter(|_| one);
        let equation = block.kind == Kind::Equation && one;
        let addressed = one
            && matches!(
                block.kind,
                Kind::Image
                    | Kind::Video
                    | Kind::Audio
                    | Kind::File
                    | Kind::Pdf
                    | Kind::Embed
                    | Kind::Bookmark
            );
        let captioned = one
            && matches!(
                block.kind,
                Kind::Image | Kind::Video | Kind::Audio | Kind::CodeBlock | Kind::Embed
            );
        let nests = self.before(&first).is_some_and(|above| above.kind != Kind::Tabs);
        let within = self.rows.at.get(&first).and_then(|at| self.rows.flat[*at].parent).is_some();
        let this = cx.weak_entity();
        let act = |run: fn(&mut Self, &[BlockId], &mut Window, &mut Context<Self>)| {
            let ids = ids.clone();
            does(&this, move |this, window, cx| run(this, &ids, window, cx))
        };
        Menu::show(Place::around(around), window, cx, |menu| {
            menu.label(title)
                .when(one && can_link, |menu| {
                    menu.item(
                        "Link2",
                        "Copy link to block",
                        act(|this, ids, _, cx| this.copy_link(&ids[0], cx)),
                    )
                    .keys("alt+shift+l")
                })
                .item("Copy", "Duplicate", act(|this, ids, _, cx| this.duplicate_blocks(ids, cx)))
                .keys("mod+d")
                .rule()
                .when(text, |menu| {
                    menu.submenu(
                        "RefreshCw",
                        "Turn into",
                        turn_menu(&this, ids.clone(), one, &block),
                    )
                })
                .when(equation, |menu| {
                    menu.item(
                        "Sigma",
                        "Edit equation",
                        act(|this, ids, _, cx| {
                            this.asking = Some(Ask::Equation(ids[0].clone()));
                            cx.notify();
                        }),
                    )
                })
                .when(addressed, |menu| {
                    menu.plain(
                        "Replace",
                        act(|this, ids, _, cx| {
                            this.asking = Some(Ask::Address(ids[0].clone()));
                            cx.notify();
                        }),
                    )
                    .mark(drawn("replace"))
                })
                .when(captioned, |menu| {
                    menu.item(
                        "MessageSquareText",
                        "Caption",
                        act(|this, ids, _, cx| {
                            this.asking = Some(Ask::Caption(ids[0].clone()));
                            cx.notify();
                        }),
                    )
                })
                .when(nests, |menu| {
                    menu.plain("Indent", act(|this, ids, _, cx| this.nest(ids, false, cx)))
                        .mark(drawn("indent-increase"))
                        .keys("mod+]")
                })
                .when(within, |menu| {
                    menu.plain("Outdent", act(|this, ids, _, cx| this.nest(ids, true, cx)))
                        .mark(drawn("indent-decrease"))
                        .keys("mod+[")
                })
                .rule()
                .when(colors, |menu| {
                    let of = Colors::Blocks(ids.clone());
                    menu.submenu("Palette", "Color", color_menu(&this, of, now))
                })
                .when(aligns, |menu| {
                    menu.submenu("AlignLeft", "Align", align_menu(&this, ids.clone(), align))
                })
                .when(table.is_some(), |menu| {
                    let table = table.unwrap_or_default();
                    menu.item(
                        "PanelTop",
                        "Header row",
                        act(|this, ids, _, cx| this.toggle_header(&ids[0], true, cx)),
                    )
                    .checked(table.header_rows > 0)
                    .item(
                        "PanelLeft",
                        "Header column",
                        act(|this, ids, _, cx| this.toggle_header(&ids[0], false, cx)),
                    )
                    .checked(table.header_cols > 0)
                })
                .rule()
                .item("Trash2", "Delete", act(|this, ids, _, cx| this.remove_blocks(ids, cx)))
                .keys("del")
                .danger()
        });
    }

    /// The styles of the selected text, over it.
    pub(crate) fn toolbar(&self, window: &Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let open = cx.try_global::<OverlayOpen>().is_some_and(|open| open.0);
        let quiet = self.gesture.is_some() || !(self.focus.is_focused(window) || open);
        if !self.has_range() || quiet || !self.can_edit() || self.menu.is_some() {
            return None;
        }
        let (start, end) = self.ends()?;
        let block = self.block(&start.block).filter(|block| !block.kind.is_code())?;
        if start.block.as_ref() == TITLE {
            return None;
        }
        let theme = cx.theme().clone();
        let to = if start.block == end.block { end.offset } else { block.text.len() };
        let ranges = self.ranges();
        let marked = |mark: Mark| {
            ranges.iter().filter(|(_, range)| !range.is_empty()).all(|(id, range)| {
                self.text_of(id).is_some_and(|text| text.all_marked(range.clone(), mark))
            })
        };
        let marks = block.text.marks_at((start.offset + 1).min(block.text.len()));
        let hover = theme.bg_hover;
        let button = |name: &'static str, mark: Icon, on: bool, keys: &str| {
            let hint = Hint::new(name);
            let hint = if keys.is_empty() { hint } else { hint.keys(keys) };
            div()
                .id(name)
                .role(Role::Button)
                .aria_label(name)
                .aria_toggled(if on { gpui_kit::Toggled::True } else { gpui_kit::Toggled::False })
                .size(px(28.))
                .flex()
                .items_center()
                .justify_center()
                .rounded(px(6.))
                .cursor_pointer()
                .hover(move |s| s.bg(hover))
                .child(mark.size(px(16.)).color(if on { theme.accent } else { theme.text_primary }))
                .tooltip(hint.build())
        };
        let style = |name: &'static str, mark: Mark, keys, cx: &mut Context<Self>| {
            let drawn = Icon::lucide(&name.to_lowercase()).unwrap_or_else(|| icon("Type"));
            button(name, drawn, marked(mark), keys).on_click(
                cx.listener(move |this, _: &ClickEvent, _, cx| this.toggle_mark(mark, cx)),
            )
        };
        let turn = TURN_INTO.iter().find(|turn| turn.is(&block.kind, &block.props));
        let turn = turn.filter(|_| !block.kind.is_cell());
        let rule = || div().w(px(1.)).h(px(20.)).mx(px(3.)).bg(theme.border);
        let this = cx.weak_entity();
        let ids = self.blocks_in_hand();
        let link_on = marks.link.is_some();
        let now = (
            marks.color.as_deref().unwrap_or("default").to_string(),
            marks.background.as_deref().unwrap_or("default").to_string(),
        );
        let below =
            |event: &ClickEvent| Place::at(event.position() + gpui_kit::point(px(-8.), px(16.)));
        let row = div()
            .id("format-bar")
            .role(Role::Toolbar)
            .aria_label("Text style")
            .occlude()
            .h(px(36.))
            .px(px(4.))
            .flex()
            .items_center()
            .gap(px(1.))
            .rounded(px(8.))
            .bg(theme.bg_primary)
            .shadow(theme.shadow_popover.clone())
            .font_family(theme.sans())
            .on_mouse_down(MouseButton::Left, |_, window, cx| {
                window.prevent_default();
                cx.stop_propagation();
            })
            .children(turn.map(|turn| {
                let (this, block, ids) = (this.clone(), block.clone(), ids.clone());
                let hover = theme.bg_hover;
                div()
                    .id("Turn into")
                    .role(Role::Button)
                    .aria_label(format!("Turn into: {}", turn.label))
                    .h(px(28.))
                    .px(px(6.))
                    .flex()
                    .items_center()
                    .gap(px(4.))
                    .rounded(px(6.))
                    .cursor_pointer()
                    .text_size(px(14.))
                    .line_height(px(20.))
                    .text_color(theme.text_primary)
                    .hover(move |s| s.bg(hover))
                    .child(turn.label)
                    .child(icon("ChevronDown").size(px(12.)).color(theme.text_tertiary))
                    .on_click(move |event, window, cx| {
                        let one = ids.len() == 1;
                        Menu::show(
                            below(event),
                            window,
                            cx,
                            turn_menu(&this, ids.clone(), one, &block),
                        );
                    })
            }))
            .children(turn.map(|_| rule()))
            .child(button("Link", icon("Link2"), link_on, "mod+k").on_click(
                cx.listener(|this, _: &ClickEvent, window, cx| this.edit_link(window, cx)),
            ))
            .child(rule())
            .child(style("Bold", Mark::Bold, "mod+b", cx))
            .child(style("Italic", Mark::Italic, "mod+i", cx))
            .child(style("Underline", Mark::Underline, "mod+u", cx))
            .child(style("Strikethrough", Mark::Strike, "mod+shift+s", cx))
            .child(style("Code", Mark::Code, "mod+e", cx))
            .child(button("Color", icon("Palette"), false, "").on_click({
                let this = this.clone();
                move |event, window, cx| {
                    Menu::show(
                        below(event),
                        window,
                        cx,
                        color_menu(&this, Colors::Text, now.clone()),
                    );
                }
            }))
            .children((!block.kind.is_cell()).then(|| {
                let (this, ids) = (this.clone(), ids.clone());
                let align = block.props.str_or("textAlignment", "left").to_string();
                let mark =
                    ALIGN.iter().find(|(name, ..)| *name == align).map_or("AlignLeft", |a| a.2);
                button("Align", icon(mark), false, "").on_click(move |event, window, cx| {
                    Menu::show(
                        below(event),
                        window,
                        cx,
                        align_menu(&this, ids.clone(), align.clone()),
                    );
                })
            }));
        let floating = Floating {
            child: crate::float::covering("editor-toolbar", row),
            lines: self.lines.clone(),
            place: crate::float::Place::Text(start.block.clone(), start.offset..to),
            side: Side::Above,
            gap: px(6.),
            within: self.scroll_area(),
        };
        Some(deferred(floating).with_priority(1).into_any_element())
    }
}

/// One of the icons the web app takes straight from Lucide.
fn drawn(name: &'static str) -> impl Fn(&mut Window, &mut App) -> gpui_kit::Div + 'static {
    move |_, _| div().children(Icon::lucide(name).map(|icon| icon.size(px(16.))))
}

const ALIGN: [(&str, &str, IconName); 3] = [
    ("left", "Align left", "AlignLeft"),
    ("center", "Align center", "AlignCenter"),
    ("right", "Align right", "AlignRight"),
];

fn align_menu(
    this: &WeakEntity<Editor>,
    ids: Vec<BlockId>,
    now: String,
) -> impl Fn(Menu) -> Menu + 'static {
    let this = this.clone();
    move |menu| {
        ALIGN.iter().fold(menu, |menu, (name, label, mark)| {
            let ids = ids.clone();
            menu.item(
                mark,
                *label,
                does(&this, move |this, _, cx| {
                    let selection = this.selection.clone();
                    this.change(cx, |doc| {
                        doc.end_undo_group();
                        for id in &ids {
                            doc.set_prop(id, "textAlignment", *name);
                        }
                    });
                    this.keep(selection, cx);
                }),
            )
            .checked(now == *name)
        })
    }
}

fn turn_menu(
    this: &WeakEntity<Editor>,
    ids: Vec<BlockId>,
    one: bool,
    block: &phoenix_doc::Block,
) -> impl Fn(Menu) -> Menu + 'static {
    let this = this.clone();
    let now = TURN_INTO.iter().position(|turn| turn.is(&block.kind, &block.props));
    let combo = if cfg!(target_os = "macos") { "mod+alt+" } else { "mod+shift+" };
    move |menu| {
        let menu = TURN_INTO.iter().enumerate().fold(menu, |menu, (ix, turn)| {
            let ids = ids.clone();
            let run = does(&this, move |this, _, cx| {
                this.turn_into(&ids, &turn.kind, &(turn.props)(), cx);
            });
            let mark = match turn.badge {
                Badge::Icon(name) => name,
                _ => "Type",
            };
            let menu = menu.item(mark, turn.label, run).checked(one && now == Some(ix));
            match turn.digit {
                Some(digit) => menu.keys(&format!("{combo}{digit}")),
                None => menu,
            }
        });
        if !one {
            return menu;
        }
        let id = &ids[0];
        let with = |run: fn(&mut Editor, &BlockId, &mut Context<Editor>)| {
            let id = id.clone();
            does(&this, move |this, _, cx| run(this, &id, cx))
        };
        menu.rule()
            .item("FileText", "Page", with(|this, id, cx| this.turn_into_page(id, cx)))
            .keys(&format!("{combo}9"))
            .item("Sigma", "Block equation", with(|this, id, cx| this.turn_into_equation(id, cx)))
            .item("RefreshCw", "Synced block", with(|this, id, cx| this.turn_into_synced(id, cx)))
    }
}
