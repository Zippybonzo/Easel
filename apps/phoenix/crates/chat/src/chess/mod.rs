//! A game of chess, in the message that started it.

mod board;
mod engine;
mod pieces;
mod review;
mod rules;

use crate::rooms::Rooms;
use gpui_kit::{Context, Entity, EventEmitter, IntoElement, Render, Window, div};
use phoenix_model::ChessGame;
use std::sync::Arc;

pub(crate) struct Resized;

pub(crate) struct GameCard {}

impl EventEmitter<Resized> for GameCard {}

impl GameCard {
    pub fn new(_: Arc<str>, _: Arc<str>, _: Entity<Rooms>, _: &mut Context<Self>) -> Self {
        Self {}
    }

    pub fn take(&mut self, _: ChessGame, _: &mut Context<Self>) {}
}

impl Render for GameCard {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
    }
}
