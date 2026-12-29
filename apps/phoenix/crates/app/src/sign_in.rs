use gpui_kit::base::input::{Input, InputEvent, InputState};
use gpui_kit::{
    AppContext, AsyncApp, Context, Entity, EventEmitter, Focusable, FontWeight, IntoElement,
    ParentElement, Render, SharedString, Styled, Subscription, Task, Window, div,
    prelude::FluentBuilder, px,
};
use phoenix_client::{Client, SignInError};
use phoenix_ui::{ActiveTheme, Button, ButtonKind, field, icon};

pub struct SignedIn;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Busy {
    No,
    Password,
    /// Waiting on the browser.
    Browser,
}

pub struct SignIn {
    client: Client,
    login: Entity<InputState>,
    password: Entity<InputState>,
    busy: Busy,
    problem: Option<(SharedString, SharedString)>,
    attempt: Task<()>,
    _subscriptions: [Subscription; 2],
}

impl EventEmitter<SignedIn> for SignIn {}

impl SignIn {
    pub fn new(
        client: Client,
        problem: Option<SharedString>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let login = cx.new(|cx| InputState::new(window, cx));
        let password = cx.new(|cx| InputState::new(window, cx).masked(true));
        let enter = |this: &mut Self, _: Entity<InputState>, event: &InputEvent, cx: &mut Context<Self>| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                this.with_password(cx);
            } else {
                cx.notify();
            }
        };
        let subscriptions = [cx.subscribe(&login, enter), cx.subscribe(&password, enter)];
        login.update(cx, |login, cx| login.focus(window, cx));
        Self {
            client,
            login,
            password,
            busy: Busy::No,
            problem: problem.map(|text| (text, SharedString::default())),
            attempt: Task::ready(()),
            _subscriptions: subscriptions,
        }
    }

    fn with_password(&mut self, cx: &mut Context<Self>) {
        let (login, password) = (self.login.read(cx).value(), self.password.read(cx).value());
        if self.busy == Busy::Password || login.trim().is_empty() || password.is_empty() {
            return;
        }
        self.busy = Busy::Password;
        self.problem = None;
        let attempt = self.client.sign_in_with_password(&login, &password);
        self.attempt = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let result = attempt.await;
            let _ = this.update(cx, |this, cx| this.finished(result, cx));
        });
        cx.notify();
    }

    fn with_browser(&mut self, cx: &mut Context<Self>) {
        self.busy = Busy::Browser;
        self.problem = None;
        let client = self.client.clone();
        let listening = client.begin_browser_sign_in();
        // Replacing the task drops the last attempt, and with it the port it was listening on.
        self.attempt = cx.spawn(async move |this, cx: &mut AsyncApp| {
            let result = match listening.await {
                Ok(attempt) => {
                    cx.update(|cx| cx.open_url(attempt.url.as_str()));
                    client.finish_browser_sign_in(attempt).await
                }
                Err(error) => Err(error),
            };
            let _ = this.update(cx, |this, cx| this.finished(result, cx));
        });
        cx.notify();
    }

    fn cancel(&mut self, cx: &mut Context<Self>) {
        self.attempt = Task::ready(());
        self.busy = Busy::No;
        cx.notify();
    }

    fn finished(&mut self, result: Result<(), SignInError>, cx: &mut Context<Self>) {
        match result {
            // Stays busy: what follows is loading the workspace, and this view goes away.
            Ok(()) => cx.emit(SignedIn),
            Err(error) => {
                self.busy = Busy::No;
                self.problem = Some((error.title.into(), error.message.into()));
            }
        }
        cx.notify();
    }

    fn labelled(
        &self,
        label: &'static str,
        input: &Entity<InputState>,
        window: &Window,
        cx: &Context<Self>,
    ) -> impl IntoElement + use<> {
        let focused = input.focus_handle(cx).is_focused(window);
        div()
            .flex()
            .flex_col()
            .gap(px(6.))
            .child(
                div()
                    .text_size(px(13.))
                    .line_height(px(19.5))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(cx.theme().text_secondary)
                    .child(label),
            )
            .child(field(focused, cx).child(Input::new(input)))
    }
}

impl Render for SignIn {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = cx.theme();
        let (primary, secondary, faint, line) =
            (theme.text_primary, theme.text_secondary, theme.text_tertiary, theme.border);
        let (danger, danger_edge) = (theme.danger_text, theme.danger.opacity(0.3));
        let waiting = self.busy == Busy::Browser;
        let rule = || div().flex_1().h(px(1.)).bg(line);
        div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .bg(theme.bg_primary)
            .child(
                div()
                    .w(px(360.))
                    .flex()
                    .flex_col()
                    .child(
                        div()
                            .ml(px(-4.))
                            .mb(px(24.))
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(icon("Easel").size(px(34.)).color(primary))
                            .child(
                                div()
                                    .text_size(px(18.))
                                    .line_height(px(27.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .child("Easel"),
                            ),
                    )
                    .child(
                        div()
                            .mb(px(24.))
                            .text_size(px(24.))
                            .line_height(px(30.))
                            .font_family(phoenix_ui::HEADING)
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Welcome back.")
                            .child(div().text_color(secondary).child("Sign in to Easel")),
                    )
                    .when_some(self.problem.clone(), |this, (title, message)| {
                        this.child(
                            div()
                                .mb(px(16.))
                                .px(px(12.))
                                .py(px(10.))
                                .rounded(px(6.))
                                .border_1()
                                .border_color(danger_edge)
                                .text_size(px(13.))
                                .line_height(px(19.5))
                                .child(div().text_color(danger).font_weight(FontWeight::MEDIUM).child(title))
                                .when(!message.is_empty(), |this| {
                                    this.child(div().text_color(secondary).child(message))
                                }),
                        )
                    })
                    .child(
                        Button::new("browser", if waiting { "Finish in your browser…" } else { "Continue in your browser" })
                            .kind(ButtonKind::Primary)
                            .height(px(36.))
                            .wide()
                            .busy(waiting)
                            .on_click(cx.listener(|this, _, _, cx| this.with_browser(cx))),
                    )
                    .when(waiting, |this| {
                        this.child(
                            div().mt(px(8.)).flex().justify_center().child(
                                Button::new("cancel", "Cancel")
                                    .kind(ButtonKind::Ghost)
                                    .on_click(cx.listener(|this, _, _, cx| this.cancel(cx))),
                            ),
                        )
                    })
                    .child(
                        div()
                            .my(px(20.))
                            .flex()
                            .items_center()
                            .gap(px(12.))
                            .text_size(px(12.))
                            .line_height(px(18.))
                            .text_color(faint)
                            .child(rule())
                            .child("or")
                            .child(rule()),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap(px(12.))
                            .child(self.labelled("Username", &self.login, window, cx))
                            .child(self.labelled("Password", &self.password, window, cx))
                            .child(
                                div().pt(px(4.)).child(
                                    Button::new("password", "Sign in with password")
                                        .height(px(36.))
                                        .wide()
                                        .busy(self.busy == Busy::Password)
                                        .on_click(
                                            cx.listener(|this, _, _, cx| this.with_password(cx)),
                                        ),
                                ),
                            ),
                    ),
            )
    }
}
