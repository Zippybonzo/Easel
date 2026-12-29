//! The row of filters under the search field (quick-filter-bar.tsx). A set filter turns into a
//! chip with its value and a ×; the rest are quiet buttons, and the less common ones are behind
//! "+ Filter".

use crate::filters::{Edited, Filters, Key, Kind, Sort, Where};
use crate::range::Range;
use crate::syntax::{self, Context};
use gpui_kit::{
    AnyElement, App, AppContext, FocusHandle, FontWeight, Hsla, InteractiveElement, IntoElement,
    ParentElement, Role, SharedString, StatefulInteractiveElement, Styled, Window, div,
    prelude::FluentBuilder, px, transparent_black,
};
use phoenix_ui::{
    ActiveTheme, Avatar, IconName, MarksSpot, Menu, Place, Spot, icon, open_popover, page_icon,
    tooltip,
};
use std::rc::Rc;
use std::sync::Arc;

/// Which filter changed, or none for the sort.
pub type Changed = Vec<Option<Key>>;
pub type Change = Rc<dyn Fn(Filters, Changed, &mut Window, &mut App)>;

/// Where each button's menu hangs. A chip takes the place of the button it came from, so they
/// share one.
#[derive(Default)]
pub struct Spots {
    created: Spot,
    place: Spot,
    kind: Spot,
    edited: Spot,
    editor: Spot,
    more: Spot,
    sort: Spot,
}

/// What it says and does, without the view it's in.
pub struct Bar<'a> {
    pub filters: &'a Filters,
    pub ctx: &'a Rc<Context>,
    pub spots: &'a Spots,
    pub change: Change,
    pub page: Rc<dyn Fn(&str) -> String>,
    /// The first of its buttons, for ⌥F.
    pub first: Option<&'a FocusHandle>,
}

type Set = Rc<dyn Fn(Filters) -> Filters>;

