//! Deterministic original PCM-bus mix tied to existing Project.audio and
//! DeliverableProfile, never a second audio timeline or a mastering claim.
//!
//! Sample-accurate, source-bound, explicit music ducking. No unlicensed media,
//! speech generation, implicit ASR authority, clipping repair or automatic
//! normalization. EBU R128 / intersample true peak need an independent decode.
//! This 3-bus PCM implementation remains inside motionwright-native and
//! uses the same pinned Semwright SDK authority as other production paths.
use motionwright_domain::{
    AlignmentEvidence, DeliverableProfile, OriginalMixBusEnvelope, OriginalMixRecipe, Project,
    RationalTime, RevisionStamp, VoiceTrack, variant_dependency_fingerprint,
};
use motionwright_service::{OriginalMixDecodeBudget, StudioService};

mod semantic_bus;
pub use semantic_bus::{OriginalSfxSource, SemanticSfxBusReceipt};
mod development_audition_custody;
pub use development_audition_custody::{DevelopmentAuditionCustody, DevelopmentAuditionTicket};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Write;
use uuid::Uuid;
#[derive(Debug)]
pub enum MixError {
    Unsupported(String),
    StaleReference(String),
}
impl MixError {
    pub fn into_native(self) -> semwright_native_sdk::Error {
        let code = match &self {
            Self::Unsupported(_) => semwright_native_sdk::ErrorCode::Unsupported,
            Self::StaleReference(_) => semwright_native_sdk::ErrorCode::StaleReference,
        };
        semwright_native_sdk::Error::new(code, self.to_string())
    }
}
fn mix_unsupported(message: impl Into<String>) -> MixError {
    MixError::Unsupported(message.into())
}
fn mix_stale(message: impl Into<String>) -> MixError {
    MixError::StaleReference(message.into())
}
fn check_current(condition: bool, reason: &str) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(mix_stale(reason))
    }
}
impl std::fmt::Display for MixError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Unsupported(message) | Self::StaleReference(message) => f.write_str(message),
        }
    }
}
impl std::error::Error for MixError {}
type Result<T> = std::result::Result<T, MixError>;
fn check(condition: bool, reason: &str) -> Result<()> {
    if condition {
        Ok(())
    } else {
        Err(MixError::Unsupported(reason.into()))
    }
}
fn valid_sha(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
fn canonical_digest<T: serde::Serialize>(value: &T) -> Result<String> {
    let raw = serde_json::to_vec(value)
        .map_err(|e| MixError::Unsupported(format!("Cannot encode exact source: {e}")))?;
    Ok(hex::encode(Sha256::digest(raw)))
}

const SAMPLE_RATE: u64 = 48_000;
fn maximum_samples(budget: OriginalMixDecodeBudget) -> u64 {
    match budget {
        OriginalMixDecodeBudget::Audition15Seconds => 48_000 * 15,
        OriginalMixDecodeBudget::FullCut180Seconds => 48_000 * 180,
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct OriginalMixAuditionWindow {
    pub start_frame: u64,
    pub frame_count: u64,
}

impl OriginalMixAuditionWindow {
    pub(crate) fn range(self, output_frames: u64) -> Result<std::ops::Range<u64>> {
        let end = self
            .start_frame
            .checked_add(self.frame_count)
            .filter(|end| {
                *end <= output_frames
                    && (1..=maximum_samples(OriginalMixDecodeBudget::Audition15Seconds))
                        .contains(&self.frame_count)
            });
        Ok(self.start_frame..end.ok_or_else(|| {
            mix_unsupported("Choose complete samples within a saved mix window of up to 15 seconds")
        })?)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PcmStemReceipt {
    pub asset_id: Uuid,
    /// Exact SHA-256 of the immutable source file owned by Project.assets.
    /// Usually a WAV/other admitted audio container, NOT its decoded PCM.
    pub source_asset_sha256: String,
    /// Exact independently decoded stereo PCM hash used by the mixer itself.
    /// Containers and PCM must have separate fingerprints.
    pub decoded_pcm_sha256: String,
    pub sample_frames: u64,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct VoiceActivityWindow {
    pub start_sample: u64,
    pub end_exclusive: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct OriginalMixPlan {
    pub schema: String,
    pub project_id: Uuid,
    pub generation: Uuid,
    pub project_revision: u64,
    pub deliverable_profile_id: Uuid,
    pub language: String,
    pub sample_rate: u32,
    pub channels: u8,
    pub sample_frames: u64,
    pub measured_voice: PcmStemReceipt,
    #[serde(deserialize_with = "Option::deserialize")]
    pub original_music: Option<PcmStemReceipt>,
    /// Full original decoded PCM remains digest-bound. Only the selected
    /// contiguous interval contributes samples to the output.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "motionwright_domain::deserialize_music_source_start_sample"
    )]
    pub music_source_start_sample: Option<u32>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "motionwright_domain::deserialize_voice_cut_sha256"
    )]
    pub voice_cut_sha256: Option<String>,
    pub original_sfx: OriginalSfxSource,
    pub voice_gain_db: f64,
    pub music_gain_db: f64,
    pub sfx_gain_db: f64,
    pub duck_attenuation_db: f64,
    pub duck_attack_samples: u32,
    pub duck_release_samples: u32,
    #[serde(default, skip_serializing_if = "OriginalMixBusEnvelope::is_neutral")]
    pub voice_envelope: OriginalMixBusEnvelope,
    #[serde(default, skip_serializing_if = "OriginalMixBusEnvelope::is_neutral")]
    pub music_envelope: OriginalMixBusEnvelope,
    #[serde(default, skip_serializing_if = "OriginalMixBusEnvelope::is_neutral")]
    pub sfx_envelope: OriginalMixBusEnvelope,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "motionwright_domain::deserialize_silence_release"
    )]
    pub silence_release: Option<motionwright_domain::OriginalMixSilenceRelease>,
    pub voice_windows: Vec<VoiceActivityWindow>,
    pub sample_peak_guard_dbfs: f64,
    pub source_classification: String,
    pub owner_mixing_approval_authenticated: bool,
    pub is_mastered: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct OriginalMixEvidence {
    pub schema: String,
    pub source_plan_sha256: String,
    pub rendered_pcm_sha256: String,
    pub language: String,
    pub sample_rate: u32,
    pub channels: u8,
    pub frames: u64,
    pub measured_pcm_sample_peak_dbfs: f64,
    pub measured_pcm_rms_dbfs: f64,
    pub minimum_music_duck_gain: f64,
    pub measured_music_duck_windows: u32,
    pub input_source_checks: String,
    pub rendered_media: String,
    pub independently_verified_lufs: bool,
    pub independently_verified_true_peak: bool,
    pub listening_intelligibility_approved: bool,
    pub owner_release_approved: bool,
}
fn time_to_sample(r: RationalTime) -> Result<u64> {
    check(
        r.den > 0 && r.num >= 0,
        "Voice timing must be nonnegative rational",
    )?;
    let numerator = i128::from(r.num) * i128::from(SAMPLE_RATE);
    let denominator = i128::from(r.den);
    check(
        numerator % denominator == 0,
        "Narration time crosses a fractional source sample; explicit retime/resampling needed",
    )?;
    u64::try_from(numerator / denominator).map_err(|_| {
        MixError::Unsupported("Voice sample index exceeded bounded source clock".into())
    })
}
fn check_stem(asset: &PcmStemReceipt, project: &Project, n: u64) -> Result<()> {
    check(
        asset.sample_frames == n
            && valid_sha(&asset.source_asset_sha256)
            && valid_sha(&asset.decoded_pcm_sha256),
        "Mix stems must be exact 48-kHz source-length and PCM digest",
    )?;
    check(
        project.assets.iter().any(|registered| {
            registered.id == asset.asset_id
                && registered.media_type.starts_with("audio/")
                && registered.content_sha256.as_deref() == Some(asset.source_asset_sha256.as_str())
        }),
        "Mix stem is not a current project-owned source asset",
    )?;
    Ok(())
}
impl OriginalMixPlan {
    pub fn validate(&self, project: &Project) -> Result<()> {
        self.validate_with_budget(project, OriginalMixDecodeBudget::Audition15Seconds)
    }

    pub fn validate_with_budget(
        &self,
        project: &Project,
        budget: OriginalMixDecodeBudget,
    ) -> Result<()> {
        check_current(
            self.project_id == project.id
                && self.generation == project.generation
                && self.project_revision == project.revision,
            "Mix source project revision or generation changed",
        )?;
        check(
            self.schema == self.original_sfx.plan_schema()
                && self.project_id == project.id
                && self.generation == project.generation
                && self.project_revision == project.revision
                && self.sample_rate == 48000
                && self.channels == 2
                && (SAMPLE_RATE..=maximum_samples(budget)).contains(&self.sample_frames),
            "Mix cannot proceed on a stale project or unsupported PCM timebase",
        )?;
        let profile = project
            .deliverables
            .iter()
            .find(|item| item.id == self.deliverable_profile_id)
            .ok_or_else(|| MixError::Unsupported("Mix has no current delivery profile".into()))?;
        check(
            profile.audio_sample_rate_hz == self.sample_rate
                && profile.language == self.language
                && matches!(
                    self.language.as_str(),
                    "en" | "es" | "de" | "en-US" | "es-MX" | "es-ES" | "de-DE"
                ),
            "Localized mix must use the exact existing delivery profile/language",
        )?;
        project
            .audio
            .validate()
            .map_err(|err| MixError::Unsupported(err.to_string()))?;
        motionwright_domain::validate_deliverable_voice_authority(project, profile.id)
            .map_err(|error| mix_unsupported(error.to_string()))?;
        let voice_id = profile.voice_track_id.ok_or_else(|| {
            MixError::Unsupported("Bind one exact measured voice to the delivery profile".into())
        })?;
        let track = project
            .audio
            .voice_tracks
            .iter()
            .find(|voice| voice.id == voice_id)
            .ok_or_else(|| {
                MixError::Unsupported("Delivery profile measured voice is unavailable".into())
            })?;
        let cut = motionwright_domain::resolve_original_voice_cut(
            project,
            profile,
            self.voice_cut_sha256.as_deref(),
        )
        .map_err(|error| mix_unsupported(error.to_string()))?;
        let source_frames = time_to_sample(track.measured_duration)?;
        check(
            source_frames <= maximum_samples(budget)
                && cut.as_ref().map_or(source_frames, |cut| cut.output_frames)
                    == self.sample_frames
                && track.sample_rate_hz == 48000
                && track.channels == 2
                && track.asset_id == self.measured_voice.asset_id
                && track.source_sha256 == self.measured_voice.source_asset_sha256
                && project.assets.iter().any(|asset| {
                    asset.id == track.asset_id
                        && asset.content_sha256.as_deref() == Some(track.source_sha256.as_str())
                }),
            "Mix must retain the exact imported measured voice asset identity",
        )?;
        for envelope in [self.voice_envelope, self.music_envelope, self.sfx_envelope] {
            envelope
                .validate_for_sample_frames(self.sample_frames)
                .map_err(|error| mix_unsupported(error.to_string()))?;
        }
        check_stem(&self.measured_voice, project, source_frames)?;
        if let Some(music) = &self.original_music {
            let music_frames = music.sample_frames;
            let music_start = u64::from(self.music_source_start_sample.unwrap_or(0));
            check(
                music_frames <= maximum_samples(budget)
                    && music_start
                        .checked_add(self.sample_frames)
                        .is_some_and(|end| end <= music_frames)
                    && (self.music_source_start_sample.is_some()
                        || music_frames == self.sample_frames),
                "Music source window exceeds verified PCM length/decode budget or whole-source music differs from output duration",
            )?;
            check_stem(music, project, music_frames)?;
        } else {
            check(
                self.music_source_start_sample.is_none(),
                "Music source window requires an original music source",
            )?;
        }
        self.original_sfx.validate_source(
            project,
            self.deliverable_profile_id,
            self.sample_frames,
        )?;
        check(
            self.original_sfx.imported_asset_id() != Some(self.measured_voice.asset_id)
                && self.original_music.as_ref().is_none_or(|music| {
                    music.asset_id != self.measured_voice.asset_id
                        && self.original_sfx.imported_asset_id() != Some(music.asset_id)
                }),
            "Voice, music and SFX require distinct source assets",
        )?;
        for value in [self.voice_gain_db, self.music_gain_db, self.sfx_gain_db] {
            check(
                value.is_finite() && (-80.0..=12.0).contains(&value),
                "Mix source gain outside bounded dB profile",
            )?;
        }
        check(
            self.voice_gain_db == f64::from(project.audio.mix.voice_gain_db)
                && self.music_gain_db == f64::from(project.audio.mix.music_gain_db),
            "Voice/music mix gain differs from existing editorial domain state",
        )?;
        check(
            self.duck_attenuation_db.is_finite()
                && (0.0..=30.0).contains(&self.duck_attenuation_db)
                && (1..=48000).contains(&self.duck_attack_samples)
                && (1..=48000).contains(&self.duck_release_samples),
            "Sidechain ducking must have explicit bounded attenuation/attack/release",
        )?;
        check(
            self.sample_peak_guard_dbfs.is_finite()
                && (-6.0..=-0.1).contains(&self.sample_peak_guard_dbfs),
            "Mix needs a sample peak guard before independent true-peak measurement",
        )?;
        check(
            !self.owner_mixing_approval_authenticated
                && !self.is_mastered
                && self.source_classification
                    == "ORIGINAL_LICENSED_SOURCE_REQUIRED_NOT_SPEECH_VERIFIED",
            "Mix cannot self-grant human approval or mastering authority",
        )?;
        let has_reviewed_windows = self.original_music.is_some() || cut.is_some();
        if has_reviewed_windows {
            check(
                (1..=64).contains(&self.voice_windows.len()),
                "Ducking or voice conform requires explicitly reviewed nonempty source speech intervals",
            )?;
        } else {
            check(
                self.voice_windows.is_empty(),
                "Speech intervals require an original music source or a reviewed voice cut",
            )?;
        }
        let mut prev = 0u64;
        for (i, w) in self.voice_windows.iter().enumerate() {
            check(
                (i == 0 || w.start_sample >= prev)
                    && w.start_sample < w.end_exclusive
                    && w.end_exclusive <= self.sample_frames,
                "Voice duck windows are overlapping, unsorted or out of source bounds",
            )?;
            prev = w.end_exclusive;
        }
        if let Some(saved) = project
            .production_design
            .delivery_recipes
            .get(&self.deliverable_profile_id)
            .and_then(|recipe| recipe.original_mix.as_ref())
        {
            check(
                saved.music_asset_id == self.original_music.as_ref().map(|music| music.asset_id)
                    && saved.sfx_asset_id == self.original_sfx.imported_asset_id()
                    && saved.sfx_gain_db == self.sfx_gain_db
                    && saved.duck_attenuation_db == self.duck_attenuation_db
                    && saved.duck_attack_samples == self.duck_attack_samples
                    && saved.duck_release_samples == self.duck_release_samples
                    && saved.voice_envelope == self.voice_envelope
                    && saved.music_envelope == self.music_envelope
                    && saved.sfx_envelope == self.sfx_envelope
                    && saved.silence_release == self.silence_release
                    && saved.music_source_start_sample == self.music_source_start_sample
                    && saved.voice_cut_sha256 == self.voice_cut_sha256,
                "Mix sources, music window or envelopes differ from the saved delivery recipe",
            )?;
            if let Some(frames) = saved
                .validate_silence_release_source(project, profile)
                .map_err(|error| mix_unsupported(error.to_string()))?
            {
                check(
                    frames == self.sample_frames,
                    "Silence release requires the exact verified output sample count",
                )?;
            }
            if let Some(frames) = saved
                .music_window_output_frames(&project.scenes, profile)
                .map_err(|error| mix_unsupported(error.to_string()))?
            {
                check(
                    frames == self.sample_frames,
                    "Explicit music source window requires the measured voice to match the exact saved cut length",
                )?;
            }
        } else {
            check(
                self.original_music.is_some()
                    && self.music_source_start_sample.is_none()
                    && self.voice_cut_sha256.is_none()
                    && self.silence_release.is_none(),
                "An omitted music source, explicit source window, voice cut or silence release requires a saved delivery recipe",
            )?;
        }
        if has_reviewed_windows {
            let accepted = mix_voice_windows(project, track.id, cut.as_ref())?;
            check(
                accepted == self.voice_windows,
                "Mix duck windows differ from the project's source-bound reviewed transcript",
            )?;
        }
        Ok(())
    }
}
fn db_to_gain(value: f64) -> f64 {
    10.0_f64.powf(value / 20.0)
}
// The outer mixer supplies only already-started windows whose attack or
// release can still affect this sample. The sample expression is unchanged.
fn duck_gain(plan: &OriginalMixPlan, at: u64, active: &[VoiceActivityWindow], low: f64) -> f64 {
    let mut result = 1.0_f64;
    for interval in active {
        let start = interval.start_sample;
        let end = interval.end_exclusive;
        let attack = u64::from(plan.duck_attack_samples);
        let release = u64::from(plan.duck_release_samples);
        let current = if at < start {
            1.0
        } else if at < end {
            if at - start < attack {
                let progress = (at - start) as f64 / f64::from(plan.duck_attack_samples);
                1.0 + (low - 1.0) * progress
            } else {
                low
            }
        } else if at - end < release {
            // A short voice interval can end before attack reaches `low`.
            // Release from its reached gain at that exact sample boundary;
            // continuing attack or jumping to `low` would create a click.
            let reached = if end - start < attack {
                let progress = (end - start) as f64 / f64::from(plan.duck_attack_samples);
                1.0 + (low - 1.0) * progress
            } else {
                low
            };
            let progress = (at - end) as f64 / f64::from(plan.duck_release_samples);
            reached + (1.0 - reached) * progress
        } else {
            1.0
        };
        result = result.min(current);
    }
    result
}
/// Linear fades use sample spans, as the existing semantic-SFX mixer does:
/// n=0 is unity; n>0 starts/ends at exact zero and reaches unity at the
/// adjoining sample boundary. Validation forbids overlapping spans.
fn bus_envelope_gain(envelope: &OriginalMixBusEnvelope, at: u64, frames: u64) -> f64 {
    if envelope.muted {
        return 0.0;
    }
    let incoming = if envelope.fade_in_samples == 0 {
        1.0
    } else {
        (at as f64 / f64::from(envelope.fade_in_samples)).min(1.0)
    };
    let outgoing = if envelope.fade_out_samples == 0 {
        1.0
    } else {
        ((frames - 1 - at) as f64 / f64::from(envelope.fade_out_samples)).min(1.0)
    };
    incoming.min(outgoing)
}

fn digest_pcm(samples: &[u8], receipt: &PcmStemReceipt, maximum_samples: u64) -> Result<()> {
    check(
        samples.len() as u64 <= maximum_samples * 4
            && samples.len() as u64 == receipt.sample_frames * 4,
        "Mix PCM input size differs from admitted exact 16-bit stereo source",
    )?;
    let digest = hex::encode(Sha256::digest(samples));
    check(
        digest == receipt.decoded_pcm_sha256,
        "Mix cannot reuse an unverified/stale audio input digest",
    )
}
fn sample(bytes: &[u8], frame: usize, ch: usize) -> f64 {
    let idx = frame * 4 + ch * 2;
    f64::from(i16::from_le_bytes([bytes[idx], bytes[idx + 1]])) / 32768.0
}
/// Verified, sample-accurate source-only PCM rendering. The caller must
/// independently decode original files, retain source rights and measure
/// resulting R128 + intersample true peak before real delivery.
pub fn render_original_source_mix(
    plan: &OriginalMixPlan,
    project: &Project,
    voice: &[u8],
    music: &[u8],
    sfx: &[u8],
) -> Result<(Vec<u8>, OriginalMixEvidence)> {
    render_original_source_mix_with_budget(
        plan,
        project,
        voice,
        music,
        sfx,
        OriginalMixDecodeBudget::Audition15Seconds,
    )
}

pub fn render_original_source_mix_with_budget(
    plan: &OriginalMixPlan,
    project: &Project,
    voice: &[u8],
    music: &[u8],
    sfx: &[u8],
    budget: OriginalMixDecodeBudget,
) -> Result<(Vec<u8>, OriginalMixEvidence)> {
    let rendered = render_mix_pcm(
        plan,
        project,
        voice,
        music,
        sfx,
        budget,
        0..plan.sample_frames,
    )?;
    let rms = (rendered.sum_squared / (plan.sample_frames as f64 * 2.0)).sqrt();
    let level = |x: f64| if x == 0.0 { -120.0 } else { 20.0 * x.log10() };
    let evidence = OriginalMixEvidence {
        schema: "motionwright.original-mix-source-pcm/1".into(),
        source_plan_sha256: canonical_digest(plan)?,
        rendered_pcm_sha256: hex::encode(Sha256::digest(&rendered.pcm)),
        language: plan.language.clone(),
        sample_rate: 48000,
        channels: 2,
        frames: plan.sample_frames,
        measured_pcm_sample_peak_dbfs: level(rendered.peak),
        measured_pcm_rms_dbfs: level(rms),
        minimum_music_duck_gain: rendered.lowest_duck,
        measured_music_duck_windows: if rendered.music_duck_active {
            plan.voice_windows.len() as u32
        } else {
            0
        },
        input_source_checks: if plan.original_music.is_none() {
            "VOICE_AND_SELECTED_SFX_ALL_SOURCE_PCM_SHA256_VERIFIED"
        } else if plan.original_sfx.semantic_bus().is_some() {
            "VOICE_MUSIC_AND_SELECTED_SFX_BUS_ALL_SOURCE_PCM_SHA256_VERIFIED"
        } else {
            "ALL_THREE_FULL_PCM_SHA256_VERIFIED"
        }
        .into(),
        rendered_media: "RAW_PCM_S16LE_ONLY".into(),
        independently_verified_lufs: false,
        independently_verified_true_peak: false,
        listening_intelligibility_approved: false,
        owner_release_approved: false,
    };
    Ok((rendered.pcm, evidence))
}

struct RenderedMixPcm {
    pcm: Vec<u8>,
    peak: f64,
    sum_squared: f64,
    lowest_duck: f64,
    music_duck_active: bool,
}

fn render_mix_pcm(
    plan: &OriginalMixPlan,
    project: &Project,
    voice: &[u8],
    music: &[u8],
    sfx: &[u8],
    budget: OriginalMixDecodeBudget,
    range: std::ops::Range<u64>,
) -> Result<RenderedMixPcm> {
    plan.validate_with_budget(project, budget)?;
    let limit_samples = maximum_samples(budget);
    digest_pcm(voice, &plan.measured_voice, limit_samples)?;
    let music = if let Some(receipt) = &plan.original_music {
        digest_pcm(music, receipt, limit_samples)?;
        Some(music)
    } else {
        check(
            music.is_empty(),
            "Music PCM has no admitted original source",
        )?;
        None
    };
    plan.original_sfx
        .verify_pcm(sfx, (limit_samples * 4) as usize)?;
    let silence_release = plan
        .silence_release
        .map(|release| {
            release
                .fade_start(plan.sample_frames)
                .map(|start| (start, release))
        })
        .transpose()
        .map_err(|error| mix_unsupported(error.to_string()))?;
    let gains = [plan.voice_gain_db, plan.music_gain_db, plan.sfx_gain_db].map(db_to_gain);
    let limit = db_to_gain(plan.sample_peak_guard_dbfs);
    // A muted narration bus cannot trigger audible music ducking. A muted
    // music bus or zero attenuation likewise has no measured duck effect.
    // Retain the reviewed speech windows for source custody regardless.
    let music_duck_active = music.is_some()
        && !plan.voice_envelope.muted
        && !plan.music_envelope.muted
        && plan.duck_attenuation_db > 0.0;
    let mut out = Vec::with_capacity((range.end - range.start) as usize * 4);
    let mut peak = 0.0_f64;
    let mut sum_squared = 0.0_f64;
    let mut lowest_duck = 1.0_f64;
    let low = db_to_gain(-plan.duck_attenuation_db);
    let release = u64::from(plan.duck_release_samples);
    // A bounded forward scan avoids reevaluating future and expired voice
    // windows on each PCM sample. At most one interval is speaking, while
    // earlier short-voice releases may overlap; retain ALL live releases.
    // No additional full-cut buffer is allocated (180 seconds is permitted).
    let mut first_live = 0_usize;
    let mut started = 0_usize;
    // Bounds and the full original PCM digest were checked before this loop.
    let music_start = plan.music_source_start_sample.unwrap_or(0) as usize;
    let profile = project
        .deliverables
        .iter()
        .find(|p| p.id == plan.deliverable_profile_id)
        .ok_or_else(|| mix_unsupported("Mix delivery disappeared"))?;
    let cut = motionwright_domain::resolve_original_voice_cut(
        project,
        profile,
        plan.voice_cut_sha256.as_deref(),
    )
    .map_err(|error| mix_unsupported(error.to_string()))?;
    let mut cut_index = 0usize;
    for at in range {
        let index = at as usize;
        let voice_index = if let Some(cut) = &cut {
            while cut_index + 1 < cut.spans.len() && cut.spans[cut_index + 1].output_start <= at {
                cut_index += 1;
            }
            let span = &cut.spans[cut_index];
            (span.source_start + at - span.output_start) as usize
        } else {
            index
        };
        let duck = if music_duck_active {
            while started < plan.voice_windows.len()
                && plan.voice_windows[started].start_sample <= at
            {
                started += 1;
            }
            while first_live < started
                && plan.voice_windows[first_live].end_exclusive + release <= at
            {
                first_live += 1;
            }
            duck_gain(plan, at, &plan.voice_windows[first_live..started], low)
        } else {
            1.0
        };
        lowest_duck = lowest_duck.min(duck);
        let envelopes = [plan.voice_envelope, plan.music_envelope, plan.sfx_envelope]
            .map(|envelope| bus_envelope_gain(&envelope, index as u64, plan.sample_frames));
        // Apply the authored master release after the three verified buses.
        // Retain the existing unclipped-mix guard, including the silent tail.
        let release_gain = silence_release.map_or(1.0, |(start, release)| {
            let silence_start = plan.sample_frames - u64::from(release.silence_samples);
            if at >= silence_start {
                0.0
            } else if at <= start {
                1.0
            } else {
                (silence_start - at) as f64 / f64::from(release.fade_samples)
            }
        });
        for channel in 0..2 {
            let music_sample = music.map_or(0.0, |pcm| {
                sample(pcm, music_start + index, channel) * gains[1] * duck * envelopes[1]
            });
            let mixed = sample(voice, voice_index, channel) * gains[0] * envelopes[0]
                + music_sample
                + sample(sfx, index, channel) * gains[2] * envelopes[2];
            check(
                mixed.is_finite() && mixed.abs() < limit,
                "Original PCM mix would clip or violate guard: review gains instead of silently applying a limiter",
            )?;
            // PCM input uses sample / 32768.0 for both signs. Invert that
            // exact scale when quantizing: 32767.0 introduces a one-LSB
            // attenuation of otherwise unchanged original PCM16 samples.
            let quantized = (mixed * release_gain * 32768.0)
                .round()
                .clamp(-32768.0, 32767.0) as i16;
            // These receipt fields measure the actual emitted PCM, not the
            // unquantized mixing accumulator (which may round to silence).
            // Independent true-peak and LUFS verification are still required.
            let emitted = f64::from(quantized) / 32768.0;
            check(
                emitted.abs() < limit,
                "Emitted PCM16 exceeds the source sample-peak guard after quantization; lower gains explicitly",
            )?;
            peak = peak.max(emitted.abs());
            sum_squared += emitted * emitted;
            out.extend_from_slice(&quantized.to_le_bytes());
        }
    }
    Ok(RenderedMixPcm {
        pcm: out,
        peak,
        sum_squared,
        lowest_duck,
        music_duck_active,
    })
}
pub fn write_mix_wav<W: Write>(
    plan: &OriginalMixPlan,
    project: &Project,
    voice: &[u8],
    music: &[u8],
    sfx: &[u8],
    out: &mut W,
) -> Result<OriginalMixEvidence> {
    write_mix_wav_with_budget(
        plan,
        project,
        voice,
        music,
        sfx,
        out,
        OriginalMixDecodeBudget::Audition15Seconds,
    )
}

pub fn write_mix_wav_with_budget<W: Write>(
    plan: &OriginalMixPlan,
    project: &Project,
    voice: &[u8],
    music: &[u8],
    sfx: &[u8],
    out: &mut W,
    budget: OriginalMixDecodeBudget,
) -> Result<OriginalMixEvidence> {
    let (pcm, evidence) =
        render_original_source_mix_with_budget(plan, project, voice, music, sfx, budget)?;
    write_pcm16_wave(&pcm, out)?;
    Ok(evidence)
}

pub(crate) fn write_pcm16_wave<W: Write>(pcm: &[u8], out: &mut W) -> Result<()> {
    let n = u32::try_from(pcm.len())
        .map_err(|_| MixError::Unsupported("RIFF output byte budget exceeded".into()))?;
    if n == 0 || n % 4 != 0 || n > 48_000 * 180 * 4 {
        return Err(mix_unsupported(
            "PCM WAV output must contain bounded complete stereo samples",
        ));
    }
    let header = pcm16_wave_header(48_000, 2, n);
    out.write_all(&header)
        .map_err(|e| MixError::Unsupported(format!("RIFF header could not be written: {e}")))?;
    out.write_all(pcm)
        .map_err(|e| MixError::Unsupported(format!("PCM source could not be written: {e}")))?;
    Ok(())
}

pub(crate) fn pcm16_wave_header(rate: u32, channels: u16, n: u32) -> Vec<u8> {
    let align = channels * 2;
    let mut header = Vec::with_capacity(44);
    header.extend_from_slice(b"RIFF");
    header.extend_from_slice(&(36 + n).to_le_bytes());
    header.extend_from_slice(b"WAVEfmt ");
    header.extend_from_slice(&16_u32.to_le_bytes());
    header.extend_from_slice(&1_u16.to_le_bytes());
    header.extend_from_slice(&channels.to_le_bytes());
    header.extend_from_slice(&rate.to_le_bytes());
    header.extend_from_slice(&(rate * u32::from(align)).to_le_bytes());
    header.extend_from_slice(&align.to_le_bytes());
    header.extend_from_slice(&16_u16.to_le_bytes());
    header.extend_from_slice(b"data");
    header.extend_from_slice(&n.to_le_bytes());
    header
}

/// Derive sample windows from the existing authored transcript. Measured
/// alignment belongs to the selected source bytes, not only a confidence score.
pub fn reviewed_voice_windows(
    project: &Project,
    voice_track_id: Uuid,
) -> Result<Vec<VoiceActivityWindow>> {
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| track.id == voice_track_id)
        .ok_or_else(|| MixError::Unsupported("Selected source voice is absent".into()))?;
    let mut windows = project
        .audio
        .transcript
        .iter()
        .filter(|segment| segment.voice_track_id == voice_track_id)
        .map(|segment| {
            let admitted = match &segment.alignment {
                AlignmentEvidence::Manual => true,
                AlignmentEvidence::Measured {
                    source_sha256,
                    confidence_millis: Some(confidence),
                    ..
                } => source_sha256 == &track.source_sha256 && *confidence >= 800,
                _ => false,
            };
            check(
                admitted,
                "Ducking requires known intervals bound to the selected voice SHA-256",
            )?;
            Ok(VoiceActivityWindow {
                start_sample: time_to_sample(segment.start)?,
                end_exclusive: time_to_sample(segment.end)?,
            })
        })
        .collect::<Result<Vec<_>>>()?;
    windows.sort_by_key(|window| window.start_sample);
    Ok(windows)
}

fn mix_voice_windows(
    project: &Project,
    track_id: Uuid,
    cut: Option<&motionwright_domain::OriginalVoiceCut>,
) -> Result<Vec<VoiceActivityWindow>> {
    let original = reviewed_voice_windows(project, track_id)?;
    let Some(cut) = cut else {
        return Ok(original);
    };
    let mut output = Vec::new();
    for span in &cut.spans {
        for window in &original {
            if window.start_sample < span.source_end && window.end_exclusive > span.source_start {
                check(
                    window.start_sample >= span.source_start
                        && window.end_exclusive <= span.source_end,
                    "Reviewed voice interval crosses a selected scene boundary; re-align before conforming the cut",
                )?;
                output.push(VoiceActivityWindow {
                    start_sample: span.output_start + window.start_sample - span.source_start,
                    end_exclusive: span.output_start + window.end_exclusive - span.source_start,
                });
            }
        }
    }
    Ok(output)
}

fn saved_mix_inputs(
    project: &Project,
    profile_id: Uuid,
) -> Result<(&OriginalMixRecipe, &VoiceTrack, &DeliverableProfile)> {
    let profile = project
        .deliverables
        .iter()
        .find(|profile| profile.id == profile_id)
        .ok_or_else(|| MixError::Unsupported("Saved mix has no current delivery profile".into()))?;
    let recipe = project
        .production_design
        .delivery_recipes
        .get(&profile_id)
        .and_then(|recipe| recipe.original_mix.as_ref())
        .ok_or_else(|| {
            MixError::Unsupported(
                "Save an original mix in the delivery recipe before production".into(),
            )
        })?;
    recipe
        .validate(&project.assets)
        .map_err(|error| MixError::Unsupported(error.to_string()))?;
    recipe
        .validate_silence_release_source(project, profile)
        .map_err(|error| mix_unsupported(error.to_string()))?;
    check(
        project.audio.mix.target_lufs.is_none()
            && project.audio.mix.target_true_peak_dbfs.is_none(),
        "Saved mix has no native loudness/true-peak certification; measurement targets remain unsupported",
    )?;
    motionwright_domain::resolve_original_voice_cut(
        project,
        profile,
        recipe.voice_cut_sha256.as_deref(),
    )
    .map_err(|error| mix_unsupported(error.to_string()))?;
    let voice_id = profile.voice_track_id.ok_or_else(|| {
        MixError::Unsupported("Bind one measured voice to the saved mix delivery profile".into())
    })?;
    motionwright_domain::validate_deliverable_voice_authority(project, profile_id)
        .map_err(|error| mix_unsupported(error.to_string()))?;
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| track.id == voice_id)
        .ok_or_else(|| MixError::Unsupported("Saved mix voice is no longer present".into()))?;
    Ok((recipe, track, profile))
}

