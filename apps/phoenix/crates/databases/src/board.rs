use crate::surface::Surface;
use gpui_kit::{AnyElement, Context, IntoElement, Window, div};

#[derive(Default)]
pub struct Board;

impl Surface {
    pub fn board(
        &mut self,
        _side: f32,
        _column: f32,
        _height: f32,
        _: &mut Window,
        _: &mut Context<Self>,
    ) -> AnyElement {
        div().into_any_element()
    }
}
