use gpui_kit::{App, AppContext};
use phoenix_client::Client;
use phoenix_core::{Config, try_store};
use phoenix_ui::Images;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::Arc;

/// Pictures come from disk if they've been seen before, and the server otherwise. Uploads never
/// change under the same address, so what's on disk is always right.
pub fn install(client: Client, cx: &mut App) {
    Images::install(
        Arc::new(move |address, cx| {
            let own = cx
                .global::<Config>()
                .server
                .join(&address)
                .is_ok_and(|url| url.origin() == client.base().origin());
            let mut hash = DefaultHasher::new();
            address.hash(&mut hash);
            let name = format!("img-{:016x}", hash.finish());
            let cache = try_store(cx).filter(|_| own).map(|store| store.read(cx).cache.clone());
            let client = client.clone();
            cx.background_spawn(async move {
                if let Some(bytes) = cache.as_ref().and_then(|cache| cache.read(&name)) {
                    return Some(bytes);
                }
                let bytes = client.get_bytes(&address).await.ok()?.to_vec();
                if let Some(cache) = cache {
                    cache.write(&name, &bytes);
                }
                Some(bytes)
            })
        }),
        cx,
    );
}