/// An application-owned result of the existing deterministic mixer. Private
/// fields and no deserializer prevent a WebView receipt from authorizing PCM.
/// The source voice remains a VoiceTrack; the mixed WAV never becomes one.
pub struct PreparedOriginalMix {
    plan: OriginalMixPlan,
    evidence: OriginalMixEvidence,
    wav_bytes: Vec<u8>,
    wav_sha256: String,
    audio_inputs_sha256: String,
    budget: OriginalMixDecodeBudget,
}

impl PreparedOriginalMix {
    pub fn plan(&self) -> &OriginalMixPlan {
        &self.plan
    }

    pub fn evidence(&self) -> &OriginalMixEvidence {
        &self.evidence
    }

    pub fn wav_bytes(&self) -> &[u8] {
        &self.wav_bytes
    }

    pub fn wav_sha256(&self) -> &str {
        &self.wav_sha256
    }

    pub fn audio_inputs_sha256(&self) -> &str {
        &self.audio_inputs_sha256
    }

    pub fn verify_project(&self, project: &Project, profile_id: Uuid) -> Result<()> {
        check_current(
            self.plan.project_id == project.id
                && self.plan.generation == project.generation
                && self.plan.project_revision == project.revision,
            "Prepared mix source revision or generation changed",
        )?;
        check_current(
            self.plan.deliverable_profile_id == profile_id,
            "Prepared mix belongs to another output profile",
        )?;
        saved_mix_inputs(project, profile_id)?;
        self.plan.validate_with_budget(project, self.budget)?;
        let fingerprint = variant_dependency_fingerprint(project, profile_id)
            .map_err(|error| MixError::Unsupported(error.to_string()))?;
        check_current(
            fingerprint.audio_inputs_sha256 == self.audio_inputs_sha256
                && canonical_digest(&self.plan)? == self.evidence.source_plan_sha256
                && self.wav_bytes.len() as u64 == 44 + self.plan.sample_frames * 4
                && hex::encode(Sha256::digest(&self.wav_bytes)) == self.wav_sha256,
            "Prepared mix source, plan or exact WAV bytes changed",
        )
    }
}

