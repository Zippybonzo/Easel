//! PDF files shown as their pages, drawn here rather than by a web view.

use crate::editor::{Editor, EditorEvent};
use crate::float::spot;
use crate::media::{bar_button, still};
use gpui_kit::{
    AppContext, AsyncApp, ClickEvent, Context, Div, InteractiveElement, ParentElement, RenderImage,
    Role, ScrollHandle, SharedString, StatefulInteractiveElement, Styled, Window, div, img,
    prelude::FluentBuilder, px,
};
use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_syntax::Pdf;
use phoenix_doc::{Block, BlockId};
use phoenix_ui::{ActiveTheme, Images, icon};
use std::cell::Cell;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::panic::AssertUnwindSafe;
use std::sync::Arc;

const ZOOMS: [f32; 6] = [0.5, 0.75, 1., 1.25, 1.5, 2.];
/// Around the pages, and between them.
const EDGE: f32 = 16.;
const GAP: f32 = 12.;
/// The widest a page is drawn, in device pixels: zoomed in on a sharp screen, it's stretched.
const SHARPEST: f32 = 2400.;

#[derive(Default)]
pub(crate) struct Pdfs {
    shown: HashMap<BlockId, Shown>,
}

struct Shown {
    address: SharedString,
    zoom: f32,
    scroll: ScrollHandle,
    file: File,
    pages: HashMap<usize, Drawn>,
    /// A page is being drawn. One at a time, so a long file doesn't take over the machine.
    busy: bool,
    failed: HashSet<usize>,
}

enum File {
    Loading,
    Ready(Arc<Pdf>, Arc<[(f32, f32)]>),
    Failed,
}

struct Drawn {
    wide: u32,
    image: Arc<RenderImage>,
}

/// The file and the size of each of its pages, in points.
fn open(bytes: Vec<u8>) -> Option<(Arc<Pdf>, Arc<[(f32, f32)]>)> {
    let read = std::panic::catch_unwind(|| {
        let pdf = Pdf::new(bytes).ok()?;
        let sizes: Vec<_> = pdf.pages().iter().map(|page| page.render_dimensions()).collect();
        (!sizes.is_empty()).then(|| (Arc::new(pdf), sizes.into()))
    });
    read.ok().flatten()
}

/// One page, `wide` pixels across, as the renderer wants it.
fn draw(pdf: &Pdf, number: usize, wide: u32) -> Option<RenderImage> {
    // A file that breaks the renderer only loses the page it broke on.
    let drawn = std::panic::catch_unwind(AssertUnwindSafe(|| {
        let page = pdf.pages().get(number)?;
        let (width, height) = page.render_dimensions();
        let scale = (wide as f32 / width).min(u16::MAX as f32 / height);
        let settings = hayro::PixmapSettings {
            x_scale: scale,
            y_scale: scale,
            bg_color: hayro::vello_cpu::color::palette::css::WHITE,
        };
        let pixmap = hayro::render(
            page,
            &hayro::RenderCache::new(),
            &InterpreterSettings::default(),
            &hayro::RenderSettings::default(),
            &settings,
        );
        let (width, height) = (u32::from(pixmap.width()), u32::from(pixmap.height()));
        let mut pixels = pixmap.data_as_u8_slice().to_vec();
        // Blue first. The page is white behind, so nothing is see-through.
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
        }
        let picture = image::RgbaImage::from_raw(width, height, pixels)?;
        Some(RenderImage::new(vec![image::Frame::new(picture)]))
    }));
    drawn.ok().flatten()
}

/// The pages in sight, and the one a third of the way down.
fn in_sight(heights: &[f32], from: f32, tall: f32) -> (Range<usize>, usize) {
    let (mut top, mut first, mut last, mut at) = (EDGE, None, 0, 0);
    for (number, height) in heights.iter().enumerate() {
        if top <= from + tall / 3. {
            at = number;
        }
        if top + height >= from && top <= from + tall {
            first.get_or_insert(number);
            last = number + 1;
        }
        top += height + GAP;
    }
    (first.unwrap_or(0)..last, at)
}

