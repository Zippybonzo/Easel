use crate::surface::Surface;
use gpui_kit::{AnyElement, Context, IntoElement, Window, div};

#[derive(Default)]
pub struct Month;

impl Surface {
    pub fn calendar(&mut self, _column: f32, _: &mut Window, _: &mut Context<Self>) -> AnyElement {
        div().into_any_element()
    }
}
