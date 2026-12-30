use bytes::Bytes;
use futures::future::BoxFuture;
use parking_lot::RwLock;
use reqwest::header::{ACCEPT, CONTENT_TYPE, COOKIE, HeaderValue};
use reqwest::{Method, StatusCode};
use serde::Serialize;
use serde::de::DeserializeOwned;
use sha2::{Digest, Sha256};
use std::future::Future;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::runtime::Runtime;
use url::Url;

pub(crate) const SESSION_COOKIE: &str = "easel_session";

pub type Result<T> = std::result::Result<T, Error>;

/// An answer on its way. Dropping it cancels the request.
pub type Reply<T> = BoxFuture<'static, Result<T>>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Error {
    /// The server couldn't be reached, or isn't answering properly.
    Offline(String),
    /// The session has ended.
    SignedOut,
    /// The server said no. `message` is meant for people.
    Refused { status: u16, message: String },
    /// An answer this version doesn't understand.
    Unexpected(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Offline(_) => write!(f, "Couldn’t reach Easel. Check your connection."),
            Self::SignedOut => write!(f, "You’ve been signed out."),
            Self::Refused { message, .. } => write!(f, "{message}"),
            Self::Unexpected(_) => write!(f, "Something went wrong. Try again."),
        }
    }
}

impl std::error::Error for Error {}

impl From<reqwest::Error> for Error {
    fn from(error: reqwest::Error) -> Self {
        if error.is_decode() {
            Self::Unexpected(error.to_string())
        } else {
            Self::Offline(error.to_string())
        }
    }
}

/// One server, and who is signed in to it. Cheap to clone; every clone shares the session.
#[derive(Clone)]
pub struct Client {
    pub(crate) inner: Arc<Inner>,
}

pub(crate) struct Inner {
    pub(crate) base: Url,
    pub(crate) http: reqwest::Client,
    pub(crate) session: RwLock<Option<Arc<str>>>,
    workspace: RwLock<Option<Arc<str>>>,
    runtime: Option<Runtime>,
}

impl Drop for Inner {
    fn drop(&mut self) {
        // The last clone can go from inside one of the runtime's own tasks.
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

impl Client {
    pub fn new(base: Url) -> anyhow::Result<Self> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("easel-net")
            .enable_all()
            .build()?;
        let http = reqwest::Client::builder()
            .user_agent(concat!("EaselPhoenix/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .pool_idle_timeout(Duration::from_secs(90))
            // A page answers with a redirect to sign in; an API caller wants to know, not follow.
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Self {
            inner: Arc::new(Inner {
                base,
                http,
                session: RwLock::new(None),
                workspace: RwLock::new(None),
                runtime: Some(runtime),
            }),
        })
    }

    pub fn base(&self) -> &Url {
        &self.inner.base
    }

    /// The page at `path` as the browser would open it.
    pub fn url(&self, path: &str) -> Url {
        self.inner.base.join(path).unwrap_or_else(|_| self.inner.base.clone())
    }

    pub fn session(&self) -> Option<Arc<str>> {
        self.inner.session.read().clone()
    }

    pub fn set_session(&self, session: Option<&str>) {
        *self.inner.session.write() = session.map(Into::into);
    }

    /// The workspace every request is about.
    pub fn set_workspace(&self, id: Option<&str>) {
        *self.inner.workspace.write() = id.map(Into::into);
    }

    pub fn workspace(&self) -> Option<Arc<str>> {
        self.inner.workspace.read().clone()
    }

    pub(crate) fn runtime(&self) -> &Runtime {
        self.inner.runtime.as_ref().expect("the runtime lives as long as the client")
    }

    /// Runs `work` on the network threads. Dropping the future stops it.
    pub(crate) fn run<T: Send + 'static>(
        &self,
        work: impl Future<Output = Result<T>> + Send + 'static,
    ) -> Reply<T> {
        let task = AbortOnDrop(self.runtime().spawn(work));
        Box::pin(async move {
            let mut task = task;
            (&mut task.0).await.unwrap_or_else(|e| Err(Error::Unexpected(e.to_string())))
        })
    }

    pub fn get<T: DeserializeOwned + Send + 'static>(&self, path: &str) -> Reply<T> {
        self.call(Method::GET, path, None)
    }