/// Read the existing canonical recipe and source custody, then use the same
/// PCM DSP as audition. This has no filesystem effects and grants no release,
/// human-listening or loudness authority. Staging and native mux remain in
/// their existing owner-scoped production operations.
pub fn prepare_saved_original_mix(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
) -> Result<PreparedOriginalMix> {
    prepare_saved_original_mix_with_budget(
        service,
        project_id,
        expected,
        profile_id,
        OriginalMixDecodeBudget::Audition15Seconds,
    )
}

/// Explicit native master policy. The default public audition factory above
/// retains its 15-second cap; a caller cannot widen it through JSON or an env var.
pub fn prepare_saved_original_mix_with_budget(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
    budget: OriginalMixDecodeBudget,
) -> Result<PreparedOriginalMix> {
    prepare_saved_original_mix_inner(
        service,
        project_id,
        expected,
        profile_id,
        budget,
        semantic_bus::SemanticSfxPreparation::Uncached(budget),
    )
}

/// The owner-local audition keeps at most one derived semantic SFX bus.
/// Advance it only after the complete current mix passes its source check.
pub fn prepare_saved_original_mix_for_audition(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
    cache: &mut crate::sfx_mix::SemanticSfxAuditionCache,
) -> Result<PreparedOriginalMix> {
    let mut candidate = cache.clone();
    let prepared = prepare_saved_original_mix_inner(
        service,
        project_id,
        expected,
        profile_id,
        OriginalMixDecodeBudget::Audition15Seconds,
        semantic_bus::SemanticSfxPreparation::CachedAudition(&mut candidate),
    )?;
    *cache = candidate;
    Ok(prepared)
}

