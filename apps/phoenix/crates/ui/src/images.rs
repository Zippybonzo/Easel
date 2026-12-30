use gpui_kit::{App, AsyncApp, Global, Image, ImageFormat, SharedString, Task, Window};
use std::collections::HashMap;
use std::sync::Arc;

/// How many decoded pictures to hold. A screenful is a few dozen.
const KEEP: usize = 400;

/// Gets a picture's bytes, from disk or the server. Supplied by the app, which holds the session.
pub type Fetch = Arc<dyn Fn(SharedString, &mut App) -> Task<Option<Vec<u8>>>>;

enum Slot {
    Loading,
    Ready(Arc<Image>),
    Failed,
}

/// Pictures by address, shared by every screen, so an avatar or an icon is only fetched once and
/// is there in the first frame the next time it's needed.
pub struct Images {
    fetch: Fetch,
    slots: HashMap<SharedString, (Slot, u64)>,
    clock: u64,
}

impl Global for Images {}

impl Images {
    pub fn install(fetch: Fetch, cx: &mut App) {
        cx.set_global(Self { fetch, slots: HashMap::new(), clock: 0 });
    }

    /// The picture at `address` if it's here; otherwise starts fetching it and redraws the window
    /// once it lands.
    pub fn get(address: &SharedString, window: &mut Window, cx: &mut App) -> Option<Arc<Image>> {
        let images = cx.try_global::<Self>()?;
        let (clock, fetch) = (images.clock + 1, images.fetch.clone());
        let images = cx.global_mut::<Self>();
        images.clock = clock;
        if let Some((slot, used)) = images.slots.get_mut(address) {
            *used = clock;
            return match slot {
                Slot::Ready(image) => Some(image.clone()),
                Slot::Loading | Slot::Failed => None,
            };
        }
        images.slots.insert(address.clone(), (Slot::Loading, clock));
        Self::trim(cx);
        let bytes = fetch(address.clone(), cx);
        let (address, handle) = (address.clone(), window.window_handle());
        cx.spawn(async move |cx: &mut AsyncApp| {
            let image = bytes.await.and_then(|bytes| {
                let format = format_of(&bytes)?;
                Some(Arc::new(Image::from_bytes(format, bytes)))
            });
            cx.update(|cx| {
                let slot = image.map_or(Slot::Failed, Slot::Ready);
                if let Some(entry) = cx.global_mut::<Self>().slots.get_mut(&address) {
                    entry.0 = slot;
                }
                let _ = handle.update(cx, |_, window, _| window.refresh());
            });
        })
        .detach();
        None
    }

    /// The file at `address` as it is, for what isn't a picture. From disk if it's been seen.
    pub fn bytes(address: SharedString, cx: &mut App) -> Option<Task<Option<Vec<u8>>>> {
        let fetch = cx.try_global::<Self>()?.fetch.clone();
        Some(fetch(address, cx))
    }

    /// There's no picture at `address`: it was asked for and didn't come.
    pub fn failed(address: &SharedString, cx: &App) -> bool {
        cx.try_global::<Self>()
            .is_some_and(|images| matches!(images.slots.get(address), Some((Slot::Failed, _))))
    }

    /// Forgets everything, for signing out.
    pub fn clear(cx: &mut App) {
        if !cx.has_global::<Self>() {
            return;
        }
        let slots = std::mem::take(&mut cx.global_mut::<Self>().slots);
        for (_, (slot, _)) in slots {
            release(slot, cx);
        }
    }

    fn trim(cx: &mut App) {
        let images = cx.global_mut::<Self>();
        if images.slots.len() <= KEEP {
            return;
        }
        let mut ages: Vec<u64> = images.slots.values().map(|(_, used)| *used).collect();
        ages.sort_unstable();
        let cutoff = ages[ages.len() / 4];
        let old: Vec<_> = images
            .slots
            .extract_if(|_, (slot, used)| *used <= cutoff && !matches!(slot, Slot::Loading))
            .collect();
        for (_, (slot, _)) in old {
            release(slot, cx);
        }
    }
}

fn release(slot: Slot, cx: &mut App) {
    if let Slot::Ready(image) = slot {
        image.remove_asset(cx);
    }
}

fn format_of(bytes: &[u8]) -> Option<ImageFormat> {
    Some(match bytes {
        [0x89, b'P', b'N', b'G', ..] => ImageFormat::Png,
        [0xff, 0xd8, ..] => ImageFormat::Jpeg,
        [b'G', b'I', b'F', ..] => ImageFormat::Gif,
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => ImageFormat::Webp,
        [b'B', b'M', ..] => ImageFormat::Bmp,
        _ => {
            let head = std::str::from_utf8(&bytes[..bytes.len().min(256)]).ok()?.trim_start();
            if head.starts_with("<svg") || head.starts_with("<?xml") {
                ImageFormat::Svg
            } else {
                return None;
            }
        }
    })
}
