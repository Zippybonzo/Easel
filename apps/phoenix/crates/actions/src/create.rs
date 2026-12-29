use crate::{after, why};
use gpui_kit::{App, Window};
use phoenix_client::Method;
use phoenix_core::{Parent, Route, go, store};
use phoenix_model::SidebarNode;
use phoenix_ui::Toast;
use serde_json::{Value, json};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum New {
    Page,
    Database,
    Base,
}

/// Makes one and opens it. It's in the sidebar by the time it opens.
pub fn create(what: New, parent: Parent, _: &mut Window, cx: &mut App) {
    let store = store(cx);
    let mut body = parent.json();
    let (path, title) = match what {
        New::Page => ("/api/pages", ""),
        New::Database => {
            body["title"] = "Untitled".into();
            body["layout"] = "table".into();
            ("/api/databases", "Untitled")
        }
        New::Base => {
            body["name"] = "Untitled base".into();
            ("/api/bases", "Untitled base")
        }
    };
    let reply = store.update(cx, |store, _| {
        // An answer about the tree from before this would take the new row away again.
        store.begin_change();
        store.client.send::<Value>(Method::POST, path, &body)
    });
    after(reply, cx, move |answer, cx| {
        let id = answer.as_ref().ok().and_then(|made| {
            let id = match what {
                New::Page => &made["id"],
                New::Database => &made["databaseId"],
                New::Base => &made["base"]["id"],
            };
            id.as_str().map(Arc::<str>::from)
        });
        store.update(cx, |store, cx| {
            if let Some(id) = &id {
                let kind = match what {
                    New::Page => "page",
                    New::Database => "database",
                    New::Base => "base",
                };
                let node = SidebarNode {
                    id: id.clone(),
                    title: title.into(),
                    kind: kind.into(),
                    ..SidebarNode::default()
                };
                store.put_node(node, &parent, usize::MAX, cx);
                if let Some(above) = parent.id() {
                    store.unfold(above, cx);
                }
            }
            store.end_change(cx);
        });
        match (id, answer) {
            (Some(id), _) => go(Route::Page(id), cx),
            (None, answer) => {
                let otherwise = match what {
                    New::Page => "Couldn’t create the page",
                    New::Database => "Couldn’t create the database",
                    New::Base => "Couldn’t create the base",
                };
                let text = answer.err().map_or(otherwise.into(), |error| why(&error, otherwise));
                Toast::new(text).error().show(cx);
            }
        }
    });
}

/// A new row in a database, opened as a page.
pub fn create_row(database: &str, cx: &mut App) {
    let store = store(cx);
    let path = format!("/api/databases/{database}/rows");
    let reply =
        store.read(cx).client.send::<Value>(Method::POST, &path, &json!({ "values": {} }));
    after(reply, cx, |answer, cx| match answer.as_ref().map(|made| made["row"]["id"].as_str()) {
        Ok(Some(id)) => go(Route::Page(id.into()), cx),
        Ok(None) => Toast::new("Couldn’t add a row").error().show(cx),
        Err(error) => Toast::new(why(error, "Couldn’t add a row")).error().show(cx),
    });
}