impl Editor {
    pub(crate) fn pdf(&self, block: &Block, window: &mut Window, cx: &mut Context<Self>) -> Div {
        let id = block.id.clone();
        let address = SharedString::from(block.props.str("url").to_string());
        let height = self.height_of(block, 640.);
        let width = self.width_of(block);

        let mut pdfs = self.pdfs.borrow_mut();
        if pdfs.shown.get(&id).is_some_and(|shown| shown.address != address) {
            forget(pdfs.shown.remove(&id), window, cx);
        }
        let shown = pdfs.shown.entry(id.clone()).or_insert_with(|| {
            self.fetch_pdf(&id, &address, cx);
            Shown {
                address: address.clone(),
                zoom: 1.,
                scroll: ScrollHandle::new(),
                file: File::Loading,
                pages: HashMap::new(),
                busy: false,
                failed: HashSet::new(),
            }
        });

        let theme = cx.theme().clone();
        let name = SharedString::from(match block.props.str("name") {
            "" => "PDF",
            name => name,
        });
        let frame = format!("sized-{id}");
        let across = self.lines.spot(&frame).map_or(px(708.), |area| area.size.width);
        let fit = (f32::from(across) - 2. * EDGE).max(120.);
        let wide = (fit * shown.zoom).round();
        let zoom = shown.zoom;

        let mut pages = Vec::new();
        let mut counter = None;
        let note = match &shown.file {
            File::Loading => Some("Loading PDF…"),
            File::Failed => Some("Couldn’t preview this PDF. It may be damaged or locked."),
            File::Ready(pdf, sizes) => {
                let heights: Vec<f32> =
                    sizes.iter().map(|(w, h)| (wide * h / w.max(1.)).round()).collect();
                let from = -f32::from(shown.scroll.offset().y);
                let (seen, at) = in_sight(&heights, from, f32::from(height) - 36.);
                counter = Some(format!("{} / {}", at + 1, sizes.len()));
                let keep = seen.start.saturating_sub(2)..seen.end + 2;
                let gone: Vec<_> =
                    shown.pages.keys().copied().filter(|n| !keep.contains(n)).collect();
                for number in gone {
                    if let Some(page) = shown.pages.remove(&number) {
                        cx.drop_image(page.image, Some(window));
                    }
                }
                let pixels = (wide * window.scale_factor()).min(SHARPEST) as u32;
                let next = (seen.start..(seen.end + 1).min(sizes.len())).find(|number| {
                    !shown.failed.contains(number)
                        && shown.pages.get(number).is_none_or(|page| page.wide != pixels)
                });
                if let Some(number) = next.filter(|_| !shown.busy) {
                    shown.busy = true;
                    self.draw_pdf_page(&id, pdf.clone(), number, pixels, window, cx);
                }
                pages = heights
                    .iter()
                    .enumerate()
                    .map(|(number, tall)| {
                        div()
                            .flex_none()
                            .w(px(wide))
                            .h(px(*tall))
                            .bg(gpui_kit::white())
                            .border_1()
                            .border_color(theme.border)
                            .children(
                                shown
                                    .pages
                                    .get(&number)
                                    .map(|page| img(page.image.clone()).size_full()),
                            )
                    })
                    .collect();
                None
            }
        };
        let scroll = shown.scroll.clone();
        drop(pdfs);

        let step = |to: Option<f32>, name: &'static str, mark: &'static str, label| {
            let block = id.clone();
            bar_button((name, &id), label, cx)
                .child(icon(mark).size(px(14.)).color(theme.text_secondary))
                .when(to.is_none(), |this| this.opacity(0.4))
                .on_click(cx.listener(move |this, _: &ClickEvent, _, cx| {
                    if let Some(to) = to
                        && let Some(shown) = this.pdfs.borrow_mut().shown.get_mut(&block)
                    {
                        shown.zoom = to;
                        cx.notify();
                    }
                }))
        };
        let place = ZOOMS.iter().position(|step| *step == zoom).unwrap_or(2);
        let out = place.checked_sub(1).map(|i| ZOOMS[i]);
        let out = step(out, "pdf-out", "ZoomOut", "Zoom out");
        let into = step(ZOOMS.get(place + 1).copied(), "pdf-in", "ZoomIn", "Zoom in");
        let url = address.clone();
        let open = bar_button(("pdf-open", &id), "Open the PDF", cx)
            .child(icon("ExternalLink").size(px(14.)).color(theme.text_secondary))
            .on_click(cx.listener(move |_, _: &ClickEvent, _, cx| {
                cx.emit(EditorEvent::OpenUrl(url.clone()));
            }));
        let small = |text: String| {
            div().flex_none().text_size(px(12.)).text_color(theme.text_secondary).child(text)
        };
        let bar = div()
            .flex()
            .flex_none()
            .items_center()
            .gap(px(6.))
            .h(px(36.))
            .pl(px(12.))
            .pr(px(6.))
            .border_b_1()
            .border_color(theme.border)
            .text_size(px(13.))
            .line_height(px(20.))
            .text_color(theme.text_primary)
            .child(icon("FileText").size(px(14.)).color(theme.text_tertiary))
            .child(div().flex_1().min_w_0().truncate().child(name.clone()))
            .children(counter.map(small))
            .child(out)
            .child(small(format!("{}%", (zoom * 100.).round())).w(px(36.)).flex().justify_center())
            .child(into)
            .child(open);

        let area = div()
            .id(SharedString::from(format!("pdf-pages-{id}")))
            .flex_1()
            .min_h_0()
            .track_scroll(&scroll)
            .overflow_scroll()
            .child(
                div()
                    .min_w_full()
                    .flex()
                    .flex_col()
                    .flex_none()
                    .items_center()
                    .gap(px(GAP))
                    .p(px(EDGE))
                    .children(pages)
                    .children(note.map(|note| {
                        div().text_size(px(14.)).text_color(theme.text_tertiary).child(note)
                    })),
            );
        // While the pages can still move, the wheel is theirs and the page stays put.
        let last = Cell::new(scroll.offset());
        let area =
            div().flex().flex_col().flex_1().min_h_0().child(area).on_scroll(move |_, _, cx| {
                if last.replace(scroll.offset()) != scroll.offset() {
                    cx.stop_propagation();
                }
            });
        let caption = block.props.str("caption").to_string();
        let viewer = still(
            div()
                .id(SharedString::from(format!("pdf-{id}")))
                .role(Role::Document)
                .aria_label(name)
                .relative()
                .flex()
                .flex_col()
                .h(height)
                .rounded(px(6.))
                .border_1()
                .border_color(theme.border_strong)
                .bg(theme.bg_sidebar)
                .child(bar)
                .child(area),
        );
        div()
            .child(
                div()
                    .group("sized")
                    .relative()
                    .max_w_full()
                    .map(|this: Div| match width {
                        Some(width) => this.w(width),
                        None => this.w_full(),
                    })
                    .child(viewer)
                    .child(spot(frame, &self.lines))
                    .children(self.grips(block, true, false, cx)),
            )
            .children((!caption.is_empty()).then(|| self.caption(block, &caption, cx)))
    }

