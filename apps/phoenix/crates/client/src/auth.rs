use crate::http::{Client, Error, Result, SESSION_COOKIE};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use reqwest::Method;
use reqwest::header::{CONTENT_TYPE, LOCATION, ORIGIN, SET_COOKIE};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::future::Future;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::time::timeout;
use url::Url;

/// How long to wait for someone to finish in the browser.
const PATIENCE: Duration = Duration::from_secs(10 * 60);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SignInError {
    pub title: &'static str,
    pub message: &'static str,
}

const fn error(title: &'static str, message: &'static str) -> SignInError {
    SignInError { title, message }
}

const UNKNOWN: SignInError = error("Sign-in failed", "Something went wrong signing in. Try again.");
const UNREACHABLE: SignInError =
    error("Couldn’t reach the server", "Check your connection and try again.");
const EXPIRED: SignInError = error("Sign-in expired", "That sign-in attempt expired. Try again.");

/// The server's own words for each code (app/(auth)/login/page.tsx).
fn for_code(code: &str) -> SignInError {
    match code {
        "guild" => error(
            "You are not in this workspace yet",
            "Join the workspace’s Discord server and sign in again, or ask an admin for an invite link.",
        ),
        "banned" => error(
            "Access removed",
            "This account can’t sign in to Easel. If that’s a mistake, ask a workspace admin.",
        ),
        "password" => error(
            "Wrong username or password",
            "Check both and try again. Accounts lock for 15 minutes after five failed attempts.",
        ),
        "locked" => error(
            "Account temporarily locked",
            "Too many failed attempts. Wait 15 minutes, or sign in with your browser.",
        ),
        "rate" => error("Too many attempts", "Wait a few minutes, then try again."),
        _ => UNKNOWN,
    }
}

impl From<Error> for SignInError {
    fn from(problem: Error) -> Self {
        match problem {
            Error::Offline(_) => UNREACHABLE,
            Error::Refused { status: 400, .. } => EXPIRED,
            Error::Refused { status: 403, .. } => for_code("banned"),
            _ => UNKNOWN,
        }
    }
}

/// A sign-in under way in the browser. Dropping it stops listening.
pub struct BrowserSignIn {
    /// Open this.
    pub url: Url,
    listener: TcpListener,
    verifier: String,
    state: String,
}

impl Client {
    /// Posts the sign-in page's own form. On success the client is signed in.
    pub fn sign_in_with_password(
        &self,
        login: &str,
        password: &str,
    ) -> impl Future<Output = std::result::Result<(), SignInError>> + Send + use<> {
        let client = self.clone();
        let form = [
            ("login", login.trim().to_string()),
            ("password", password.to_string()),
            ("redirect", "/".to_string()),
        ];
        let work = self.run(async move {
            let response = client
                .inner
                .http
                .post(client.url("/auth/password"))
                .header(ORIGIN, client.inner.base.origin().ascii_serialization())
                .form(&form)
                .send()
                .await?;
            let location = response
                .headers()
                .get(LOCATION)
                .and_then(|value| value.to_str().ok())
                .map(|value| client.url(value));
            if let Some(target) = &location
                && target.path() == "/login"
            {
                let code = target
                    .query_pairs()
                    .find(|(name, _)| name == "error")
                    .map(|(_, value)| value.into_owned())
                    .unwrap_or_default();
                return Ok(Err(for_code(&code)));
            }
            let session = response
                .headers()
                .get_all(SET_COOKIE)
                .iter()
                .filter_map(|value| value.to_str().ok())
                .find_map(|cookie| {
                    let (name, rest) = cookie.split_once('=')?;
                    (name == SESSION_COOKIE)
                        .then(|| rest.split(';').next().unwrap_or(rest).to_string())
                });
            match session {
                Some(session) if location.is_some() => {
                    client.set_session(Some(&session));
                    Ok(Ok(()))
                }
                _ if response.status().is_server_error() => Ok(Err(UNREACHABLE)),
                _ => Ok(Err(UNKNOWN)),
            }
        });
        async move { work.await? }
    }

