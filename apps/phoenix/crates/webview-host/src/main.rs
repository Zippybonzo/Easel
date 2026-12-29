//! Linux's webviews, in a program of their own: commands come in on stdin and events go out on
//! stdout, a line of JSON each. It ends when Phoenix does, because stdin does.

#[cfg(target_os = "linux")]
fn main() {
    use std::io::{BufRead, Write};

    // Phoenix's window is an X11 one, under Wayland too.
    // SAFETY: nothing else is running yet.
    unsafe {
        std::env::set_var("GDK_BACKEND", "x11");
        std::env::set_var("GDK_SCALE", "1");
        std::env::set_var("GDK_DPI_SCALE", "1");
    }
    let say = |event: phoenix_webview_host::Event| {
        let mut out = std::io::stdout().lock();
        let line = serde_json::to_string(&event).unwrap_or_default();
        if writeln!(out, "{line}").and_then(|()| out.flush()).is_err() {
            std::process::exit(0);
        }
    };
    if gtk::init().is_err() {
        std::process::exit(1);
    }
    let mut host = phoenix_webview_host::Host::new(std::env::args_os().nth(1).map(Into::into), say);
    let (send, commands) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            match serde_json::from_str(&line) {
                Ok(command) => {
                    if send.send(command).is_err() {
                        break;
                    }
                    gtk::glib::MainContext::default().wakeup();
                }
                Err(error) => eprintln!("phoenix-webview: {error}"),
            }
        }
        std::process::exit(0);
    });
    say(phoenix_webview_host::Event::Ready);
    loop {
        gtk::main_iteration();
        while let Ok(command) = commands.try_recv() {
            host.run(command);
        }
    }
}

#[cfg(not(target_os = "linux"))]
fn main() {}
