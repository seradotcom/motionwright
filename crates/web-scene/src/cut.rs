//! The finished video as an ordered list of clips and sounds.
use crate::{
    Error, Result, canvas,
    page::{
        CaptionCue, Purpose, SceneBundle, SceneContent, SceneFile, compile_scene, digest,
        write_folder,
    },
};
use motionwright_domain::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    io::{self, Read},
    path::Path,
};
use uuid::Uuid;

pub const CUT_SCHEMA: &str = "motionwright.web-cut/1";
pub const CUT_MANIFEST: &str = "motionwright-cut.json";
const MUSIC_DUCK_THRESHOLD_DB: f64 = -40.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CutClip {
    pub scene_id: Uuid,
    pub fingerprint: String,
    pub frames: u64,
    /// Frames of the previous picture that stay underneath while this one appears.
    #[serde(default)]
    pub dissolve_frames: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CutSoundRole {
    Voice,
    Music,
    Effect,
}

/// One stretch of a source file at one place of the finished video.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CutSound {
    pub role: CutSoundRole,
    pub asset_id: Uuid,
    pub sha256: String,
    pub at: f64,
    pub source_start: f64,
    /// Absent plays the source to its end.
    pub duration: Option<f64>,
    pub gain_db: f64,
    pub fade_in: f64,
    pub fade_out: f64,
}

/// Lowers the music while someone speaks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CutDucking {
    pub threshold_db: f64,
    pub attenuation_db: f64,
    pub attack: f64,
    pub release: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CutPlan {
    pub schema: String,
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub frames: u64,
    pub container: OutputContainer,
    pub video_codec: VideoCodec,
    pub audio_codec: AudioCodec,
    pub audio_sample_rate_hz: u32,
    pub clips: Vec<CutClip>,
    pub sounds: Vec<CutSound>,
    pub ducking: Option<CutDucking>,
    pub target_lufs: Option<f64>,
    pub target_true_peak_dbfs: Option<f64>,
}

impl CutPlan {
    /// How the finished file is named.
    pub fn file_name(&self) -> &'static str {
        match self.container {
            OutputContainer::Mp4 => "video.mp4",
            OutputContainer::Mov => "video.mov",
            OutputContainer::Webm => "video.webm",
            OutputContainer::Mkv => "video.mkv",
        }
    }

    pub fn fingerprint(&self) -> Result<String> {
        Ok(digest(&serde_json::to_vec(self)?))
    }
}

/// The plan plus the sound files written next to it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CutManifest {
    pub plan: CutPlan,
    pub files: Vec<SceneFile>,
}

#[derive(Debug, Clone)]
pub struct Cut {
    pub plan: CutPlan,
    /// In the order of the clips.
    pub scenes: Vec<SceneBundle>,
}

impl Cut {
    pub fn directory(&self) -> Result<String> {
        Ok(format!("cut-{}", self.plan.fingerprint()?))
    }

    /// Writes every scene and the plan under `root`. Folders that are already
    /// there are kept.
    pub fn write<R: Read>(
        &self,
        root: &Path,
        mut open: impl FnMut(&str) -> io::Result<R>,
    ) -> Result<()> {
        for scene in &self.scenes {
            scene.write(root, &mut open)?;
        }
        let contents = self
            .plan
            .sounds
            .iter()
            .map(|sound| {
                (
                    format!("sounds/{}", sound.sha256),
                    SceneContent::Asset {
                        asset_id: sound.asset_id,
                        sha256: sound.sha256.clone(),
                    },
                )
            })
            .collect::<BTreeMap<_, _>>();
        write_folder(
            root,
            &self.directory()?,
            CUT_MANIFEST,
            &contents,
            open,
            |files| CutManifest {
                plan: self.plan.clone(),
                files,
            },
        )
    }
}

fn selected<'a>(project: &'a Project, profile: &DeliverableProfile) -> Result<Vec<&'a Scene>> {
    let mut scenes = if profile.included_scene_ids.is_empty() {
        let mut scenes = project.scenes.iter().collect::<Vec<_>>();
        scenes.sort_by_key(|scene| scene.start);
        scenes
    } else {
        profile
            .included_scene_ids
            .iter()
            .map(|id| {
                project
                    .scenes
                    .iter()
                    .find(|scene| scene.id == *id)
                    .ok_or_else(|| Error::Cut("A selected scene is no longer saved".into()))
            })
            .collect::<Result<_>>()?
    };
    scenes.retain(|scene| scene.duration.num > 0);
    if scenes.is_empty() {
        return Err(Error::Cut("Add a scene before making the video".into()));
    }
    Ok(scenes)
}