    /// The answer as it came, for keeping on disk as well as reading.
    pub fn get_bytes(&self, path: &str) -> Reply<Bytes> {
        let request = self.request(Method::GET, path);
        self.run(async move { answer(request.send().await?).await })
    }

    /// Fetches a file into `to`, which has to come out `size` bytes long with that SHA-256. It
    /// goes without the session: it's a download anyone may have.
    pub fn download(&self, url: &Url, to: PathBuf, size: u64, sha256: String) -> Reply<()> {
        let request = self.inner.http.get(url.clone()).timeout(Duration::from_secs(30 * 60));
        self.run(async move {
            let failed = |error: std::io::Error| Error::Unexpected(error.to_string());
            let mut response = request.send().await?;
            if !response.status().is_success() {
                return Err(Error::Offline(format!("HTTP {}", response.status())));
            }
            let mut file = tokio::fs::File::create(&to).await.map_err(failed)?;
            let mut hash = Sha256::new();
            let mut had = 0;
            while let Some(chunk) = response.chunk().await? {
                had += chunk.len() as u64;
                if had > size {
                    break;
                }
                hash.update(&chunk);
                file.write_all(&chunk).await.map_err(failed)?;
            }
            file.flush().await.map_err(failed)?;
            let digest: String = hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
            if had != size || digest != sha256 {
                return Err(Error::Unexpected("the download isn't what was listed".into()));
            }
            Ok(())
        })
    }

    pub fn send<T: DeserializeOwned + Send + 'static>(
        &self,
        method: Method,
        path: &str,
        body: &impl Serialize,
    ) -> Reply<T> {
        self.call(method, path, serde_json::to_vec(body).ok())
    }

    fn call<T: DeserializeOwned + Send + 'static>(
        &self,
        method: Method,
        path: &str,
        body: Option<Vec<u8>>,
    ) -> Reply<T> {
        let mut request = self.request(method, path);
        if let Some(body) = body {
            request = request.header(CONTENT_TYPE, "application/json").body(body);
        }
        self.run(async move { parse(&answer(request.send().await?).await?) })
    }

    pub(crate) fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        let url = self.url(path);
        // `path` can be a whole address out of a document. Nobody else gets the session.
        let ours = url.origin() == self.inner.base.origin();
        let mut request = self.inner.http.request(method, url).header(ACCEPT, "application/json");
        if !ours {
            return request;
        }
        if let Some(cookie) = self.cookie() {
            request = request.header(COOKIE, cookie);
        }
        if let Some(workspace) = self.workspace() {
            request = request.header("x-easel-workspace", workspace.as_ref());
        }
        request
    }

    pub(crate) fn cookie(&self) -> Option<HeaderValue> {
        let session = self.session()?;
        let mut value = HeaderValue::from_str(&format!("{SESSION_COOKIE}={session}")).ok()?;
        value.set_sensitive(true);
        Some(value)
    }
}

struct AbortOnDrop<T>(tokio::task::JoinHandle<T>);

impl<T> Drop for AbortOnDrop<T> {
    fn drop(&mut self) {
        self.0.abort();
    }
}

pub(crate) fn parse<T: DeserializeOwned>(body: &[u8]) -> Result<T> {
    // A 204 reads as null, for callers that expect nothing back.
    let body = if body.is_empty() { b"null" } else { body };
    serde_json::from_slice(body).map_err(|e| Error::Unexpected(e.to_string()))
}

pub(crate) async fn answer(response: reqwest::Response) -> Result<Bytes> {
    let status = response.status();
    let body = response.bytes().await?;
    if status.is_success() {
        return Ok(body);
    }
    if status == StatusCode::UNAUTHORIZED {
        return Err(Error::SignedOut);
    }
    if status.is_server_error() && serde_json::from_slice::<serde_json::Value>(&body).is_err() {
        return Err(Error::Offline(format!("HTTP {status}")));
    }
    Err(Error::Refused { status: status.as_u16(), message: message(&body) })
}

/// `{ "error": { "message": … } }`, or `{ "error": … }` from older routes.
fn message(body: &[u8]) -> String {
    let value: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let error = &value["error"];
    error["message"]
        .as_str()
        .or_else(|| error.as_str())
        .or_else(|| value["message"].as_str())
        .unwrap_or("Something went wrong. Try again.")
        .to_string()
}
