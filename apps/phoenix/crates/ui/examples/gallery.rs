//! Every shared piece in one window: how each looks, and how it's asked for.
//! `cargo run -p phoenix-ui --example gallery`, with `dark` after it for the dark theme.

use gpui_kit::base::input::InputState;
use gpui_kit::{
    App, AppContext, Context, Entity, IntoElement, ParentElement, Render, Styled, Window,
    WindowBounds, WindowOptions, div, px, size,
};
use phoenix_ui::dates::DateStyle;
use phoenix_ui::*;

struct Gallery {
    spots: [Spot; 8],
    text: Entity<InputState>,
    on: bool,
    pick: &'static str,
    amount: f32,
    dates: Dates,
}

impl Gallery {
    fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        Self {
            spots: Default::default(),
            text: cx.new(|cx| InputState::new(window, cx).placeholder("Search pages")),
            on: true,
            pick: "one",
            amount: 40.,
            dates: Dates::default(),
        }
    }

    fn menu(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let say = |text: &'static str| {
            move |_: &mut Window, cx: &mut App| {
                Toast::new(text).action("Undo", |_, cx| Toast::new("Undone").show(cx)).show(cx);
            }
        };
        Menu::show(&self.spots[0], window, cx, |menu| {
            menu.heading("Sam Rivers", Some("@sam".into()))
                .rule()
                .item("Copy", "Copy link", say("Link copied"))
                .keys("mod+shift+l")
                .item("Star", "Favourite", say("Added to favourites"))
                .checked(true)
                .submenu("Palette", "Colour", |menu| {
                    COLORS.iter().fold(menu.label("Colour"), |menu, (color, label)| {
                        menu.plain(*label, |_, _| {})
                            .mark(move |_, cx| color_swatch(color, false, cx))
                    })
                })
                .toggle("Small text", false, |_, _, _| {})
                .item("Lock", "Lock page", |_, _| {})
                .description("Nobody can change it by accident")
                .item("Move", "Move to", |_, _| {})
                .disabled(true)
                .rule()
                .item("Trash2", "Delete", say("Moved to trash"))
                .danger()
        });
    }

    fn list(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let rows = (0..5000)
            .map(|ix| {
                PickRow::new(ix.to_string(), format!("Row {ix}"))
                    .section(if ix < 3 { "Suggested" } else { "Everything" })
                    .mark(|_, _| icon("FileText"))
                    .hint("Page")
            })
            .collect();
        let list = cx.new(|cx| {
            PickList::new(rows, window, cx)
                .multiple()
                .on_pick(|id, _, cx| Toast::new(format!("Picked {id}")).show(cx))
                .on_create("Create", |text, _, cx| {
                    Toast::new(format!("Created {text}")).success().show(cx)
                })
        });
        open_popover(&self.spots[1], list, window, cx);
    }

    fn dates(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let this = cx.weak_entity();
        let value = self.dates;
        let picker = cx.new(|cx| {
            let change = move |dates, _: &mut Window, cx: &mut App| {
                let _ = this.update(cx, |this, _| this.dates = dates);
            };
            DatePicker::new(value, DateStyle::default(), change, window, cx)
        });
        open_popover(&self.spots[2], picker, window, cx);
    }

    fn confirm(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        Confirm::new("Delete this page?")
            .detail("It goes to the trash, where you can restore it for 30 days.")
            .action("Delete")
            .ask(window, cx, |_, cx| Toast::new("Deleted").error().show(cx));
    }
}