    fn fetch_pdf(&self, id: &BlockId, address: &SharedString, cx: &mut Context<Self>) {
        let bytes = Images::bytes(address.clone(), cx);
        let (id, address) = (id.clone(), address.clone());
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let bytes = match bytes {
                Some(bytes) => bytes.await,
                None => None,
            };
            let read = cx.background_spawn(async move { bytes.and_then(open) }).await;
            let _ = this.update(cx, |this, cx| {
                if let Some(shown) = this.pdfs.borrow_mut().shown.get_mut(&id)
                    && shown.address == address
                {
                    shown.file = match read {
                        Some((pdf, sizes)) => File::Ready(pdf, sizes),
                        None => File::Failed,
                    };
                    cx.notify();
                }
            });
        })
        .detach();
    }

    fn draw_pdf_page(
        &self,
        id: &BlockId,
        pdf: Arc<Pdf>,
        number: usize,
        wide: u32,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let (id, window) = (id.clone(), window.window_handle());
        let work = cx.background_spawn(async move { draw(&pdf, number, wide) });
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let image = work.await;
            let _ = window.update(cx, |_, window, cx| {
                let _ = this.update(cx, |this, cx| {
                    let mut pdfs = this.pdfs.borrow_mut();
                    let Some(shown) = pdfs.shown.get_mut(&id) else {
                        return;
                    };
                    shown.busy = false;
                    match image {
                        Some(image) => {
                            let drawn = Drawn { wide, image: Arc::new(image) };
                            if let Some(old) = shown.pages.insert(number, drawn) {
                                cx.drop_image(old.image, Some(window));
                            }
                        }
                        None => {
                            shown.failed.insert(number);
                        }
                    }
                    cx.notify();
                });
            });
        })
        .detach();
    }

    /// Lets go of every page drawn, for when the editor closes.
    pub(crate) fn drop_pdf_pages(&mut self, cx: &mut gpui_kit::App) {
        for (_, shown) in self.pdfs.get_mut().shown.drain() {
            for (_, page) in shown.pages {
                cx.drop_image(page.image, None);
            }
        }
    }
}

fn forget(shown: Option<Shown>, window: &mut Window, cx: &mut Context<Editor>) {
    for (_, page) in shown.into_iter().flat_map(|shown| shown.pages) {
        cx.drop_image(page.image, Some(window));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_pages_in_sight() {
        let heights = [100.; 10];
        assert_eq!(in_sight(&heights, 0., 200.), (0..2, 0));
        assert_eq!(in_sight(&heights, 112. * 4. + 16., 200.), (3..6, 4));
    }

    #[test]
    fn refuses_what_isnt_a_pdf() {
        assert!(open(b"hello".to_vec()).is_none());
    }
}