/// Clip lengths in whole frames. Each cut rounds to the nearest frame of the
/// whole video, so rounding never accumulates over a long one.
pub fn clip_frames(durations: &[RationalTime], rate: RationalTime) -> Result<Vec<u64>> {
    let overflow = || Error::Cut("The video is too long to measure".into());
    let mut end = RationalTime::ZERO;
    let mut previous = 0;
    durations
        .iter()
        .map(|duration| {
            end = end.checked_add(*duration).map_err(|_| overflow())?;
            let units = i128::from(end.den) * i128::from(rate.den);
            let frame = (i128::from(end.num) * i128::from(rate.num) * 2 + units) / (units * 2);
            let frame = u64::try_from(frame).map_err(|_| overflow())?;
            let frames = frame.saturating_sub(previous);
            previous = frame;
            Ok(frames)
        })
        .collect()
}

fn asset_digest(project: &Project, id: Uuid, what: &str) -> Result<String> {
    project
        .assets
        .iter()
        .find(|asset| asset.id == id)
        .and_then(|asset| asset.content_sha256.clone())
        .ok_or_else(|| Error::Cut(format!("The {what} file is no longer in the project")))
}

fn sounds(
    project: &Project,
    profile: &DeliverableProfile,
    scenes: &[&Scene],
    length: f64,
) -> Result<(Vec<CutSound>, Option<CutDucking>)> {
    let mix = &project.audio.mix;
    let recipe = project
        .production_design
        .delivery_recipes
        .get(&profile.id)
        .and_then(|recipe| recipe.original_mix.as_ref());
    let rate = f64::from(profile.audio_sample_rate_hz.max(1));
    let fades = |envelope: &OriginalMixBusEnvelope| {
        (
            f64::from(envelope.fade_in_samples) / rate,
            f64::from(envelope.fade_out_samples) / rate,
        )
    };
    let mut sounds = Vec::new();

    let track_id = profile
        .voice_track_id
        .or(project.audio.active_voice_track_id);
    let voice_muted = recipe.is_some_and(|recipe| recipe.voice_envelope.muted);
    if let Some(track) = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| Some(track.id) == track_id)
        .filter(|_| !voice_muted)
    {
        let (fade_in, fade_out) = recipe.map_or((0.0, 0.0), |recipe| fades(&recipe.voice_envelope));
        let measured = canvas::seconds(track.measured_duration);
        // A shorter cut of the same recording keeps each scene with its words.
        let spans = if is_original_voice_montage(project, profile) {
            let mut spans: Vec<(f64, f64, f64)> = Vec::new();
            let mut at = 0.0;
            for scene in scenes {
                let (start, duration) = (
                    canvas::seconds(scene.start),
                    canvas::seconds(scene.duration),
                );
                match spans.last_mut() {
                    Some(last) if (last.1 + last.2 - start).abs() < 1e-9 => last.2 += duration,
                    _ => spans.push((at, start, duration)),
                }
                at += duration;
            }
            spans
        } else {
            vec![(0.0, 0.0, measured.min(length))]
        };
        let last = spans.len() - 1;
        for (index, (at, source_start, duration)) in spans.into_iter().enumerate() {
            let duration = duration.min(measured - source_start);
            if duration <= 0.0 {
                continue;
            }
            sounds.push(CutSound {
                role: CutSoundRole::Voice,
                asset_id: track.asset_id,
                sha256: track.source_sha256.clone(),
                at,
                source_start,
                duration: Some(duration),
                gain_db: f64::from(mix.voice_gain_db),
                fade_in: if index == 0 { fade_in } else { 0.0 },
                fade_out: if index == last { fade_out } else { 0.0 },
            });
        }
    }

    let mut ducking = None;
    if let Some(recipe) = recipe {
        if let Some(asset_id) = recipe
            .music_asset_id
            .filter(|_| !recipe.music_envelope.muted)
        {
            let (fade_in, fade_out) = fades(&recipe.music_envelope);
            sounds.push(CutSound {
                role: CutSoundRole::Music,
                asset_id,
                sha256: asset_digest(project, asset_id, "music")?,
                at: 0.0,
                source_start: recipe
                    .music_source_start_sample
                    .map_or(0.0, |sample| f64::from(sample) / rate),
                duration: Some(length),
                gain_db: f64::from(mix.music_gain_db),
                fade_in,
                fade_out,
            });
            let attenuation_db = recipe.duck_attenuation_db.abs();
            if attenuation_db > 0.0 && sounds.iter().any(|item| item.role == CutSoundRole::Voice) {
                ducking = Some(CutDucking {
                    threshold_db: MUSIC_DUCK_THRESHOLD_DB,
                    attenuation_db,
                    attack: f64::from(recipe.duck_attack_samples) / rate,
                    release: f64::from(recipe.duck_release_samples) / rate,
                });
            }
        }
        if let Some(asset_id) = recipe.sfx_asset_id.filter(|_| !recipe.sfx_envelope.muted) {
            let (fade_in, fade_out) = fades(&recipe.sfx_envelope);
            sounds.push(CutSound {
                role: CutSoundRole::Effect,
                asset_id,
                sha256: asset_digest(project, asset_id, "sound effect")?,
                at: 0.0,
                source_start: 0.0,
                duration: Some(length),
                gain_db: recipe.sfx_gain_db,
                fade_in,
                fade_out,
            });
        }
    }
    if !project.audio.sfx_cues.is_empty() {
        const CUE_FPS: f64 = 30.0;
        for placed in project.validated_sfx_schedule_for_profile(profile.id)? {
            let Some(cue) = project
                .audio
                .sfx_cues
                .iter()
                .find(|cue| cue.id == placed.cue_id)
            else {
                continue;
            };
            sounds.push(CutSound {
                role: CutSoundRole::Effect,
                asset_id: cue.source_asset_id,
                sha256: cue.source_sha256.clone(),
                at: placed.absolute_start_frame as f64 / CUE_FPS,
                source_start: 0.0,
                duration: Some(f64::from(cue.source_frames) / CUE_FPS),
                gain_db: f64::from(cue.gain_milli_db) / 1000.0,
                fade_in: f64::from(cue.attack_frames) / CUE_FPS,
                fade_out: f64::from(cue.release_frames) / CUE_FPS,
            });
        }
    }
    Ok((sounds, ducking))
}

