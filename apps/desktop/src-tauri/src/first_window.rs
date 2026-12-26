//! The small window of the first opening.
//!
//! Until the person goes into the Studio for the first time, the window is only
//! as large as the picture of the download. Then it takes its usual size.
use serde::Deserialize;
use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::{
    LogicalSize, WebviewWindow,
    utils::config::{Color, WindowConfig},
};

/// The size of the first screen, in `apps/studio/src/engine/engine-setup.css`.
const SIZE: (f64, f64) = (480.0, 528.0);
/// The night of its picture, so nothing white shows before the page.
const NIGHT: Color = Color(17, 17, 19, 255);

/// It draws its own controls, because it has no title bar.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Act {
    Enter,
    Move,
    Minimize,
    Close,
}

#[derive(Clone)]
pub struct FirstWindow {
    /// Exists once the person has been in the Studio.
    entered: PathBuf,
    open: Arc<AtomicBool>,
}

impl FirstWindow {
    /// `waiting` tells whether there is something to download at all.
    pub fn new(entered: PathBuf, waiting: bool) -> Self {
        let open = Arc::new(AtomicBool::new(waiting && !entered.exists()));
        Self { entered, open }
    }

    pub fn is_open(&self) -> bool {
        self.open.load(Ordering::Acquire)
    }

    pub fn shape(&self, window: &mut WindowConfig) {
        if self.is_open() {
            (window.width, window.height) = SIZE;
            (window.min_width, window.min_height) = (None, None);
            window.resizable = false;
            window.maximizable = false;
            window.decorations = false;
            window.center = true;
            window.background_color = Some(NIGHT);
            if cfg!(windows) {
                // There this shadow leaves a strip for resizing around the
                // page, and it shows as a frame. `edge` gives the shadow back.
                window.shadow = false;
            }
        }
    }

    /// Rounds the small window, before it is shown.
    pub fn dress(&self, window: &WebviewWindow) -> tauri::Result<()> {
        if self.is_open() {
            edge(window, true)?;
        }
        Ok(())
    }

    /// Does nothing once the Studio has its window.
    pub fn act(&self, act: Act, window: &WebviewWindow, usual: &WindowConfig) -> tauri::Result<()> {
        if !self.is_open() {
            return Ok(());
        }
        match act {
            Act::Move => window.start_dragging(),
            Act::Minimize => window.minimize(),
            Act::Close => window.close(),
            Act::Enter => {
                self.open.store(false, Ordering::Release);
                // Without this note, the small window only appears once more.
                let _ = std::fs::write(&self.entered, []);
                window.set_background_color(usual.background_color)?;
                window.set_resizable(usual.resizable)?;
                window.set_maximizable(usual.maximizable)?;
                window.set_decorations(usual.decorations)?;
                #[cfg(windows)]
                window.set_shadow(usual.shadow)?;
                edge(window, false)?;
                let size = LogicalSize::new(usual.width, usual.height);
                window.set_size(size)?;
                if let (Some(width), Some(height)) = (usual.min_width, usual.min_height) {
                    window.set_min_size(Some(LogicalSize::new(width, height)))?;
                }
                window.center()?;
                let fits = window.current_monitor()?.is_none_or(|screen| {
                    let room = screen
                        .work_area()
                        .size
                        .to_logical::<f64>(screen.scale_factor());
                    size.width <= room.width && size.height <= room.height
                });
                if fits { Ok(()) } else { window.maximize() }
            }
        }
    }
}

/// Windows 11 draws round corners with a shadow and no line around them, or
/// what it draws for any window. Earlier versions keep the corners square.
#[cfg(windows)]
fn edge(window: &WebviewWindow, round: bool) -> tauri::Result<()> {
    use windows_sys::Win32::Graphics::Dwm::{
        DWMWA_BORDER_COLOR, DWMWA_COLOR_DEFAULT, DWMWA_COLOR_NONE, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_DEFAULT, DWMWCP_ROUND, DwmSetWindowAttribute,
    };
    let handle = window.hwnd()?.0;
    let (corner, line) = if round {
        (DWMWCP_ROUND, DWMWA_COLOR_NONE)
    } else {
        (DWMWCP_DEFAULT, DWMWA_COLOR_DEFAULT)
    };
    for (attribute, value) in [
        (DWMWA_WINDOW_CORNER_PREFERENCE, corner as u32),
        (DWMWA_BORDER_COLOR, line),
    ] {
        // SAFETY: the window is alive while it is borrowed, and both
        // attributes read four bytes from `value`, which outlives the call.
        unsafe {
            DwmSetWindowAttribute(
                handle,
                attribute as u32,
                std::ptr::from_ref(&value).cast(),
                size_of::<u32>() as u32,
            );
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn edge(_: &WebviewWindow, _: bool) -> tauri::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_first_opening_with_something_to_download_is_small() {
        let folder = tempfile::tempdir().unwrap();
        let entered = folder.path().join("entered");
        let usual = WindowConfig {
            width: 1440.0,
            ..Default::default()
        };
        let shaped = |waiting| {
            let mut window = usual.clone();
            FirstWindow::new(entered.clone(), waiting).shape(&mut window);
            window
        };
        assert_eq!(shaped(false), usual);
        assert_eq!((shaped(true).width, shaped(true).height), SIZE);
        // With it, Windows leaves a painted strip around the page.
        assert_eq!(shaped(true).shadow, !cfg!(windows));
        std::fs::write(&entered, []).unwrap();
        assert_eq!(shaped(true), usual);
    }

    #[test]
    fn the_studio_can_only_ask_for_what_the_window_does() {
        let act = |text: &str| serde_json::from_str::<Act>(text).ok();
        assert_eq!(act("\"enter\""), Some(Act::Enter));
        assert_eq!(act("\"move\""), Some(Act::Move));
        assert_eq!(act("\"fullscreen\""), None);
    }
}
