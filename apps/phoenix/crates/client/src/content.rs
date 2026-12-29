//! What the page editor asks for: who and what can be mentioned, things made from the slash menu,
//! files, and links to other sites.

use crate::http::{Client, Error, Reply, Result, answer, parse};
use phoenix_model::PageIcon;
use reqwest::Method;
use reqwest::header::CONTENT_TYPE;
use serde::{Deserialize, Deserializer};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use url::form_urlencoded::byte_serialize;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub id: Arc<str>,
    pub name: Arc<str>,
    #[serde(default)]
    pub username: Arc<str>,
    #[serde(default)]
    pub avatar_url: Option<Arc<str>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Members {
    users: Vec<Member>,
}

/// Who's around a page already, by id.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Around {
    pub involved: Vec<Arc<str>>,
    pub shared_with: Vec<Arc<str>>,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(default)]
pub struct FoundPage {
    #[serde(alias = "pageId")]
    pub id: Arc<str>,
    pub title: Arc<str>,
    #[serde(alias = "icon_json", deserialize_with = "icon")]
    pub icon: Option<PageIcon>,
    pub kind: Arc<str>,
    #[serde(rename = "noAccess")]
    pub no_access: bool,
    pub archived: bool,
}

/// An icon as JSON, or as the JSON's text the way it's stored. One this version can't read is none.
fn icon<'de, D: Deserializer<'de>>(from: D) -> std::result::Result<Option<PageIcon>, D::Error> {
    let value = match Value::deserialize(from)? {
        Value::String(text) => serde_json::from_str(&text).unwrap_or_default(),
        value => value,
    };
    Ok(serde_json::from_value(value).ok())
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Found {
    #[serde(alias = "pages")]
    hits: Vec<FoundPage>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewDatabase {
    pub database_id: Arc<str>,
    pub view_id: Arc<str>,
}

#[derive(Debug, Deserialize)]
pub struct NewBase {
    pub id: Arc<str>,
    pub name: Arc<str>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Uploaded {
    pub id: Arc<str>,
    pub name: String,
    pub size: u64,
    pub mime: String,
}

impl Uploaded {
    /// Where it is on the server.
    pub fn path(&self) -> String {
        format!("/api/files/{}", self.id)
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Presigned {
    file_id: Arc<str>,
    url: Option<String>,
    #[serde(default)]
    headers: Option<HashMap<String, String>>,
    #[serde(default)]
    deduped: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LinkPreview {
    pub title: Option<String>,
    pub description: Option<String>,
    pub image_url: Option<String>,
    pub favicon: Option<String>,
}

/// Where a synced block's original is, or `None` if it was deleted, and how many places it's in.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct SyncedOriginal {
    pub block: Option<Value>,
    pub places: u32,
}

fn escaped(text: &str) -> String {
    byte_serialize(text.as_bytes()).collect()
}

impl Client {
    pub fn members(&self) -> Reply<Vec<Member>> {
        let reply = self.get::<Members>("/api/members");
        Box::pin(async move { Ok(reply.await?.users) })
    }

    pub fn around_page(&self, page: &str) -> Reply<Around> {
        self.get(&format!("/api/pages/{page}/mentions"))
    }

    /// They hear of it if they're still mentioned there a minute later.
    pub fn mentioned(&self, page: &str, person: &str, block: &str) -> Reply<Value> {
        let body = json!({ "userId": person, "blockId": block });
        self.send(Method::POST, &format!("/api/pages/{page}/mentions"), &body)
    }

    pub fn recent_pages(&self) -> Reply<Vec<FoundPage>> {
        self.get("/api/pages/recent")
    }

    /// Pages whose title has these words.
    pub fn pages_titled(&self, words: &str, most: usize) -> Reply<Vec<FoundPage>> {
        let words = escaped(words);
        let reply = self.get::<Found>(&format!("/api/search?q={words}&limit={most}&titleOnly=1"));
        Box::pin(async move { Ok(reply.await?.hits) })
    }

    /// What these pages are called now.
    pub fn look_up_pages(&self, ids: &[Arc<str>]) -> Reply<Vec<FoundPage>> {
        let reply = self.get::<Found>(&format!("/api/pages/lookup?ids={}", ids.join(",")));
        Box::pin(async move { Ok(reply.await?.hits) })
    }

    /// A page under another. `blocks` is what to put on it, or null for nothing.
    pub fn create_page_in(&self, parent: &str, title: &str, blocks: Value) -> Reply<Arc<str>> {
        let body = json!({ "parentType": "page", "parentId": parent, "title": title });
        let (client, made) = (self.clone(), self.send(Method::POST, "/api/pages", &body));
        Box::pin(async move {
            let made: crate::Created = made.await?;
            if blocks.as_array().is_some_and(|blocks| !blocks.is_empty()) {
                let path = format!("/api/pages/{}/document", made.id);
                let body = json!({ "blocks": blocks });
                client.send::<Value>(Method::PUT, &path, &body).await?;
            }
            Ok(made.id)
        })
    }

    pub fn create_database_in(
        &self,
        parent: &str,
        layout: &str,
        inline: bool,
    ) -> Reply<NewDatabase> {
        let body = json!({
            "parentType": "page", "parentId": parent, "title": "", "isInline": inline,
            "layout": layout,
        });
        self.send(Method::POST, "/api/databases", &body)
    }

    pub fn create_base_in(&self, parent: &str) -> Reply<NewBase> {
        #[derive(Deserialize)]
        struct Made {
            base: NewBase,
        }
        let body = json!({ "parentType": "page", "parentId": parent, "name": "Untitled base" });
        let reply = self.send::<Made>(Method::POST, "/api/bases", &body);
        Box::pin(async move { Ok(reply.await?.base) })
    }

    pub fn link_preview(&self, url: &str) -> Reply<LinkPreview> {
        self.get(&format!("/api/bookmark?url={}", escaped(url)))
    }

    /// Whether a site lets itself be shown inside another. `None` if it couldn't be found out.
    pub fn can_frame(&self, url: &str) -> Reply<Option<bool>> {
        #[derive(Deserialize)]
        struct Verdict {
            frameable: Option<bool>,
        }
        let reply = self.get::<Verdict>(&format!("/api/embed/check?url={}", escaped(url)));
        Box::pin(async move { Ok(reply.await?.frameable) })
    }

    pub fn synced_original(&self, page: &str, block: &str, count: bool) -> Reply<SyncedOriginal> {
        let count = if count { "?count=1" } else { "" };
        self.get(&format!("/api/pages/{page}/synced/{block}{count}"))
    }

    pub fn upload_file(&self, path: PathBuf) -> Reply<Uploaded> {
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned());
        let client = self.clone();
        self.run(async move {
            let bytes = tokio::fs::read(&path)
                .await
                .map_err(|error| Error::Unexpected(format!("Couldn’t read the file: {error}")))?;
            client.put_file(name.unwrap_or_else(|| "file".into()), bytes).await
        })
    }

    pub fn upload_bytes(&self, name: String, bytes: Vec<u8>) -> Reply<Uploaded> {
        let client = self.clone();
        self.run(async move { client.put_file(name, bytes).await })
    }

    async fn put_file(&self, name: String, bytes: Vec<u8>) -> Result<Uploaded> {
        let (size, mime) = (bytes.len() as u64, mime_of(&name).to_string());
        let hash =
            Sha256::digest(&bytes).iter().map(|byte| format!("{byte:02x}")).collect::<String>();
        let body = json!({ "name": name, "mime": mime, "size": size, "sha256": hash });
        let place: Presigned = self.send(Method::POST, "/api/files/presign", &body).await?;
        let id = place.file_id;
        if !place.deduped {
            let url = place.url.unwrap_or_else(|| format!("/api/files/{id}/upload"));
            let mut put = self.request(Method::PUT, &url);
            for (name, value) in place.headers.unwrap_or_default() {
                put = put.header(name, value);
            }
            answer(put.header(CONTENT_TYPE, &mime).body(bytes).send().await?).await?;
            let done = self.request(Method::POST, &format!("/api/files/{id}/complete"));
            let done: Value = parse(&answer(done.send().await?).await?)?;
            if done["status"] == "failed" {
                return Err(Error::Unexpected("The file didn’t arrive. Try again.".into()));
            }
        }
        Ok(Uploaded { id, name, size, mime })
    }
}

/// What a file is, going by its name.
pub fn mime_of(name: &str) -> &'static str {
    let ending = name.rsplit_once('.').map_or("", |(_, ending)| ending).to_lowercase();
    match ending.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "heic" => "image/heic",
        "bmp" => "image/bmp",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" | "oga" => "audio/ogg",
        "flac" => "audio/flac",
        "pdf" => "application/pdf",
        "txt" | "log" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "zip" => "application/zip",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_pages_from_either_list() {
        let recent = r#"[{"id":"a","title":"One","icon_json":"{\"type\":\"emoji\",\"emoji\":\"🗺️\"}","kind":"page"}]"#;
        let recent: Vec<FoundPage> = serde_json::from_str(recent).unwrap();
        assert_eq!(recent[0].icon, Some(PageIcon::Emoji { emoji: "🗺️".into() }));
        let hits = r#"{"hits":[{"pageId":"b","title":"Two","icon":{"type":"new"},"kind":"database","snippet":"x"}],"nextOffset":null}"#;
        let hits: Found = serde_json::from_str(hits).unwrap();
        assert_eq!((hits.hits[0].id.as_ref(), &hits.hits[0].icon), ("b", &None));
        let looked = r#"{"pages":[{"id":"c","title":"No access","noAccess":true}]}"#;
        let looked: Found = serde_json::from_str(looked).unwrap();
        assert!(looked.hits[0].no_access);
    }
}
