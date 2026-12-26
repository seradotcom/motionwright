//! Still pictures of one scene, to see how it looks before anyone saves it.
use crate::{
    Error, Purpose, Result, SceneBundle, compile_alone,
    page::{SceneFile, digest, write_folder},
};
use motionwright_domain::Project;
use serde::{Deserialize, Serialize};
use std::{
    io::{self, Read},
    path::Path,
};
use uuid::Uuid;

pub const LOOK_SCHEMA: &str = "motionwright.web-look/1";
pub const LOOK_MANIFEST: &str = "motionwright-look.json";
/// Pictures taken in one opening of a scene.
pub const MAX_LOOK_MOMENTS: usize = 24;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LookManifest {
    pub schema: String,
    pub scene_id: Uuid,
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    /// Moments from the start of the scene, in order.
    pub seconds: Vec<f64>,
    pub files: Vec<SceneFile>,
}

#[derive(Debug, Clone)]
pub struct Look {
    pub scene: SceneBundle,
    pub seconds: Vec<f64>,
    pub fingerprint: String,
}

impl Look {
    pub fn directory(&self) -> String {
        format!("look-{}", self.fingerprint)
    }

    pub fn write<R: Read>(
        &self,
        root: &Path,
        open: impl FnMut(&str) -> io::Result<R>,
    ) -> Result<()> {
        write_folder(
            root,
            &self.directory(),
            LOOK_MANIFEST,
            &self.scene.contents,
            open,
            |files| LookManifest {
                schema: LOOK_SCHEMA.into(),
                scene_id: self.scene.scene_id,
                width: self.scene.width,
                height: self.scene.height,
                fps_num: self.scene.frame_rate.num as u32,
                fps_den: self.scene.frame_rate.den as u32,
                seconds: self.seconds.clone(),
                files,
            },
        )
    }
}

/// When to take the pictures.
#[derive(Debug, Clone, Copy)]
pub enum Moments<'a> {
    /// This many, spread over the scene.
    Even(usize),
    /// Seconds from its start.
    At(&'a [f64]),
}

/// Prepares a scene to be looked at. Every moment is moved to the frame the
/// video would show there.
pub fn compile_look(
    project: &Project,
    profile_id: Uuid,
    scene_id: Uuid,
    moments: Moments<'_>,
) -> Result<Look> {
    let scene = compile_alone(project, profile_id, scene_id, Purpose::Render)?;
    if scene.frames == 0 {
        return Err(Error::Cut("The scene is shorter than one frame".into()));
    }
    let rate = scene.frame_rate.num as f64 / scene.frame_rate.den as f64;
    let last = (scene.frames - 1) as f64;
    let moments = match moments {
        Moments::At(moments) => moments.to_vec(),
        Moments::Even(count) => (0..count)
            .map(|index| (index as f64 + 0.5) / count as f64 * last / rate)
            .collect(),
    };
    let mut frames = moments
        .iter()
        .filter(|moment| moment.is_finite())
        .map(|moment| (moment * rate).round().clamp(0.0, last) as u64)
        .collect::<Vec<_>>();
    frames.sort_unstable();
    frames.dedup();
    frames.truncate(MAX_LOOK_MOMENTS);
    if frames.is_empty() {
        return Err(Error::Cut("Choose a moment of the scene".into()));
    }
    let seconds = frames
        .iter()
        // Whole milliseconds name each picture.
        .map(|frame| (*frame as f64 / rate * 1_000.0).ceil() / 1_000.0)
        .collect::<Vec<_>>();
    let fingerprint = digest(&serde_json::to_vec(&(
        LOOK_SCHEMA,
        &scene.fingerprint,
        &seconds,
    ))?);
    Ok(Look {
        scene,
        seconds,
        fingerprint,
    })
}