impl Bar<'_> {
    /// Changes one filter from whatever they are now.
    fn setter(
        &self,
        key: Option<Key>,
    ) -> impl Fn(Set) -> Rc<dyn Fn(&mut Window, &mut App)> + Clone + use<> {
        let (filters, change) = (self.filters.clone(), self.change.clone());
        move |set| {
            let (filters, change) = (filters.clone(), change.clone());
            Rc::new(move |window, cx| change(set(filters.clone()), vec![key], window, cx))
        }
    }

    fn button(
        &self,
        id: &'static str,
        spot: Option<&Spot>,
        on: bool,
        cx: &App,
    ) -> gpui_kit::Stateful<gpui_kit::Div> {
        let theme = cx.theme();
        let (wash, strong, dim) = if on {
            (theme.accent_bg, theme.accent_text, theme.accent_text)
        } else {
            (theme.bg_hover, theme.text_primary, theme.text_secondary)
        };
        let ring = theme.focus_ring();
        let open = spot.is_some_and(Spot::is_open);
        div()
            .id(id)
            .role(Role::Button)
            .tab_index(0)
            .focus_visible(move |style| style.shadow(ring.clone()))
            .relative()
            .h(px(32.))
            .flex_none()
            .flex()
            .items_center()
            .gap(px(6.))
            .rounded_full()
            .px(px(12.))
            .text_size(px(13.))
            .text_color(if open { strong } else { dim })
            .when(open || on, |this| this.bg(wash))
            .cursor_pointer()
            .hover(move |style| style.bg(wash).text_color(strong))
            .children(spot.map(Spot::mark))
    }

    fn opener(
        &self,
        id: &'static str,
        spot: &Spot,
        mark: AnyElement,
        label: &'static str,
        menu: Rc<dyn Fn(Menu) -> Menu>,
        cx: &App,
    ) -> impl IntoElement + use<> {
        let at = spot.clone();
        self.button(id, Some(spot), false, cx)
            .aria_label(label)
            .child(mark)
            .child(label)
            .child(div().mr(px(-4.)).opacity(0.6).child(icon("ChevronDown").size(px(13.))))
            .on_click(move |_, window, cx| Menu::show(&at, window, cx, |start| menu(start)))
    }

    fn chip(
        &self,
        id: &'static str,
        spot: &Spot,
        name: IconName,
        key: Key,
        hint: &'static str,
        menu: Rc<dyn Fn(Menu) -> Menu>,
        cx: &App,
    ) -> gpui_kit::Div {
        let theme = cx.theme();
        let (tint, ink) = (theme.accent_bg, theme.accent_text);
        let label = SharedString::from(syntax::label(self.filters, key, self.ctx, &*self.page));
        let at = spot.clone();
        let clear = self.setter(Some(key))(Rc::new(move |filters: Filters| filters.without(key)));
        div()
            .h(px(32.))
            .max_w(px(260.))
            .flex_none()
            .flex()
            .items_center()
            .rounded_full()
            .bg(tint)
            .text_size(px(13.))
            .text_color(ink)
            .spot(spot)
            .child(
                div()
                    .id(id)
                    .role(Role::Button)
                    .aria_label(label.clone())
                    .tab_index(0)
                    .h_full()
                    .min_w_0()
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .pl(px(10.))
                    .pr(px(4.))
                    .cursor_pointer()
                    .tooltip(tooltip(hint))
                    .child(icon(name).size(px(13.)))
                    .child(div().min_w_0().truncate().child(label.clone()))
                    .on_click(move |_, window, cx| {
                        Menu::show(&at, window, cx, |start| menu(start))
                    }),
            )
            .child(
                div()
                    .id(SharedString::from(format!("{id}-clear")))
                    .role(Role::Button)
                    .aria_label(SharedString::from(format!("Remove filter: {label}")))
                    .mr(px(2.))
                    .size(px(24.))
                    .flex_none()
                    .flex()
                    .items_center()
                    .justify_center()
                    .rounded_full()
                    .cursor_pointer()
                    .hover(move |style| style.bg(tint))
                    .child(icon("X").size(px(12.)))
                    .on_click(move |_, window, cx| clear(window, cx)),
            )
    }

    fn people(&self, key: Key, title: &'static str) -> Rc<dyn Fn(Menu) -> Menu> {
        let (set, ctx) = (self.setter(Some(key)), self.ctx.clone());
        Rc::new(move |menu| {
            let me = ctx.people.iter().filter(|person| person.id == ctx.me);
            let others = ctx.people.iter().filter(|person| person.id != ctx.me);
            let row = |menu: Menu, person: &crate::data::Person, name: SharedString| {
                let id = person.id.clone();
                let run = set(Rc::new(move |mut filters: Filters| {
                    let field = if key == Key::CreatedBy {
                        &mut filters.created_by
                    } else {
                        &mut filters.edited_by
                    };
                    *field = Some(id.clone());
                    filters
                }));
                let (full, picture) = (person.name.clone(), person.avatar_url.clone());
                menu.plain(name, move |window, cx| run(window, cx)).mark(move |_, _| {
                    Avatar::new(full.clone(), px(18.)).picture(picture.clone().map(Into::into))
                })
            };
            let menu = menu.width(px(220.)).label(title);
            let menu = me.fold(menu, |menu, person| row(menu, person, "Me".into())).rule();
            let menu =
                others.fold(menu, |menu, person| row(menu, person, person.name.clone().into()));
            menu.when(ctx.people.is_empty(), |menu| {
                menu.plain("No members found", |_, _| {}).disabled(true)
            })
        })
    }

    fn places(&self) -> Rc<dyn Fn(Menu) -> Menu> {
        let (set, ctx) = (self.setter(Some(Key::Where)), self.ctx.clone());
        Rc::new(move |menu| {
            let go = |place: Where| {
                let run =
                    set(Rc::new(move |filters| Filters { place: Some(place.clone()), ..filters }));
                move |window: &mut Window, cx: &mut App| run(window, cx)
            };
            let menu = menu.width(px(240.));
            let menu = match &ctx.here {
                Some((id, title)) => {
                    let title: &str = if title.is_empty() { "Untitled" } else { title };
                    menu.item("FileText", format!("Inside {title}"), go(Where::Within(id.clone())))
                        .description("This page and everything in it")
                        .rule()
                }
                None => menu,
            };
            let menu = menu.item("Lock", "Private", go(Where::Private)).rule();
            let menu = menu.when(!ctx.spaces.is_empty(), |menu| menu.label("Teamspaces"));
            ctx.spaces.iter().fold(menu, |menu, space| {
                let name = SharedString::from(space.name.clone());
                menu.item("LayoutGrid", name, go(Where::Teamspace(space.id.clone())))
            })
        })
    }

    fn kinds(&self) -> Rc<dyn Fn(Menu) -> Menu> {
        let (set, now) = (self.setter(Some(Key::Kind)), self.filters.kind);
        Rc::new(move |menu| {
            let kinds = std::iter::once(None).chain(Kind::ALL.into_iter().map(Some));
            kinds.fold(menu.width(px(200.)), |menu, kind| {
                let run = set(Rc::new(move |filters| Filters { kind, ..filters }));
                menu.plain(kind.map_or("Everything", Kind::label), move |window, cx| {
                    run(window, cx)
                })
                .checked(kind == now)
            })
        })
    }

    fn times(&self) -> Rc<dyn Fn(Menu) -> Menu> {
        let (set, now) = (self.setter(Some(Key::Edited)), self.filters.edited);
        Rc::new(move |menu| {
            Edited::NAMED.into_iter().fold(menu.width(px(200.)), |menu, edited| {
                let run = set(Rc::new(move |filters| Filters { edited: Some(edited), ..filters }));
                menu.item("Calendar", edited.label(), move |window, cx| run(window, cx))
                    .checked(now == Some(edited))
            })
        })
    }

    fn sorts(&self) -> Rc<dyn Fn(Menu) -> Menu> {
        let (set, now) = (self.setter(None), self.filters.sort);
        Rc::new(move |menu| {
            Sort::ALL.into_iter().fold(menu.width(px(200.)), |menu, sort| {
                let run = set(Rc::new(move |filters| Filters { sort, ..filters }));
                menu.plain(sort.label(), move |window, cx| run(window, cx)).checked(sort == now)
            })
        })
    }

    fn more(&self) -> Rc<dyn Fn(Menu) -> Menu> {
        let (kinds, times, sorts) = (self.kinds(), self.times(), self.sorts());
        let editors = self.people(Key::EditedBy, "Last edited by");
        let (favorites, shared) = (self.filters.favorites, self.filters.shared);
        let sort = self.filters.sort.label();
        let favorite = self.setter(Some(Key::Favorites))(Rc::new(move |filters| Filters {
            favorites: !favorites,
            ..filters
        }));
        let share = self.setter(Some(Key::Shared))(Rc::new(move |filters| Filters {
            shared: !shared,
            ..filters
        }));
        Rc::new(move |menu| {
            let (kinds, times, sorts) = (kinds.clone(), times.clone(), sorts.clone());
            let (editors, favorite, share) = (editors.clone(), favorite.clone(), share.clone());
            menu.width(px(220.))
                .submenu("LayoutGrid", "Type", move |menu| kinds(menu))
                .submenu("Calendar", "Last edited", move |menu| times(menu))
                .submenu("PenLine", "Last edited by", move |menu| editors(menu))
                .rule()
                .item("Star", "Favourites", move |window, cx| favorite(window, cx))
                .checked(favorites)
                .item("Share2", "Shared with me", move |window, cx| share(window, cx))
                .checked(shared)
                .rule()
                .submenu("ArrowDownUp", format!("Sort: {sort}"), move |menu| sorts(menu))
        })
    }

    /// When it was edited and by whom, for the search page's own button.
    fn edits(&self) -> Rc<dyn Fn(Menu) -> Menu> {
        let (times, now) = (self.times(), self.filters.edited);
        let editors = self.people(Key::EditedBy, "Last edited by");
        let (set, at) = (self.setter(Some(Key::Edited)), self.spots.edited.clone());
        Rc::new(move |menu| {
            let (editors, set, at) = (editors.clone(), set.clone(), at.clone());
            let days = match now {
                Some(Edited::Between(from, to)) => [from, to],
                _ => [None, None],
            };
            times(menu.label("Last edited"))
                .width(px(220.))
                .item("Calendar", "Custom range…", move |window, cx| {
                    let set = set.clone();
                    let apply = Rc::new(move |from, to, window: &mut Window, cx: &mut App| {
                        let edited = Some(Edited::Between(from, to));
                        set(Rc::new(move |filters| Filters { edited, ..filters }))(window, cx);
                    });
                    let range = cx.new(|cx| Range::new(days, apply, window, cx));
                    open_popover(Place::around(at.bounds()), range, window, cx);
                })
                .checked(matches!(now, Some(Edited::Between(..))))
                .rule()
                .submenu("PenLine", "Last edited by", move |menu| editors(menu))
        })
    }

    /// The search page's two rows (filter-bar.tsx): what kind of thing and the order, then
    /// every filter.
    pub fn draw_page(&self, cx: &App) -> gpui_kit::Div {
        let theme = cx.theme();
        let (wash, active) = (theme.bg_hover, theme.bg_active);
        let (strong, dim, faint) = (theme.text_primary, theme.text_secondary, theme.text_tertiary);
        let (edge, tint, ink) = (theme.border, theme.accent_bg, theme.accent_text);
        let ring = theme.focus_ring();
        let filters = self.filters;
        // `on` is the background and ink it keeps while it's the picked one.
        let quiet = |id: &'static str, spot: Option<&Spot>, on: Option<(Hsla, Hsla)>| {
            let (open, ring) = (spot.is_some_and(Spot::is_open), ring.clone());
            let ((lit, over), rest) = (on.unwrap_or((wash, strong)), on.map_or(dim, |on| on.1));
            div()
                .id(id)
                .role(Role::Button)
                .tab_index(0)
                .focus_visible(move |style| style.shadow(ring.clone()))
                .relative()
                .h(px(28.))
                .flex_none()
                .flex()
                .items_center()
                .text_size(px(13.))
                .text_color(rest)
                .when(open || on.is_some(), |this| this.bg(lit))
                .cursor_pointer()
                .hover(move |style| style.bg(lit).text_color(over))
                .children(spot.map(Spot::mark))
        };
        let kinds = std::iter::once(None).chain(Kind::ALL.into_iter().map(Some));
        let kinds = kinds.enumerate().map(|(ix, kind)| {
            let on = kind == filters.kind;
            let run =
                self.setter(Some(Key::Kind))(Rc::new(move |filters| Filters { kind, ..filters }));
            let id = ["all", "pages", "rows", "databases", "bases"][ix];
            quiet(id, None, on.then_some((active, strong)))
                .role(Role::Tab)
                .aria_selected(on)
                .rounded(px(6.))
                .px(px(10.))
                .when(on, |this| this.font_weight(FontWeight::MEDIUM))
                .child(kind.map_or("All", Kind::label))
                .on_click(move |_, window, cx| run(window, cx))
        });
        let sort = {
            let (at, menu) = (self.spots.sort.clone(), self.sorts());
            let label = filters.sort.label();
            quiet("sort", Some(&self.spots.sort), None)
                .aria_label(SharedString::from(format!("Sort: {label}")))
                .rounded(px(6.))
                .gap(px(4.))
                .px(px(8.))
                .child(icon("ArrowDownUp").size(px(13.)))
                .child(label)
                .child(icon("ChevronDown").size(px(12.)).color(faint))
                .on_click(move |_, window, cx| {
                    Menu::show(Place::below(&at).end(), window, cx, |start| {
                        menu(start.label("Sort by"))
                    });
                })
        };
        let pill = |id: &'static str,
                    spot: Option<&Spot>,
                    name: IconName,
                    label: &'static str,
                    on: bool| {
            quiet(id, spot, on.then_some((tint, ink)))
                .rounded_full()
                .border_1()
                .border_color(if on { transparent_black() } else { edge })
                .gap(px(6.))
                .px(px(9.))
                .child(icon(name).size(px(13.)))
                .child(label)
        };
        let choose = |id: &'static str,
                      spot: &Spot,
                      name: IconName,
                      label: &'static str,
                      menu: Rc<dyn Fn(Menu) -> Menu>| {
            let at = spot.clone();
            pill(id, Some(spot), name, label, false)
                .child(div().mr(px(-2.)).opacity(0.6).child(icon("ChevronDown").size(px(11.))))
                .on_click(move |_, window, cx| Menu::show(&at, window, cx, |start| menu(start)))
                .into_any_element()
        };
        let chip = |id: &'static str,
                    spot: &Spot,
                    name: IconName,
                    key: Key,
                    hint: &'static str,
                    menu: Rc<dyn Fn(Menu) -> Menu>| {
            self.chip(id, spot, name, key, hint, menu, cx).h(px(28.)).into_any_element()
        };
        let flip = |id: &'static str,
                    name: IconName,
                    label: &'static str,
                    key: Key,
                    on: bool,
                    set: Set| {
            let run = self.setter(Some(key))(set);
            pill(id, None, name, label, on)
                .aria_selected(on)
                .when(on, |this| this.child(div().mr(px(-2.)).child(icon("X").size(px(12.)))))
                .on_click(move |_, window, cx| run(window, cx))
        };
        let spots = self.spots;
        let place = match &filters.place {
            Some(place) => {
                let name = if *place == Where::Private { "Lock" } else { "LayoutGrid" };
                let hint = "Change where to look";
                chip("where", &spots.place, name, Key::Where, hint, self.places())
            }
            None => choose("where", &spots.place, "LayoutGrid", "In", self.places()),
        };
        let people = self.people(Key::CreatedBy, "Created by");
        let created = if filters.created_by.is_some() {
            let hint = "Change who created it";
            chip("created", &spots.created, "User", Key::CreatedBy, hint, people)
        } else {
            choose("created", &spots.created, "User", "Created by", people)
        };
        let edited = if filters.edited.is_some() {
            let hint = "Change when it was edited";
            chip("edited", &spots.edited, "Calendar", Key::Edited, hint, self.edits())
        } else {
            choose("edited", &spots.edited, "Calendar", "Edited", self.edits())
        };
        let editor = filters.edited_by.as_ref().map(|_| {
            let menu = self.people(Key::EditedBy, "Last edited by");
            let hint = "Change who edited it last";
            chip("editor", &spots.editor, "PenLine", Key::EditedBy, hint, menu)
        });
        let (only, stars, shared) = (filters.title_only, filters.favorites, filters.shared);
        let titles: Set = Rc::new(move |filters| Filters { title_only: !only, ..filters });
        let favorites: Set = Rc::new(move |filters| Filters { favorites: !stars, ..filters });
        let sharing: Set = Rc::new(move |filters| Filters { shared: !shared, ..filters });
        let clear = (filters.count() > 0).then(|| {
            let (change, sort) = (self.change.clone(), filters.sort);
            quiet("clear-filters", None, None)
                .ml_auto()
                .rounded(px(6.))
                .px(px(8.))
                .child("Clear")
                .on_click(move |_, window, cx| {
                    let all = Key::ALL.into_iter().map(Some).collect();
                    change(Filters { sort, ..Filters::default() }, all, window, cx);
                })
        });
        div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        div()
                            .flex_1()
                            .min_w_0()
                            .flex()
                            .flex_wrap()
                            .items_center()
                            .gap(px(2.))
                            .children(kinds),
                    )
                    .child(sort),
            )
            .child(
                div()
                    .flex()
                    .flex_wrap()
                    .items_center()
                    .gap(px(6.))
                    .child(place)
                    .child(created)
                    .child(edited)
                    .children(editor)
                    .child(flip("titles", "Type", "Titles only", Key::TitleOnly, only, titles))
                    .child(flip("stars", "Star", "Favourites", Key::Favorites, stars, favorites))
                    .child(flip("shared", "Share2", "Shared with me", Key::Shared, shared, sharing))
                    .children(clear),
            )
    }

    /// The filters themselves, for the caller to lay out in a row.
    pub fn draw(&self, cx: &App) -> gpui_kit::Div {
        let theme = cx.theme();
        let faint = theme.text_tertiary;
        let filters = self.filters;
        let only = filters.title_only;
        let titles = self.setter(Some(Key::TitleOnly))(Rc::new(move |filters| Filters {
            title_only: !only,
            ..filters
        }));
        let titles = self
            .button("title-only", None, only, cx)
            .when_some(self.first, |this, first| this.track_focus(first))
            .aria_selected(only)
            .child(div().font_weight(FontWeight::MEDIUM).child("Aa"))
            .child("Title only")
            .on_click(move |_, window, cx| titles(window, cx));
        let spots = self.spots;
        let created = if filters.created_by.is_some() {
            let menu = self.people(Key::CreatedBy, "Created by");
            let hint = "Change who created it";
            self.chip("created", &spots.created, "User", Key::CreatedBy, hint, menu, cx)
                .into_any_element()
        } else {
            let menu = self.people(Key::CreatedBy, "Created by");
            let mark = icon("User").size(px(15.)).into_any_element();
            self.opener("created", &spots.created, mark, "Created by", menu, cx).into_any_element()
        };
        let place = if let Some(place) = &filters.place {
            let name = if *place == Where::Private { "Lock" } else { "LayoutGrid" };
            let hint = "Change where to look";
            self.chip("where", &spots.place, name, Key::Where, hint, self.places(), cx)
                .into_any_element()
        } else {
            let mark = page_icon(None, "FileText", px(15.)).into_any_element();
            self.opener("where", &spots.place, mark, "In", self.places(), cx).into_any_element()
        };
        let kind = filters.kind.map(|_| {
            let hint = "Change the type";
            self.chip("kind", &spots.kind, "LayoutGrid", Key::Kind, hint, self.kinds(), cx)
        });
        let edited = filters.edited.map(|_| {
            let hint = "Change when it was edited";
            self.chip("edited", &spots.edited, "Calendar", Key::Edited, hint, self.times(), cx)
        });
        let editor = filters.edited_by.as_ref().map(|_| {
            let menu = self.people(Key::EditedBy, "Last edited by");
            let hint = "Change who edited it last";
            self.chip("editor", &spots.editor, "PenLine", Key::EditedBy, hint, menu, cx)
        });
        let flag = |id: &'static str, name: IconName, key: Key, label: &'static str| {
            let clear =
                self.setter(Some(key))(Rc::new(move |filters: Filters| filters.without(key)));
            self.button(id, None, true, cx)
                .aria_label(SharedString::from(format!("Remove filter: {label}")))
                .child(icon(name).size(px(14.)))
                .child(label)
                .on_click(move |_, window, cx| clear(window, cx))
        };
        let more = {
            let (at, menu) = (spots.more.clone(), self.more());
            self.button("more-filters", Some(&spots.more), false, cx)
                .text_color(faint)
                .child(icon("Plus").size(px(15.)))
                .child("Filter")
                .on_click(move |_, window, cx| Menu::show(&at, window, cx, |start| menu(start)))
        };
        let clear = (filters.count() > 0).then(|| {
            let (change, sort) = (self.change.clone(), filters.sort);
            self.button("clear-filters", None, false, cx).ml_auto().child("Clear").on_click(
                move |_, window, cx| {
                    let all = Key::ALL.into_iter().map(Some).collect();
                    change(Filters { sort, ..Filters::default() }, all, window, cx);
                },
            )
        });
        div()
            .flex()
            .items_center()
            .gap(px(4.))
            .child(titles)
            .child(created)
            .child(place)
            .children(kind)
            .children(edited)
            .children(editor)
            .children(
                filters.favorites.then(|| flag("favorites", "Star", Key::Favorites, "Favourites")),
            )
            .children(
                filters.shared.then(|| flag("shared", "Share2", Key::Shared, "Shared with me")),
            )
            .child(more)
            .children(clear)
    }
}

/// So a page named by a filter reads as its title.
pub fn page_name(ctx: &Context, id: &str) -> Option<Arc<str>> {
    let (_, title) = ctx.here.as_ref().filter(|(here, _)| &**here == id)?;
    Some(if title.is_empty() { "Untitled".into() } else { title.clone() })
}