impl Render for Gallery {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let [menu, list, dates, emoji, icons, ..] = self.spots.clone();
        let row = || div().flex().flex_wrap().items_center().gap(px(8.));
        let choices = || [Choice::new("one", "One"), Choice::new("two", "Two").icon("Star")];
        let pick = cx.listener(|this, value: &gpui_kit::SharedString, _, cx| {
            this.pick = if value == "one" { "one" } else { "two" };
            cx.notify();
        });
        let pick = std::rc::Rc::new(pick);
        let again = pick.clone();
        let flip = cx.listener(|this, on: &bool, _, cx| {
            this.on = *on;
            cx.notify();
        });
        let flip = std::rc::Rc::new(flip);
        let flop = flip.clone();
        let slide = cx.listener(|this, to: &f32, _, cx| {
            this.amount = *to;
            cx.notify();
        });
        let theme = cx.theme();
        div()
            .size_full()
            .p(px(24.))
            .flex()
            .flex_col()
            .gap(px(16.))
            .bg(theme.bg_primary)
            .text_color(theme.text_primary)
            .font_family(SANS)
            .text_size(px(14.))
            .line_height(px(21.))
            .child(
                row()
                    .child(
                        Button::new("menu", "Menu")
                            .spot(&menu)
                            .on_click(cx.listener(|this, _, window, cx| this.menu(window, cx))),
                    )
                    .child(
                        Button::new("list", "Pick list")
                            .spot(&list)
                            .on_click(cx.listener(|this, _, window, cx| this.list(window, cx))),
                    )
                    .child(
                        Button::new("dates", "Dates")
                            .spot(&dates)
                            .on_click(cx.listener(|this, _, window, cx| this.dates(window, cx))),
                    )
                    .child(Button::new("emoji", "Emoji").spot(&emoji).on_click(
                        move |_, window, cx| {
                            let picker = cx.new(|cx| EmojiPicker::new(window, cx));
                            open_popover(&emoji, picker, window, cx);
                        },
                    ))
                    .child(Button::new("icons", "Icons").spot(&icons).on_click(
                        move |_, window, cx| {
                            let picker = cx.new(|cx| IconPicker::new(None, window, cx));
                            open_popover(&icons, picker, window, cx);
                        },
                    ))
                    .child(
                        Button::new("confirm", "Confirm")
                            .on_click(cx.listener(|this, _, window, cx| this.confirm(window, cx))),
                    ),
            )
            .child(
                row()
                    .child(Button::new("a", "Primary").kind(ButtonKind::Primary))
                    .child(Button::new("b", "Soft").kind(ButtonKind::SoftPrimary))
                    .child(Button::new("c", "Outline").icon("Plus"))
                    .child(Button::new("d", "Ghost").kind(ButtonKind::Ghost))
                    .child(Button::new("e", "Subtle").kind(ButtonKind::Subtle))
                    .child(Button::new("f", "Danger").kind(ButtonKind::Danger))
                    .child(Button::new("g", "Delete").kind(ButtonKind::DangerFill))
                    .child(Button::new("h", "Small").small())
                    .child(Button::new("i", "Off").disabled(true))
                    .child(IconButton::new("j", "Star", "Favourite").keys("mod+shift+f")),
            )
            .child(
                row()
                    .child(
                        div()
                            .w(px(260.))
                            .child(TextInput::new(&self.text).icon("Search").clearable()),
                    )
                    .child(
                        div().w(px(160.)).child(
                            Select::new("boxed", "Boxed", self.pick, choices())
                                .boxed()
                                .on_change(move |value, window, cx| pick(&value, window, cx)),
                        ),
                    )
                    .child(
                        Select::new("inline", "Inline", self.pick, choices())
                            .on_change(move |value, window, cx| again(&value, window, cx)),
                    ),
            )
            .child(
                row()
                    .child(
                        Checkbox::new("check", "Check", self.on)
                            .on_change(move |on, window, cx| flip(&on, window, cx)),
                    )
                    .child(
                        Switch::new("switch", "Switch", self.on)
                            .on_change(move |on, window, cx| flop(&on, window, cx)),
                    )
                    .child(
                        div().w(px(160.)).child(
                            Slider::new("slider", "Slider", self.amount)
                                .on_change(move |to, window, cx| slide(&to, window, cx)),
                        ),
                    )
                    .child(div().w(px(160.)).child(Segments::new("seg", self.pick, choices())))
                    .child(RadioGroup::new("radio", self.pick, choices())),
            )
            .child(
                row()
                    .children(COLORS.map(|(color, label)| Chip::new(label, color)))
                    .child(Chip::new("In progress", "blue").status())
                    .child(Chip::new("Done", "green").status().small())
                    .child(Chip::new("Design", "pink").on_remove(|_, _| {})),
            )
            .child(
                row()
                    .child(div().w(px(220.)).child(ColorGrid::new("grid", "blue", |_, _, _| {})))
                    .child(
                        div().flex_1().child(
                            EmptyState::new("Nothing here yet")
                                .icon("FileText")
                                .description("Pages you make show up here.")
                                .action(Button::new("make", "New page"))
                                .compact(),
                        ),
                    ),
            )
    }
}

fn main() {
    gpui_kit::application().with_assets(Assets).run(|cx| {
        gpui_kit::init(cx);
        let dark = std::env::args().any(|arg| arg == "dark");
        init(if dark { Mode::Dark } else { Mode::Light }, cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::centered(None, size(px(960.), px(720.)), cx)),
            ..Default::default()
        };
        let opened =
            gpui_kit::open_window(options, cx, |window, cx| cx.new(|cx| Gallery::new(window, cx)));
        opened.detach();
    });
}
