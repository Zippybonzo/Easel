//! A small box to type one thing in, hung off whatever asked for it.

use crate::data::Data;
use crate::value::rich;
use gpui_kit::base::input::{InputEvent, InputState};
use gpui_kit::{
    App, AppContext, Context, DismissEvent, Entity, EventEmitter, FocusHandle, Focusable,
    InteractiveElement, IntoElement, ParentElement, Pixels, Render, SharedString, Styled,
    Subscription, Window, div, px,
};
use phoenix_model::database::Id;
use phoenix_ui::{DIALOG_SMALL, Place, TextInput, open_dialog_at, open_popover};
use std::rc::Rc;

type Done = Rc<dyn Fn(SharedString, &mut Window, &mut App)>;

pub struct Prompt {
    state: Entity<InputState>,
    width: Pixels,
    /// Kept on Enter and when it's closed by a press elsewhere, but not on Escape.
    done: Option<Done>,
    _typing: Subscription,
}

impl EventEmitter<DismissEvent> for Prompt {}

impl Focusable for Prompt {
    fn focus_handle(&self, cx: &App) -> FocusHandle {
        self.state.focus_handle(cx)
    }
}

impl Prompt {
    pub fn new(
        placeholder: impl Into<SharedString>,
        value: SharedString,
        done: impl Fn(SharedString, &mut Window, &mut App) + 'static,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let before = value.clone();
        let state = cx.new(|cx| {
            let mut state =
                InputState::new(window, cx).placeholder(placeholder).default_value(value);
            state.select_all(window, cx);
            state
        });
        let typing = cx.subscribe_in(&state, window, move |this, state, event, window, cx| {
            let keep = match event {
                InputEvent::PressEnter { .. } => true,
                InputEvent::Blur => !state.read(cx).value().is_empty(),
                _ => return,
            };
            let text = SharedString::from(state.read(cx).value().trim().to_string());
            if let Some(done) = this.done.take()
                && keep
                && text != before
            {
                window.defer(cx, move |window, cx| done(text, window, cx));
            }
            cx.emit(DismissEvent);
        });
        Self { state, width: px(260.), done: Some(Rc::new(done)), _typing: typing }
    }

    pub fn width(mut self, width: Pixels) -> Self {
        self.width = width;
        self
    }
}

impl Render for Prompt {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .w(self.width)
            .p(px(8.))
            .capture_action(cx.listener(|this, _: &gpui_kit::base::input::Escape, _, _| {
                this.done = None;
            }))
            .child(TextInput::new(&self.state))
    }
}

pub fn text(
    place: impl Into<Place>,
    placeholder: impl Into<SharedString>,
    value: SharedString,
    window: &mut Window,
    cx: &mut App,
    done: impl Fn(SharedString, &mut Window, &mut App) + 'static,
) {
    let prompt = cx.new(|cx| Prompt::new(placeholder, value, done, window, cx));
    open_popover(place, prompt, window, cx);
}

/// Names a row that's just been added to a view without cells to type in.
pub fn name_row(data: &Entity<Data>, row: &Id, window: &mut Window, cx: &mut App) {
    let (data, row) = (data.clone(), row.clone());
    let done = move |title: SharedString, _: &mut Window, cx: &mut App| {
        data.update(cx, |data, cx| {
            let Some(property) = data.title_property().map(|p| p.id.clone()) else {
                return;
            };
            let edit = crate::data::Edit { row: row.clone(), property, value: rich(&title) };
            data.edit(vec![edit], cx);
        });
    };
    let prompt = cx.new(|cx| {
        Prompt::new("Name", SharedString::default(), done, window, cx).width(DIALOG_SMALL)
    });
    open_dialog_at(prompt, DIALOG_SMALL, 0.3, window, cx);
}