fn prepare_saved_original_mix_inner(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
    budget: OriginalMixDecodeBudget,
    semantic_sfx: semantic_bus::SemanticSfxPreparation<'_>,
) -> Result<PreparedOriginalMix> {
    let SampleMixSources {
        project,
        plan,
        voice,
        music,
        sfx,
    } = read_saved_mix_sources(
        service,
        project_id,
        expected,
        profile_id,
        budget,
        semantic_sfx,
        None,
    )?;
    let mut wav_bytes = Vec::new();
    let evidence = write_mix_wav_with_budget(
        &plan,
        &project,
        &voice,
        &music,
        &sfx,
        &mut wav_bytes,
        budget,
    )?;
    let fingerprint = variant_dependency_fingerprint(&project, profile_id)
        .map_err(|error| MixError::Unsupported(error.to_string()))?;
    let result = PreparedOriginalMix {
        plan,
        evidence,
        wav_sha256: hex::encode(Sha256::digest(&wav_bytes)),
        wav_bytes,
        audio_inputs_sha256: fingerprint.audio_inputs_sha256,
        budget,
    };
    // The reads and DSP may have overlapped a real edit or generation replacement.
    let latest = service
        .project(project_id)
        .map_err(|_| mix_stale("Saved mix project became unavailable during preparation"))?;
    result.verify_project(&latest, profile_id)?;
    Ok(result)
}

