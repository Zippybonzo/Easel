//! Easel Phoenix: Easel's native desktop client. See docs/phoenix.md.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod images;
mod launch;
mod screens;
mod shell;
mod sidebar;
mod sign_in;
mod tabs;
mod title_bar;

use gpui_kit::{
    App, AsyncApp, Bounds, SharedString, TitlebarOptions, WindowBounds, WindowDecorations,
    WindowOptions, point, px, size,
};
use phoenix_client::Client;
use phoenix_core::Config;
use phoenix_ui::{Mode, Theme};
use shell::Shell;
use std::time::Instant;

fn main() -> anyhow::Result<()> {
    let started = Instant::now();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("EASEL_PHOENIX_LOG")
                .unwrap_or_else(|_| "warn,phoenix=info".into()),
        )
        .init();
    // Kept before anything can move the file.
    phoenix_desktop::update::program()?;
    let mut config = Config::from_env()?;
    let Some(launch) = launch::begin(&mut config)? else {
        return Ok(());
    };
    let client = Client::new(config.server.clone())?;
    let app = gpui_kit::application().with_assets(phoenix_ui::Assets);
    launch.hear(&app);
    app.run(move |cx: &mut App| {
        let mut saved = config.load();
        gpui_kit::init(cx);
        phoenix_ui::init(Mode::from_name(&saved.theme), cx);
        phoenix_editor::bind_keys(cx);
        shell::bind_keys(cx);
        phoenix_search::bind_keys(cx);
        images::install(client.clone(), cx);
        cx.set_global(config);
        launch.install(&mut saved, cx);
        phoenix_core::start_updates(client.clone(), cx);
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        let options = window_options(&saved, cx);
        let opened = gpui_kit::open_window(options, cx, move |window, cx| {
            Theme::follow_system(window);
            Shell::new(client, saved, started, window, cx)
        });
        cx.spawn(async move |cx: &mut AsyncApp| {
            if let Err(error) = opened.await {
                tracing::error!(%error, "couldn't open a window");
                cx.update(|cx| cx.quit());
            }
        })
        .detach();
        cx.activate(true);
    });
    Ok(())
}

fn window_options(saved: &phoenix_core::Saved, cx: &App) -> WindowOptions {
    let bounds = match saved.window {
        Some(place) => {
            let bounds = Bounds::new(
                point(px(place.x), px(place.y)),
                size(px(place.width.max(640.)), px(place.height.max(420.))),
            );
            // The screen it was on may be gone.
            let on_screen = cx.displays().iter().any(|d| d.bounds().intersects(&bounds));
            let bounds = if on_screen { bounds } else { Bounds::centered(None, bounds.size, cx) };
            if place.maximized {
                WindowBounds::Maximized(bounds)
            } else {
                WindowBounds::Windowed(bounds)
            }
        }
        None => WindowBounds::centered(None, size(px(1280.), px(860.)), cx),
    };
    WindowOptions {
        window_bounds: Some(bounds),
        titlebar: Some(TitlebarOptions {
            title: Some(SharedString::from("Easel Phoenix")),
            appears_transparent: true,
            traffic_light_position: Some(point(px(16.), px(15.))),
        }),
        app_owns_titlebar_drag: true,
        window_decorations: Some(WindowDecorations::Client),
        window_min_size: Some(size(px(640.), px(420.))),
        app_id: Some("me.zippee.easel.phoenix".into()),
        ..Default::default()
    }
}
