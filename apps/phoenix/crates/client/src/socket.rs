use crate::http::Client;
use bytes::Bytes;
use futures::channel::mpsc;
use futures::{SinkExt, StreamExt};
use reqwest::header::COOKIE;
use std::time::Duration;
use tokio::time::{Instant, sleep, timeout};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{self, Message};

const PING_EVERY: Duration = Duration::from_secs(30);
/// Two missed answers: the connection is dead even if the system hasn't noticed.
const SILENCE: Duration = Duration::from_secs(70);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
const FIRST_RETRY_MS: u64 = 500;
const LONGEST_RETRY_MS: u64 = 30_000;

/// Why a socket won't come back by itself.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Close {
    SignedOut,
    /// Whatever it showed was unshared or deleted.
    AccessEnded,
    Unavailable(String),
}

#[derive(Clone, Debug)]
pub enum SocketEvent {
    /// Connected, for the first time or again: say hello.
    Open,
    Binary(Bytes),
    Text(String),
    /// Connection lost. It is already trying again.
    Lost,
    /// Gone for good; no events follow.
    Closed(Close),
}

enum Command {
    Send(Message),
    Retry,
}

/// A connection that keeps itself alive and reconnects. Dropping it closes it.
pub struct Socket {
    commands: mpsc::UnboundedSender<Command>,
}

impl Socket {
    /// Queued frames only go out while connected; after a drop, [`SocketEvent::Open`] is the cue
    /// to catch up instead.
    pub fn send(&self, frame: impl Into<Bytes>) {
        let _ = self.commands.unbounded_send(Command::Send(Message::Binary(frame.into())));
    }

    pub fn send_text(&self, text: impl Into<String>) {
        let _ = self.commands.unbounded_send(Command::Send(Message::text(text.into())));
    }

    /// Skips the wait before the next attempt, for when the network has just come back.
    pub fn retry_now(&self) {
        let _ = self.commands.unbounded_send(Command::Retry);
    }
}

impl Client {
    pub fn socket(&self, path: &str) -> (Socket, mpsc::UnboundedReceiver<SocketEvent>) {
        let (commands, inbox) = mpsc::unbounded();
        let (events, outbox) = mpsc::unbounded();
        let mut url = self.url(path);
        let scheme = if url.scheme() == "https" { "wss" } else { "ws" };
        let _ = url.set_scheme(scheme);
        // Not the client itself: an open socket shouldn't keep a signed-out client alive.
        let cookie = self.cookie();
        self.runtime().spawn(run(url.to_string(), cookie, inbox, events));
        (Socket { commands }, outbox)
    }
}

async fn run(
    url: String,
    cookie: Option<reqwest::header::HeaderValue>,
    mut inbox: mpsc::UnboundedReceiver<Command>,
    events: mpsc::UnboundedSender<SocketEvent>,
) {
    let mut failures = 0u32;
    loop {
        match connect(&url, cookie.clone()).await {
            Ok(stream) => {
                let opened = Instant::now();
                if events.unbounded_send(SocketEvent::Open).is_err() {
                    return;
                }
                match pump(stream, &mut inbox, &events).await {
                    Ended::Dropped => return,
                    Ended::Closed(close) => {
                        let _ = events.unbounded_send(SocketEvent::Closed(close));
                        return;
                    }
                    Ended::Lost => {}
                }
                if opened.elapsed() > Duration::from_secs(10) {
                    failures = 0;
                }
                if events.unbounded_send(SocketEvent::Lost).is_err() {
                    return;
                }
            }
            Err(Some(close)) => {
                let _ = events.unbounded_send(SocketEvent::Closed(close));
                return;
            }
            Err(None) => {}
        }
        let wait = sleep(backoff(failures));
        failures += 1;
        tokio::pin!(wait);
        loop {
            tokio::select! {
                _ = &mut wait => break,
                command = inbox.next() => match command {
                    Some(Command::Retry) => break,
                    // Written while offline; the hello after reconnecting covers it.
                    Some(Command::Send(_)) => {}
                    None => return,
                },
            }
        }
    }
}

fn backoff(failures: u32) -> Duration {
    let ms = (FIRST_RETRY_MS << failures.min(6)).min(LONGEST_RETRY_MS);
    // Spread out, so a server restart isn't met by everyone at once.
    Duration::from_millis(ms / 2 + rand::random_range(0..=ms / 2))
}

type Stream =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn connect(
    url: &str,
    cookie: Option<reqwest::header::HeaderValue>,
) -> Result<Stream, Option<Close>> {
    let mut request = url.into_client_request().map_err(|_| None)?;
    if let Some(cookie) = cookie {
        request.headers_mut().insert(COOKIE, cookie);
    }
    match timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(request)).await {
        Ok(Ok((stream, _))) => Ok(stream),
        Ok(Err(tungstenite::Error::Http(response))) => Err(match response.status().as_u16() {
            401 => Some(Close::SignedOut),
            403 | 404 => Some(Close::AccessEnded),
            _ => None,
        }),
        _ => Err(None),
    }
}

enum Ended {
    /// Our side let go of it.
    Dropped,
    Lost,
    Closed(Close),
}

async fn pump(
    mut stream: Stream,
    inbox: &mut mpsc::UnboundedReceiver<Command>,
    events: &mpsc::UnboundedSender<SocketEvent>,
) -> Ended {
    let mut ping = tokio::time::interval_at(Instant::now() + PING_EVERY, PING_EVERY);
    let mut heard = Instant::now();
    loop {
        tokio::select! {
            command = inbox.next() => match command {
                Some(Command::Send(message)) => {
                    if stream.send(message).await.is_err() {
                        return Ended::Lost;
                    }
                }
                Some(Command::Retry) => {}
                None => {
                    let _ = timeout(Duration::from_secs(2), stream.close(None)).await;
                    return Ended::Dropped;
                }
            },
            _ = ping.tick() => {
                if heard.elapsed() > SILENCE || stream.send(Message::text("ping")).await.is_err() {
                    return Ended::Lost;
                }
            }
            message = stream.next() => {
                heard = Instant::now();
                let event = match message {
                    Some(Ok(Message::Binary(frame))) => SocketEvent::Binary(frame),
                    Some(Ok(Message::Text(text))) if text.as_str() == "pong" => continue,
                    Some(Ok(Message::Text(text))) => SocketEvent::Text(text.to_string()),
                    Some(Ok(Message::Close(frame))) => {
                        let (code, reason) = frame
                            .map(|f| (u16::from(f.code), f.reason.to_string()))
                            .unwrap_or_default();
                        return match code {
                            1008 => Ended::Closed(Close::Unavailable(reason)),
                            4403 => Ended::Closed(Close::AccessEnded),
                            _ => Ended::Lost,
                        };
                    }
                    Some(Ok(_)) => continue,
                    Some(Err(_)) | None => return Ended::Lost,
                };
                if events.unbounded_send(event).is_err() {
                    return Ended::Dropped;
                }
            }
        }
    }
}