/// Source verification may cover a complete master-capable cut, while DSP and
/// the returned WAV are restricted to one window. No master evidence is minted.
pub fn prepare_saved_original_mix_window(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
    window: OriginalMixAuditionWindow,
) -> Result<Vec<u8>> {
    let budget = OriginalMixDecodeBudget::FullCut180Seconds;
    let SampleMixSources {
        project,
        plan,
        voice,
        music,
        sfx,
    } = read_saved_mix_sources(
        service,
        project_id,
        expected,
        profile_id,
        budget,
        semantic_bus::SemanticSfxPreparation::Uncached(budget),
        Some(window),
    )?;
    let range = window.range(plan.sample_frames)?;
    let rendered = render_mix_pcm(&plan, &project, &voice, &music, &sfx, budget, range)?;
    let mut wav = Vec::with_capacity(44 + rendered.pcm.len());
    write_pcm16_wave(&rendered.pcm, &mut wav)?;
    let latest = service
        .project(project_id)
        .map_err(|_| mix_stale("Saved mix project became unavailable during preparation"))?;
    check_current(
        latest.stamp() == *expected,
        "Saved mix source revision or generation changed",
    )?;
    plan.validate_with_budget(&latest, budget)?;
    check_current(
        variant_dependency_fingerprint(&latest, profile_id)
            .map_err(|error| mix_unsupported(error.to_string()))?
            .audio_inputs_sha256
            == variant_dependency_fingerprint(&project, profile_id)
                .map_err(|error| mix_unsupported(error.to_string()))?
                .audio_inputs_sha256,
        "Saved mix sources changed while preparing the selected window",
    )?;
    Ok(wav)
}

