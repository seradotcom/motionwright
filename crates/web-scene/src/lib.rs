//! Turns saved scenes into self-contained web pages, one per scene, plus the
//! plan that joins their clips into a finished video.
//!
//! Every scene is a separate page and a separate clip. A mistake in one scene
//! cannot reach another, an unchanged scene keeps its clip, and a scene drawn
//! by a different engine joins the cut the same way.
//!
//! This crate only prepares data. Pages run in the render sandbox or in the
//! Studio's isolated preview frame.
mod canvas;
mod cut;
mod document;
mod look;
mod page;

pub use cut::*;
pub use look::*;
pub use page::*;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Domain(#[from] motionwright_domain::DomainError),
    #[error("The scene '{name}' cannot be drawn: {why}")]
    Scene { name: String, why: String },
    #[error("{0}")]
    Cut(String),
    #[error("The scene could not be prepared: {0}")]
    Data(#[from] serde_json::Error),
    #[error("The scene files could not be written: {0}")]
    Files(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, Error>;