    /// Starts listening for the browser's answer (see server/auth/native.ts).
    pub fn begin_browser_sign_in(
        &self,
    ) -> impl Future<Output = std::result::Result<BrowserSignIn, SignInError>> + Send + use<> {
        let base = self.url("/auth/native");
        let work = self.run(async move {
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|e| Error::Unexpected(e.to_string()))?;
            let port = listener.local_addr().map_err(|e| Error::Unexpected(e.to_string()))?.port();
            let (verifier, state) = (secret(), secret());
            let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
            let mut url = base;
            url.query_pairs_mut()
                .append_pair("port", &port.to_string())
                .append_pair("challenge", &challenge)
                .append_pair("state", &state);
            Ok(BrowserSignIn { url, listener, verifier, state })
        });
        async move { Ok(work.await?) }
    }

    /// Waits for the person to finish in the browser. On success the client is signed in.
    pub fn finish_browser_sign_in(
        &self,
        attempt: BrowserSignIn,
    ) -> impl Future<Output = std::result::Result<(), SignInError>> + Send + use<> {
        let client = self.clone();
        let done = self.url("/auth/native?done=1");
        let work = self.run(async move {
            let Ok(code) = timeout(PATIENCE, wait_for_code(&attempt, &done)).await else {
                return Ok(Err(EXPIRED));
            };
            #[derive(Deserialize)]
            struct Token {
                session: String,
            }
            let token: Token = client
                .send(
                    Method::POST,
                    "/auth/native/token",
                    &serde_json::json!({ "code": code?, "verifier": attempt.verifier }),
                )
                .await?;
            client.set_session(Some(&token.session));
            Ok(Ok(()))
        });
        async move { work.await? }
    }

    /// Ends the session on the server too, if it answers. It ends here either way.
    pub fn sign_out(&self) -> impl Future<Output = ()> + Send + use<> {
        let request =
            self.request(Method::POST, "/api/auth/logout").header(CONTENT_TYPE, "application/json");
        self.set_session(None);
        self.set_workspace(None);
        let work = self.run(async move { Ok(request.send().await?.status()) });
        async move {
            let _ = work.await;
        }
    }
}

fn secret() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>())
}

/// Answers whatever connects until something brings the right state. Anything on this machine can
/// knock on the port, so a wrong request is turned away rather than ending the wait.
async fn wait_for_code(attempt: &BrowserSignIn, done: &Url) -> Result<String> {
    loop {
        let (mut stream, _) =
            attempt.listener.accept().await.map_err(|e| Error::Unexpected(e.to_string()))?;
        let code = timeout(Duration::from_secs(5), read_code(&mut stream, &attempt.state)).await;
        let code = code.ok().flatten();
        let answer = match &code {
            Some(_) => format!(
                "HTTP/1.1 303 See Other\r\nLocation: {done}\r\nReferrer-Policy: no-referrer\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            ),
            None => {
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()
            }
        };
        let _ = stream.write_all(answer.as_bytes()).await;
        let _ = stream.shutdown().await;
        if let Some(code) = code {
            return Ok(code);
        }
    }
}

async fn read_code(stream: &mut TcpStream, state: &str) -> Option<String> {
    let mut head = Vec::new();
    let mut chunk = [0; 2048];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 || head.len() > 16 * 1024 {
            return None;
        }
        head.extend_from_slice(&chunk[..n]);
    }
    let line = std::str::from_utf8(&head).ok()?.lines().next()?;
    code_from(line, state)
}

/// The code in `GET /?code=…&state=… HTTP/1.1`, if the state is ours.
fn code_from(request_line: &str, state: &str) -> Option<String> {
    let path = request_line.strip_prefix("GET ")?.split(' ').next()?;
    let url = Url::parse("http://127.0.0.1").ok()?.join(path).ok()?;
    let find = |name: &str| url.query_pairs().find(|(n, _)| n == name).map(|(_, v)| v.into_owned());
    (url.path() == "/" && find("state")? == state).then(|| find("code"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_code_only_with_our_state() {
        let line = |q: &str| format!("GET /?{q} HTTP/1.1");
        assert_eq!(code_from(&line("code=v1.a%2Bb&state=s"), "s").as_deref(), Some("v1.a+b"));
        assert_eq!(code_from(&line("code=x&state=other"), "s"), None);
        assert_eq!(code_from(&line("code=x"), "s"), None);
        assert_eq!(code_from("POST /?code=x&state=s HTTP/1.1", "s"), None);
        assert_eq!(code_from("GET /favicon.ico HTTP/1.1", "s"), None);
    }
}