/// The saved captions, when this format shows them on the picture.
fn captions(project: &Project, profile: &DeliverableProfile) -> Result<Vec<CaptionCue>> {
    if !(profile.captions && profile.burn_in_captions) {
        return Ok(Vec::new());
    }
    transcript_for_profile(project, profile)
        .map_err(|_| {
            Error::Cut(
                "The captions need a transcript with its times. Add it in Audio, or turn off \
                 captions on the video"
                    .into(),
            )
        })?
        .iter()
        .map(|segment| {
            Ok(CaptionCue {
                start: canvas::seconds(segment.start),
                end: canvas::seconds(segment.end),
                runs: segment.caption_runs()?,
            })
        })
        .collect()
}

/// The captions a clip shows, on its own clock. One that crosses a cut goes on
/// at the same place in the next clip.
fn clip_captions(cues: &[CaptionCue], from: f64, to: f64) -> Vec<CaptionCue> {
    cues.iter()
        .filter(|cue| cue.start < to && cue.end > from)
        .map(|cue| CaptionCue {
            start: (cue.start - from).max(0.0),
            end: cue.end.min(to) - from,
            runs: cue.runs.clone(),
        })
        .collect()
}

fn saved_profile(project: &Project, profile_id: Uuid) -> Result<&DeliverableProfile> {
    let profile = project
        .deliverables
        .iter()
        .find(|profile| profile.id == profile_id)
        .ok_or_else(|| Error::Cut("Choose a saved video format".into()))?;
    if profile.frame_rate.num <= 0 || profile.frame_rate.den <= 0 {
        return Err(Error::Cut("The video format has no frame rate".into()));
    }
    Ok(profile)
}