struct SampleMixSources {
    project: Project,
    plan: OriginalMixPlan,
    voice: Vec<u8>,
    music: Vec<u8>,
    sfx: Vec<u8>,
}

fn read_saved_mix_sources(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
    budget: OriginalMixDecodeBudget,
    semantic_sfx: semantic_bus::SemanticSfxPreparation<'_>,
    window: Option<OriginalMixAuditionWindow>,
) -> Result<SampleMixSources> {
    let project = service
        .project(project_id)
        .map_err(|_| mix_stale("Saved mix source project is unavailable"))?;
    check_current(
        expected.resource == project.resource_key()
            && expected.generation == project.generation
            && expected.revision == project.revision,
        "Saved mix source revision or generation changed",
    )?;
    project
        .validate()
        .map_err(|error| MixError::Unsupported(error.to_string()))?;
    let (recipe, track, profile) = saved_mix_inputs(&project, profile_id)?;
    let cut = motionwright_domain::resolve_original_voice_cut(
        &project,
        profile,
        recipe.voice_cut_sha256.as_deref(),
    )
    .map_err(|error| mix_unsupported(error.to_string()))?;
    if let Some(window) = window {
        window.range(cut.as_ref().map_or_else(
            || time_to_sample(track.measured_duration),
            |cut| Ok(cut.output_frames),
        )?)?;
    }
    let voice_windows = if recipe.music_asset_id.is_some() || cut.is_some() {
        mix_voice_windows(&project, track.id, cut.as_ref())?
    } else {
        Vec::new()
    };
    let decode = |asset_id| {
        service
            .decoded_stem_for_original_mix_with_budget(project.id, expected, asset_id, budget)
            .map_err(|error| {
                let current = service.project(project.id).ok();
                let stale = current
                    .as_ref()
                    .is_none_or(|current| current.stamp() != *expected)
                    || matches!(
                        error,
                        motionwright_storage::StorageError::GenerationConflict
                            | motionwright_storage::StorageError::Conflict { .. }
                            | motionwright_storage::StorageError::BlobMissing { .. }
                            | motionwright_storage::StorageError::InvalidBlobDigest
                            | motionwright_storage::StorageError::UnsafeSourcePath(_)
                    );
                if stale {
                    mix_stale("Saved mix source identity or CAS custody changed")
                } else {
                    mix_unsupported("Saved mix PCM source failed supported WAV/budget verification")
                }
            })
    };
    let voice = decode(track.asset_id)?;
    let output_frames = cut
        .as_ref()
        .map_or(voice.sample_frames, |cut| cut.output_frames);
    let music = recipe
        .music_asset_id
        .map(|id| decode(id).map(|pcm| (id, pcm)))
        .transpose()?;
    let base_sfx = recipe
        .sfx_asset_id
        .map(|id| decode(id).map(|pcm| (id, pcm)))
        .transpose()?;
    let receipt = |asset_id, pcm: &motionwright_service::OriginalMixDecodedPcm| PcmStemReceipt {
        asset_id,
        source_asset_sha256: pcm.original_asset_sha256.clone(),
        decoded_pcm_sha256: pcm.decoded_pcm_sha256.clone(),
        sample_frames: pcm.sample_frames,
    };
    let base_sfx = base_sfx.map(|(id, pcm)| (receipt(id, &pcm), pcm.interleaved_s16le));
    let (sfx_source, sfx_pcm) = semantic_bus::prepare_sfx_source(
        service,
        &project,
        expected,
        profile_id,
        base_sfx,
        output_frames,
        semantic_sfx,
    )?;
    let plan = OriginalMixPlan {
        schema: sfx_source.plan_schema().into(),
        project_id: project.id,
        generation: project.generation,
        project_revision: project.revision,
        deliverable_profile_id: profile.id,
        language: profile.language.clone(),
        sample_rate: 48_000,
        channels: 2,
        sample_frames: output_frames,
        measured_voice: receipt(track.asset_id, &voice),
        original_music: music.as_ref().map(|(id, pcm)| receipt(*id, pcm)),
        music_source_start_sample: recipe.music_source_start_sample,
        voice_cut_sha256: recipe.voice_cut_sha256.clone(),
        original_sfx: sfx_source,
        voice_gain_db: f64::from(project.audio.mix.voice_gain_db),
        music_gain_db: f64::from(project.audio.mix.music_gain_db),
        sfx_gain_db: recipe.sfx_gain_db,
        duck_attenuation_db: recipe.duck_attenuation_db,
        duck_attack_samples: recipe.duck_attack_samples,
        duck_release_samples: recipe.duck_release_samples,
        voice_envelope: recipe.voice_envelope,
        music_envelope: recipe.music_envelope,
        sfx_envelope: recipe.sfx_envelope,
        silence_release: recipe.silence_release,
        voice_windows,
        sample_peak_guard_dbfs: -1.0,
        source_classification: "ORIGINAL_LICENSED_SOURCE_REQUIRED_NOT_SPEECH_VERIFIED".into(),
        owner_mixing_approval_authenticated: false,
        is_mastered: false,
    };
    Ok(SampleMixSources {
        project,
        plan,
        voice: voice.interleaved_s16le,
        music: music.map_or_else(Vec::new, |(_, pcm)| pcm.interleaved_s16le),
        sfx: sfx_pcm,
    })
}
