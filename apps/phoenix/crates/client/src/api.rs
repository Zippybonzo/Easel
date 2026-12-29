//! The calls screens make, one method each. Add yours in a file of its own beside this one.

use crate::http::{Client, Reply};
use phoenix_model::{DocumentSnapshot, Me, OpenPage, Sidebar, SidebarNode, Trail};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

#[derive(Debug, Deserialize)]
pub struct Created {
    pub id: Arc<str>,
}

impl Client {
    pub fn me(&self) -> Reply<Me> {
        self.get("/api/me")
    }

    pub fn sidebar(&self) -> Reply<Sidebar> {
        self.get("/api/sidebar")
    }

    /// The pages directly under one, as the sidebar lists them.
    pub fn page_children(&self, id: &str) -> Reply<Vec<SidebarNode>> {
        self.get(&format!("/api/pages/{id}/children?tree=1"))
    }

    pub fn page(&self, id: &str) -> Reply<OpenPage> {
        self.get(&format!("/api/pages/{id}"))
    }

    pub fn page_document(&self, id: &str) -> Reply<DocumentSnapshot> {
        self.get(&format!("/api/pages/{id}/document"))
    }

    pub fn page_trail(&self, id: &str) -> Reply<Trail> {
        self.get(&format!("/api/pages/{id}/breadcrumbs"))
    }

    /// A new private page.
    pub fn create_page(&self) -> Reply<Created> {
        let body = json!({ "parentType": "workspace_private", "parentId": null });
        self.send(Method::POST, "/api/pages", &body)
    }

    pub fn rename_page(&self, id: &str, title: &str) -> Reply<Value> {
        self.send(Method::PATCH, &format!("/api/pages/{id}"), &json!({ "title": title }))
    }
}