/// One scene as the Studio shows it: the same picture as in the finished
/// video, with the captions it would carry when they can be placed.
pub fn compile_preview(project: &Project, profile_id: Uuid, scene_id: Uuid) -> Result<SceneBundle> {
    compile_alone(project, profile_id, scene_id, Purpose::Preview)
}

pub(crate) fn compile_alone(
    project: &Project,
    profile_id: Uuid,
    scene_id: Uuid,
    purpose: Purpose,
) -> Result<SceneBundle> {
    let profile = saved_profile(project, profile_id)?;
    let scene = project
        .scenes
        .iter()
        .find(|scene| scene.id == scene_id)
        .ok_or_else(|| Error::Cut("Choose a saved scene".into()))?;
    let scenes = selected(project, profile)?;
    let mut start = RationalTime::ZERO;
    let mut included = false;
    for before in scenes {
        if before.id == scene_id {
            included = true;
            break;
        }
        start = start
            .checked_add(before.duration)
            .map_err(|_| Error::Cut("The video is too long to measure".into()))?;
    }
    let frames = clip_frames(&[scene.duration], profile.frame_rate)?[0];
    let cues = if included {
        let from = canvas::seconds(start);
        clip_captions(
            // Missing times only matter once the video is made.
            &captions(project, profile).unwrap_or_default(),
            from,
            from + canvas::seconds(scene.duration),
        )
    } else {
        Vec::new()
    };
    compile_scene(project, profile, scene_id, frames, &cues, purpose)
}

/// Prepares every scene and the plan that joins them. Any length, any sound:
/// a video without voice, or without sound at all, is an ordinary one.
pub fn compile_cut(project: &Project, profile_id: Uuid) -> Result<Cut> {
    let profile = saved_profile(project, profile_id)?;
    let scenes = selected(project, profile)?;
    let rate = profile.frame_rate;
    let durations = scenes
        .iter()
        .map(|scene| scene.duration)
        .collect::<Vec<_>>();
    let frames = clip_frames(&durations, rate)?;
    let dissolve = project
        .production_design
        .delivery_recipes
        .get(&profile.id)
        .and_then(|recipe| recipe.mlt_dissolve.as_ref());
    let captions = captions(project, profile)?;
    let mut before = 0;
    let mut clips = Vec::with_capacity(scenes.len());
    let mut bundles = Vec::with_capacity(scenes.len());
    for (index, (scene, frames)) in scenes.iter().zip(&frames).enumerate() {
        if *frames == 0 {
            return Err(Error::Scene {
                name: scene.name.clone(),
                why: "it is shorter than one frame".into(),
            });
        }
        let seconds = |frames: u64| frames as f64 * rate.den as f64 / rate.num as f64;
        let cues = clip_captions(&captions, seconds(before), seconds(before + *frames));
        before += *frames;
        let bundle = compile_scene(project, profile, scene.id, *frames, &cues, Purpose::Render)?;
        clips.push(CutClip {
            scene_id: scene.id,
            fingerprint: bundle.fingerprint.clone(),
            frames: *frames,
            dissolve_frames: dissolve
                .filter(|dissolve| {
                    index > 0
                        && dissolve.incoming_scene_id == scene.id
                        && dissolve.outgoing_scene_id == scenes[index - 1].id
                })
                .map_or(0, |dissolve| {
                    u64::from(dissolve.duration_frames).min(*frames)
                }),
        });
        bundles.push(bundle);
    }
    let total = frames.iter().sum::<u64>();
    let length = total as f64 * rate.den as f64 / rate.num as f64;
    let (sounds, ducking) = sounds(project, profile, &scenes, length)?;
    let mix = &project.audio.mix;
    Ok(Cut {
        plan: CutPlan {
            schema: CUT_SCHEMA.into(),
            width: profile.width,
            height: profile.height,
            fps_num: rate.num as u32,
            fps_den: rate.den as u32,
            frames: total,
            container: profile.container,
            video_codec: profile.video_codec,
            audio_codec: profile.audio_codec,
            audio_sample_rate_hz: profile.audio_sample_rate_hz,
            clips,
            sounds,
            ducking,
            target_lufs: mix.target_lufs.map(f64::from),
            target_true_peak_dbfs: mix.target_true_peak_dbfs.map(f64::from),
        },
        scenes: bundles,
    })
}
