use crate::{after, why};
use gpui_kit::{App, AsyncApp, Entity};
use phoenix_client::{Client, Error, Method};
use phoenix_core::{Parent, Store, store};
use phoenix_ui::Toast;
use serde::Deserialize;
use std::sync::Arc;

/// Where a page was before a move, so undoing it puts it back exactly.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Origin {
    parent_type: Arc<str>,
    parent_id: Option<Arc<str>>,
    index: usize,
}

#[derive(Deserialize)]
pub(crate) struct Moved {
    pub from: Origin,
    to: Named,
}

#[derive(Deserialize)]
struct Named {
    title: String,
}

pub(crate) fn ask(
    client: &Client,
    id: &str,
    to: &Parent,
    index: Option<usize>,
) -> phoenix_client::Reply<Moved> {
    let mut body = to.json();
    if let Some(index) = index {
        body["index"] = index.into();
    }
    client.send(Method::POST, &format!("/api/pages/{id}/move"), &body)
}

/// Moves a page on screen at once. `index` counts the pages already there, without this one.
pub fn move_page(id: &Arc<str>, to: Parent, index: Option<usize>, cx: &mut App) {
    let store = store(cx);
    let id = id.clone();
    let was = store.read(cx).node(&id).and_then(Parent::of);
    let (reply, before) = store.update(cx, |store, cx| {
        let before = store.tree();
        store.begin_change();
        show_moved(store, &id, &to, index.unwrap_or(usize::MAX), cx);
        (ask(&store.client, &id, &to, index), before)
    });
    after(reply, cx, move |answer, cx| {
        store.update(cx, |store, cx| {
            if answer.is_err() {
                store.put_back(before, cx);
            }
            settle(store, &id, cx);
        });
        match answer {
            // Changing the order is easily changed back.
            Ok(_) if was.as_ref() == Some(&to) => {}
            Ok(moved) => {
                Toast::new(format!("Moved to {}", moved.to.title))
                    .action("Undo", move |_, cx| {
                        undo(vec![(id.clone(), moved.from.clone())], |_| {}, cx);
                    })
                    .show(cx);
            }
            Err(error) => Toast::new(why(&error, "Couldn’t move the page")).error().show(cx),
        }
    });
}

fn show_moved(
    store: &mut Store,
    id: &Arc<str>,
    to: &Parent,
    index: usize,
    cx: &mut gpui_kit::Context<Store>,
) {
    let known = store.node(id).cloned();
    let taken = store.take_node(id, false, cx).or(known);
    if let Some(node) = taken {
        store.put_node(node, to, index, cx);
        store.land(id, cx);
    }
}

/// The trail over an open page says where it is.
fn settle(store: &mut Store, id: &Arc<str>, cx: &mut gpui_kit::Context<Store>) {
    store.end_change(cx);
    if store.page(id).is_some() {
        store.refresh_page(id, cx).detach();
    }
}

/// Takes moves back, the last first: each one's index counted the pages as they were just before.
pub(crate) fn undo(
    moves: Vec<(Arc<str>, Origin)>,
    done: impl FnOnce(&mut App) + 'static,
    cx: &mut App,
) {
    let store = store(cx);
    let many = moves.len() > 1;
    store.update(cx, |store, cx| {
        store.begin_change();
        for (id, from) in moves.iter().rev() {
            if let Some(to) = Parent::read(&from.parent_type, from.parent_id.as_ref()) {
                show_moved(store, id, &to, from.index, cx);
            }
        }
    });
    let client = store.read(cx).client.clone();
    cx.spawn(async move |cx: &mut AsyncApp| {
        let mut failed: Option<Error> = None;
        for (id, from) in moves.iter().rev() {
            let Some(to) = Parent::read(&from.parent_type, from.parent_id.as_ref()) else {
                continue;
            };
            if let Err(error) = ask(&client, id, &to, Some(from.index)).await {
                failed = Some(error);
                break;
            }
        }
        cx.update(|cx| {
            finish(&store, moves.iter().map(|(id, _)| id), cx);
            if let Some(error) = failed {
                let otherwise = if many {
                    "Couldn’t move the pages back"
                } else {
                    "Couldn’t move the page back"
                };
                Toast::new(why(&error, otherwise)).error().show(cx);
            }
            done(cx);
        });
    })
    .detach();
}

/// Looks again after several.
pub(crate) fn finish<'a>(
    store: &Entity<Store>,
    ids: impl Iterator<Item = &'a Arc<str>>,
    cx: &mut App,
) {
    store.update(cx, |store, cx| {
        store.end_change(cx);
        for id in ids {
            if store.page(id).is_some() {
                store.refresh_page(id, cx).detach();
            }
        }
    });
}

/// Several at once, one after the other so they keep their order. `then` hears how many got there
/// before anything went wrong, and what did.
pub(crate) fn move_many(
    ids: Vec<Arc<str>>,
    to: Parent,
    cx: &mut App,
    then: impl FnOnce(Vec<(Arc<str>, Origin)>, Option<Error>, &mut App) + 'static,
) {
    let store = store(cx);
    let before = store.update(cx, |store, cx| {
        let before = store.tree();
        store.begin_change();
        for id in &ids {
            show_moved(store, id, &to, usize::MAX, cx);
        }
        before
    });
    let client = store.read(cx).client.clone();
    cx.spawn(async move |cx: &mut AsyncApp| {
        let (mut made, mut failed) = (Vec::new(), None);
        for id in &ids {
            match ask(&client, id, &to, None).await {
                Ok(moved) => made.push((id.clone(), moved.from)),
                Err(error) => {
                    failed = Some(error);
                    break;
                }
            }
        }
        cx.update(|cx| {
            if failed.is_some() {
                store.update(cx, |store, cx| store.put_back(before, cx));
            }
            finish(&store, ids.iter(), cx);
            then(made, failed, cx);
        });
    })
    .detach();
}
