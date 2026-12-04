//! Read-only, owner-scoped final A/V source readiness for a native
//! multi-segment MLT video. Does not claim a video timeline or mux exists.
use crate::{
    mlt_edit_plan::MltNativeVideoRecipe,
    original_mix::{OriginalMixAuditionWindow, PreparedOriginalMix},
    production::{MltPreparedMezzanines, verified_native_media_path},
};
use motionwright_domain::{
    AlignmentEvidence, AudioCodec, DeliverableProfile, OutputColorSpace, OutputContainer, Project,
    RevisionStamp, VideoCodec, transcript_for_profile,
};
use motionwright_service::{
    ASSET_MEDIA_RANGE_BYTES, StudioService, VerifiedAssetMedia, VerifiedMasterVoice,
};
use semwright_native_sdk::{Error, ErrorCode, Result as NativeResult};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::Path,
};
use uuid::Uuid;

const MAX_FFV1_SEGMENTS: usize = 64;
const MAX_FFV1_BYTES: u64 = 512 * 1024 * 1024;
const MAX_FFV1_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_WAV_BYTES: u64 = 256 * 1024 * 1024;
const AUDIO_RATE: u64 = 48_000;

fn invalid(reason: impl Into<String>) -> Error {
    Error::new(ErrorCode::InvalidArgument, reason)
}
fn stale(reason: impl Into<String>) -> Error {
    Error::new(ErrorCode::StaleReference, reason)
}
fn unsupported(reason: impl Into<String>) -> Error {
    Error::new(ErrorCode::Unsupported, reason)
}
fn digest_valid(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The exact positive-rational equality test uses cross multiplication;
/// no float FPS, no rounded milliseconds, and no hidden resampling/padding.
fn measured_voice_matches_cut(
    time_num: i64,
    time_den: i64,
    frame_count: u64,
    fps_num: u32,
    fps_den: u32,
) -> NativeResult<()> {
    if time_num <= 0 || time_den <= 0 || frame_count == 0 || fps_num == 0 || fps_den == 0 {
        return Err(invalid("Native AV source has invalid rational timing"));
    }
    let voice = i128::from(time_num)
        .checked_mul(i128::from(fps_num))
        .ok_or_else(|| invalid("Voice time numerator overflow"))?;
    let video = i128::from(frame_count)
        .checked_mul(i128::from(time_den))
        .and_then(|value| value.checked_mul(i128::from(fps_den)))
        .ok_or_else(|| invalid("Video time numerator overflow"))?;
    let tolerance = i128::from(time_den)
        .checked_mul(i128::from(fps_num))
        .ok_or_else(|| invalid("Audio alignment tolerance overflow"))?;
    let sample_delta = voice
        .abs_diff(video)
        .checked_mul(u128::from(AUDIO_RATE))
        .ok_or_else(|| invalid("Audio alignment sample count overflow"))?;
    if sample_delta > tolerance as u128 {
        return Err(unsupported(
            "Measured voice and verified multi-segment video cut differ by more than one 48 kHz sample; no silent time-stretch, trim or padding",
        ));
    }
    Ok(())
}

fn wav_u16(bytes: &[u8]) -> u16 {
    u16::from_le_bytes([bytes[0], bytes[1]])
}
fn wav_u32(bytes: &[u8]) -> u32 {
    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

/// Inspect the complete bounded WAV chunk index. Voice metadata is not a
/// substitute for sample rate/channels/frame count declared by the file.
fn wave_sample_frames<R: Read + Seek>(file: &mut R, file_len: u64) -> NativeResult<u64> {
    wave_sample_frames_with_format(file, file_len, false)
}

/// Reuse the existing complete RIFF index for the actual final decoded file.
/// This inspects its representation and clock; it is not another decoder/meter.
pub(crate) fn decoded_pcm16_sample_frames(bytes: &[u8]) -> NativeResult<u64> {
    if !(44..=MAX_WAV_BYTES).contains(&(bytes.len() as u64)) {
        return Err(unsupported(
            "Decoded PCM16 WAV is outside the bounded native file policy",
        ));
    }
    wave_sample_frames_with_format(&mut std::io::Cursor::new(bytes), bytes.len() as u64, true)
}

fn wave_sample_frames_with_format<R: Read + Seek>(
    file: &mut R,
    file_len: u64,
    require_pcm16: bool,
) -> NativeResult<u64> {
    wave_sample_frames_for_format(file, file_len, require_pcm16, 48_000, 2)
}

/// The same bounded RIFF index used for the final master, with the expected
/// measured clock supplied for the separate original-take playback path.
fn wave_sample_frames_for_format<R: Read + Seek>(
    file: &mut R,
    file_len: u64,
    require_pcm16: bool,
    expected_rate: u32,
    expected_channels: u16,
) -> NativeResult<u64> {
    Ok(wave_pcm_index_for_format(
        file,
        file_len,
        require_pcm16,
        expected_rate,
        expected_channels,
    )?
    .0)
}

fn wave_pcm_index_for_format<R: Read + Seek>(
    file: &mut R,
    file_len: u64,
    require_pcm16: bool,
    expected_rate: u32,
    expected_channels: u16,
) -> NativeResult<(u64, u64, u64)> {
    file.rewind()
        .map_err(|_| stale("Imported WAV cannot be rewound"))?;
    let mut riff = [0_u8; 12];
    file.read_exact(&mut riff)
        .map_err(|_| stale("Imported measured WAV has an incomplete RIFF header"))?;
    if &riff[..4] != b"RIFF"
        || &riff[8..12] != b"WAVE"
        || u64::from(wav_u32(&riff[4..8])) + 8 != file_len
    {
        return Err(unsupported(
            "Measured source is not a complete RIFF/WAVE file",
        ));
    }
    let mut pos = 12_u64;
    let mut format: Option<u16> = None;
    let mut audio_bytes: Option<(u64, u64)> = None;
    for _ in 0..256 {
        if pos == file_len {
            break;
        }
        if pos.checked_add(8).is_none_or(|after| after > file_len) {
            return Err(unsupported(
                "Imported WAV contains a truncated chunk header",
            ));
        }
        file.seek(SeekFrom::Start(pos))
            .map_err(|_| stale("Imported WAV chunk cannot be located"))?;
        let mut header = [0_u8; 8];
        file.read_exact(&mut header)
            .map_err(|_| stale("Imported WAV chunk header changed"))?;
        let size = u64::from(wav_u32(&header[4..8]));
        let end = pos
            .checked_add(8)
            .and_then(|start| start.checked_add(size))
            .ok_or_else(|| invalid("RIFF chunk size overflow"))?;
        if end > file_len {
            return Err(unsupported("Imported WAV chunk extends outside the source"));
        }
        if &header[..4] == b"fmt " {
            if format.is_some() || size < 16 {
                return Err(unsupported(
                    "Imported WAV has missing or duplicate PCM format",
                ));
            }
            let mut fmt = [0_u8; 16];
            file.read_exact(&mut fmt)
                .map_err(|_| stale("Measured WAV format chunk changed"))?;
            let kind = wav_u16(&fmt[0..2]);
            let channels = wav_u16(&fmt[2..4]);
            let hz = wav_u32(&fmt[4..8]);
            let byte_rate = wav_u32(&fmt[8..12]);
            let align = wav_u16(&fmt[12..14]);
            let bits = wav_u16(&fmt[14..16]);
            if !matches!((kind, bits), (1, 16 | 24 | 32) | (3, 32))
                || (require_pcm16 && (kind != 1 || bits != 16))
                || channels != expected_channels
                || hz != expected_rate
                || align != channels * bits / 8
                || byte_rate != hz * u32::from(align)
            {
                return Err(unsupported(if require_pcm16 {
                    if expected_rate == 48_000 && expected_channels == 2 {
                        "Final decoded WAV content is not exact 48 kHz stereo PCM16"
                    } else {
                        "Original take WAV content is not PCM16 at its measured clock"
                    }
                } else {
                    "Measured WAV content is not 48 kHz stereo PCM16/24/32 or float32"
                }));
            }
            format = Some(align);
        } else if &header[..4] == b"data" {
            if audio_bytes.is_some() {
                return Err(unsupported(
                    "WAV contains ambiguous duplicate audio sample chunks",
                ));
            }
            audio_bytes = Some((pos + 8, size));
        }
        pos = end
            .checked_add(size % 2)
            .ok_or_else(|| invalid("WAV padding overflows its source length"))?;
        if pos > file_len {
            return Err(unsupported("WAV has incomplete chunk padding"));
        }
    }
    if pos != file_len {
        return Err(unsupported(
            "Measured WAV contains too many or incomplete chunks",
        ));
    }
    let align = u64::from(
        format.ok_or_else(|| unsupported("Measured WAV is missing a supported format chunk"))?,
    );
    let (offset, size) =
        audio_bytes.ok_or_else(|| unsupported("Measured WAV is missing sample data"))?;
    if size == 0 || align == 0 || size % align != 0 {
        return Err(unsupported(
            "Measured WAV does not contain complete stereo PCM frames",
        ));
    }
    Ok((size / align, offset, align))
}

/// Bounded, read-only local listening to one selected measured original
/// take. No active-take mutation, decoding into a new asset, effect grant,
/// path from the client, or approval is involved. Returned bytes are the
/// original CAS container, not an audition mix or a derived waveform.
pub const MAX_VOICE_AUDITION_BYTES: u64 = 16 * 1024 * 1024;

/// Source-frame interval to copy verbatim into a bounded listening WAV.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OriginalVoiceWindow {
    pub start_frame: u64,
    pub frame_count: u64,
}

/// Adapt the held, block-verified original to the existing RIFF index reader.
struct VoiceWindowReader {
    source: VerifiedAssetMedia,
    position: u64,
}

impl Read for VoiceWindowReader {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        let count = (buffer.len() as u64)
            .min(self.source.size_bytes() - self.position)
            .min(ASSET_MEDIA_RANGE_BYTES);
        if count == 0 {
            return Ok(0);
        }
        let bytes = self
            .source
            .read_range(self.position, self.position + count - 1)
            .map_err(|_| std::io::Error::other("Original voice media range changed"))?;
        buffer[..bytes.len()].copy_from_slice(&bytes);
        self.position += bytes.len() as u64;
        Ok(bytes.len())
    }
}

impl Seek for VoiceWindowReader {
    fn seek(&mut self, to: SeekFrom) -> std::io::Result<u64> {
        let length = i128::from(self.source.size_bytes());
        let next = match to {
            SeekFrom::Start(at) => i128::from(at),
            SeekFrom::End(delta) => length + i128::from(delta),
            SeekFrom::Current(delta) => i128::from(self.position) + i128::from(delta),
        };
        if !(0..=length).contains(&next) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Seek outside the verified WAV",
            ));
        }
        self.position = next as u64;
        Ok(self.position)
    }
}

/// Listen to complete samples of an imported take through the verified original
/// handle. This path never publishes a file, changes selection or runs a codec.
pub fn read_measured_voice_window(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    track_id: Uuid,
    expected_source_sha256: &str,
    window: &OriginalVoiceWindow,
) -> NativeResult<Vec<u8>> {
    let project = service
        .project(project_id)
        .map_err(|_| stale("Original voice audition project is unavailable"))?;
    if project.stamp() != *expected || !digest_valid(expected_source_sha256) {
        return Err(stale(
            "Original voice audition revision or source digest changed",
        ));
    }
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| track.id == track_id && track.source_sha256 == expected_source_sha256)
        .ok_or_else(|| stale("Selected measured voice take or source digest changed"))?;
    let rate = track.sample_rate_hz;
    let channels = track.channels;
    if !(8_000..=96_000).contains(&rate)
        || !matches!(channels, 1 | 2)
        || track.measured_duration.num <= 0
        || track.measured_duration.den <= 0
    {
        return Err(unsupported(
            "Original voice windows require measured mono/stereo PCM16 WAV at 8–96 kHz",
        ));
    }
    let measured = &track.measured_duration;
    let scaled = i128::from(measured.num) * i128::from(rate);
    let den = i128::from(measured.den);
    if scaled % den != 0 {
        return Err(stale(
            "Original voice duration does not match complete samples",
        ));
    }
    let end = window
        .start_frame
        .checked_add(window.frame_count)
        .filter(|end| i128::from(*end) <= scaled / den)
        .filter(|_| (1..=u64::from(rate) * 15).contains(&window.frame_count))
        .ok_or_else(|| {
            invalid("Choose a nonempty original voice window of up to 15 seconds within the take")
        })?;
    let source = service
        .verified_asset_media(project_id, expected, track.asset_id, expected_source_sha256)
        .map_err(|_| {
            stale("Original voice WAV is missing, changed or outside verified media bounds")
        })?;
    if source.media_kind().media_type() != "audio/wav" {
        return Err(unsupported(
            "Original voice windows require the imported WAV container",
        ));
    }
    let size = source.size_bytes();
    let mut source = VoiceWindowReader {
        source,
        position: 0,
    };
    let (frames, offset, align) =
        wave_pcm_index_for_format(&mut source, size, true, rate, channels)?;
    if i128::from(frames) != scaled / den || end > frames {
        return Err(stale(
            "Original voice WAV frame count differs from the measured take",
        ));
    }
    let byte_count = (window.frame_count * align) as usize;
    let mut wav = crate::original_mix::pcm16_wave_header(rate, channels, byte_count as u32);
    wav.resize(44 + byte_count, 0);
    source
        .seek(SeekFrom::Start(offset + window.start_frame * align))
        .and_then(|_| source.read_exact(&mut wav[44..]))
        .map_err(|_| stale("The verified original voice window became unavailable"))?;
    let latest = service
        .project(project_id)
        .map_err(|_| stale("Original voice audition project became unavailable"))?;
    if latest.stamp() != *expected {
        return Err(stale(
            "Original voice audition revision changed during the read",
        ));
    }
    Ok(wav)
}

pub fn read_measured_voice_audition(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    track_id: Uuid,
    expected_source_sha256: &str,
) -> NativeResult<Vec<u8>> {
    let (track, bytes) = {
        let shared = service.store();
        let store = shared.lock();
        let project = store
            .load_project(project_id)
            .map_err(|_| stale("Original voice audition project is unavailable"))?;
        if project.stamp() != *expected || !digest_valid(expected_source_sha256) {
            return Err(stale(
                "Original voice audition revision or source digest changed",
            ));
        }
        let track = project
            .audio
            .voice_tracks
            .iter()
            .find(|track| track.id == track_id)
            .ok_or_else(|| stale("Selected measured voice take is unavailable"))?;
        let asset = project
            .assets
            .iter()
            .find(|asset| asset.id == track.asset_id)
            .ok_or_else(|| stale("Selected measured voice asset is unavailable"))?;
        if track.source_sha256 != expected_source_sha256
            || asset.content_sha256.as_deref() != Some(expected_source_sha256)
            || !matches!(
                asset.media_type.as_str(),
                "audio/wav" | "audio/x-wav" | "audio/wave"
            )
        {
            return Err(unsupported(
                "Original voice audition requires the exact imported measured WAV",
            ));
        }
        if !(8_000..=96_000).contains(&track.sample_rate_hz)
            || !matches!(track.channels, 1 | 2)
            || track.measured_duration.num <= 0
            || track.measured_duration.den <= 0
            || i128::from(track.measured_duration.num)
                > i128::from(track.measured_duration.den) * 180
        {
            return Err(unsupported(
                "Original voice audition supports mono/stereo PCM16 WAV at 8-96 kHz, up to 180 seconds and 16 MiB",
            ));
        }
        let bytes = store
            .read_blob(expected_source_sha256, MAX_VOICE_AUDITION_BYTES)
            .map_err(|_| {
                stale(
                    "Original voice WAV is missing, changed or exceeds the 16 MiB listening limit",
                )
            })?;
        (track.clone(), bytes)
    };
    // Inspect the exact captured bytes, not a path that can be replaced.
    // Existing mastering/decoded-PCM callers retain their original policy.
    let frames = wave_sample_frames_for_format(
        &mut std::io::Cursor::new(&bytes),
        bytes.len() as u64,
        true,
        track.sample_rate_hz,
        track.channels,
    )?;
    if i128::from(frames) * i128::from(track.measured_duration.den)
        != i128::from(track.measured_duration.num) * i128::from(track.sample_rate_hz)
    {
        return Err(stale(
            "Original voice WAV frame count differs from the measured take",
        ));
    }
    let latest = service
        .project(project_id)
        .map_err(|_| stale("Original voice audition project became unavailable"))?;
    if latest.stamp() != *expected
        || !latest.audio.voice_tracks.iter().any(|item| item == &track)
        || !latest.assets.iter().any(|asset| {
            asset.id == track.asset_id
                && asset.content_sha256.as_deref() == Some(expected_source_sha256)
                && matches!(
                    asset.media_type.as_str(),
                    "audio/wav" | "audio/x-wav" | "audio/wave"
                )
        })
    {
        return Err(stale(
            "Original voice source changed during audition preparation",
        ));
    }
    Ok(bytes)
}

/// Private fields bind the original source and the exact derived voice-only WAV.
/// This value is not deserializable or a grant, and never adds an imported asset.
pub struct PreparedVoiceCut {
    stamp: RevisionStamp,
    profile_id: Uuid,
    track_id: Uuid,
    asset_id: Uuid,
    source_sha256: String,
    source_pcm_sha256: String,
    cut_sha256: String,
    source_frames: u64,
    output_frames: u64,
    audio_inputs_sha256: String,
    wav_sha256: String,
    wav: Vec<u8>,
}

impl PreparedVoiceCut {
    pub fn wav_bytes(&self) -> &[u8] {
        &self.wav
    }
    pub fn wav_sha256(&self) -> &str {
        &self.wav_sha256
    }
    pub fn audio_inputs_sha256(&self) -> &str {
        &self.audio_inputs_sha256
    }
    pub fn source_sha256(&self) -> &str {
        &self.source_sha256
    }
    pub fn source_pcm_sha256(&self) -> &str {
        &self.source_pcm_sha256
    }
    pub fn cut_sha256(&self) -> &str {
        &self.cut_sha256
    }
    pub fn source_frames(&self) -> u64 {
        self.source_frames
    }
    pub fn output_frames(&self) -> u64 {
        self.output_frames
    }
    pub fn track_id(&self) -> Uuid {
        self.track_id
    }
    pub fn asset_id(&self) -> Uuid {
        self.asset_id
    }
    pub fn profile_id(&self) -> Uuid {
        self.profile_id
    }

    pub fn verify_project(&self, project: &Project, profile_id: Uuid) -> NativeResult<()> {
        if self.stamp != project.stamp() || self.profile_id != profile_id {
            return Err(stale(
                "Prepared voice-only cut belongs to another saved revision or profile",
            ));
        }
        let (profile, cut) = voice_only_cut_inputs(project, profile_id)?;
        let track = project
            .audio
            .voice_tracks
            .iter()
            .find(|track| Some(track.id) == profile.voice_track_id)
            .ok_or_else(|| stale("Prepared voice-only take is absent"))?;
        let fingerprint = motionwright_domain::variant_dependency_fingerprint(project, profile_id)
            .map_err(|e| unsupported(e.to_string()))?;
        if track.id != self.track_id
            || track.asset_id != self.asset_id
            || track.source_sha256 != self.source_sha256
            || cut.sha256 != self.cut_sha256
            || cut.source_frames != self.source_frames
            || cut.output_frames != self.output_frames
            || fingerprint.audio_inputs_sha256 != self.audio_inputs_sha256
            || self.wav.len() as u64 != 44 + self.output_frames * 4
            || hex::encode(Sha256::digest(&self.wav)) != self.wav_sha256
        {
            return Err(stale(
                "Prepared voice-only source identity, clock or exact WAV changed",
            ));
        }
        Ok(())
    }
}

fn voice_only_cut_inputs(
    project: &Project,
    profile_id: Uuid,
) -> NativeResult<(&DeliverableProfile, motionwright_domain::OriginalVoiceCut)> {
    motionwright_domain::validate_deliverable_voice_authority(project, profile_id)
        .map_err(|e| unsupported(e.to_string()))?;
    let profile = project
        .deliverables
        .iter()
        .find(|profile| profile.id == profile_id)
        .ok_or_else(|| unsupported("Voice-only delivery profile is absent"))?;
    let recipe = project
        .production_design
        .delivery_recipes
        .get(&profile_id)
        .ok_or_else(|| unsupported("Save an explicitly reviewed voice-only cut"))?;
    if recipe.original_mix.is_some()
        || project.audio.mix.voice_gain_db != 0.0
        || project.audio.mix.target_lufs.is_some()
        || project.audio.mix.target_true_peak_dbfs.is_some()
        || !project
            .validated_sfx_schedule_for_profile(profile_id)
            .map_err(|e| unsupported(e.to_string()))?
            .is_empty()
    {
        return Err(unsupported(
            "Voice-only cut cannot discard authored gain, original mix or selected SFX",
        ));
    }
    let cut = motionwright_domain::resolve_original_voice_cut(
        project,
        profile,
        recipe.voice_only_cut_sha256.as_deref(),
    )
    .map_err(|e| unsupported(e.to_string()))?
    .ok_or_else(|| unsupported("No reviewed voice-only montage is selected"))?;
    Ok((profile, cut))
}

/// Reuse Storage's exact CAS read and the existing bounded RIFF index. Only
/// PCM16 is admitted: copying the selected byte ranges does not resample,
/// normalize, round samples, or re-encode a higher-bit-depth original.
pub fn prepare_saved_voice_cut(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
    budget: motionwright_service::OriginalMixDecodeBudget,
) -> NativeResult<PreparedVoiceCut> {
    let project = service
        .project(project_id)
        .map_err(|_| stale("Voice-only source project is unavailable"))?;
    if project.stamp() != *expected {
        return Err(stale("Voice-only source revision changed"));
    }
    let (profile, cut) = voice_only_cut_inputs(&project, profile_id)?;
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| Some(track.id) == profile.voice_track_id)
        .ok_or_else(|| stale("Voice-only source take is absent"))?;
    let (max_frames, max_bytes) = match budget {
        motionwright_service::OriginalMixDecodeBudget::Audition15Seconds => {
            (48_000 * 15, 8 * 1024 * 1024)
        }
        motionwright_service::OriginalMixDecodeBudget::FullCut180Seconds => {
            (48_000 * 180, 64 * 1024 * 1024)
        }
    };
    if cut.source_frames > max_frames || cut.output_frames > max_frames {
        return Err(unsupported(
            "Voice-only cut exceeds the selected bounded source duration",
        ));
    }
    let original = {
        let shared = service.store();
        let store = shared.lock();
        let before = store
            .load_project(project_id)
            .map_err(|_| stale("Voice-only source project is unavailable"))?;
        if before.stamp() != *expected {
            return Err(stale("Voice-only source revision changed"));
        }
        store
            .read_blob(&track.source_sha256, max_bytes)
            .map_err(|_| stale("Voice-only original WAV is missing or changed"))?
    };
    let (frames, offset, align) = wave_pcm_index_for_format(
        &mut std::io::Cursor::new(&original),
        original.len() as u64,
        true,
        48_000,
        2,
    )?;
    if frames != cut.source_frames || align != 4 {
        return Err(stale(
            "Voice-only source WAV sample count differs from its reviewed source clock",
        ));
    }
    let original_pcm = &original[offset as usize..(offset + frames * 4) as usize];
    let mut pcm = Vec::with_capacity((cut.output_frames * 4) as usize);
    for span in &cut.spans {
        pcm.extend_from_slice(
            &original_pcm[(span.source_start * 4) as usize..(span.source_end * 4) as usize],
        );
    }
    let mut wav = Vec::new();
    crate::original_mix::write_pcm16_wave(&pcm, &mut wav).map_err(|e| e.into_native())?;
    let fingerprint = motionwright_domain::variant_dependency_fingerprint(&project, profile_id)
        .map_err(|e| unsupported(e.to_string()))?;
    let result = PreparedVoiceCut {
        stamp: expected.clone(),
        profile_id,
        track_id: track.id,
        asset_id: track.asset_id,
        source_sha256: track.source_sha256.clone(),
        source_pcm_sha256: hex::encode(Sha256::digest(original_pcm)),
        cut_sha256: cut.sha256,
        source_frames: cut.source_frames,
        output_frames: cut.output_frames,
        audio_inputs_sha256: fingerprint.audio_inputs_sha256,
        wav_sha256: hex::encode(Sha256::digest(&wav)),
        wav,
    };
    let latest = service
        .project(project_id)
        .map_err(|_| stale("Voice-only source project became unavailable"))?;
    result.verify_project(&latest, profile_id)?;
    Ok(result)
}

/// Read one output window of the saved voice-only cut through the original
/// verified WAV handle. The cut's own sample map determines every source range.
pub fn read_saved_voice_cut_window(
    service: &StudioService,
    project_id: Uuid,
    expected: &RevisionStamp,
    profile_id: Uuid,
    track_id: Uuid,
    source_sha256: &str,
    window: OriginalMixAuditionWindow,
) -> NativeResult<Vec<u8>> {
    let project = service
        .project(project_id)
        .map_err(|_| stale("Voice-only source project is unavailable"))?;
    if project.stamp() != *expected {
        return Err(stale("Voice-only source revision changed"));
    }
    let (profile, cut) = voice_only_cut_inputs(&project, profile_id)?;
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| {
            Some(track.id) == profile.voice_track_id
                && track.id == track_id
                && track.source_sha256 == source_sha256
        })
        .ok_or_else(|| stale("Voice-only audition source differs from the selected take"))?;
    let range = window
        .range(cut.output_frames)
        .map_err(|error| error.into_native())?;
    let original = service
        .verified_asset_media(project_id, expected, track.asset_id, source_sha256)
        .map_err(|_| stale("Voice-only original WAV is missing or changed"))?;
    let size = original.size_bytes();
    if size > 64 * 1024 * 1024 || original.media_kind().media_type() != "audio/wav" {
        return Err(unsupported(
            "Voice-only cut requires a bounded original WAV",
        ));
    }
    let mut reader = VoiceWindowReader {
        source: original,
        position: 0,
    };
    let (frames, offset, align) = wave_pcm_index_for_format(&mut reader, size, true, 48_000, 2)?;
    if frames != cut.source_frames || align != 4 {
        return Err(stale(
            "Voice-only original differs from the reviewed source clock",
        ));
    }

    let byte_count = (window.frame_count * align) as usize;
    let mut wav = crate::original_mix::pcm16_wave_header(48_000, 2, byte_count as u32);
    wav.resize(44 + byte_count, 0);
    let mut covered = range.start;
    for span in &cut.spans {
        let end = range
            .end
            .min(span.output_start + span.source_end - span.source_start);
        let start = range.start.max(span.output_start);
        if start >= end {
            continue;
        }
        if start != covered {
            return Err(stale(
                "Saved voice cut does not cover the exact output window",
            ));
        }
        let source_start = span.source_start + start - span.output_start;
        let lo = 44 + ((start - range.start) * align) as usize;
        let hi = 44 + ((end - range.start) * align) as usize;
        reader
            .seek(SeekFrom::Start(offset + source_start * align))
            .and_then(|_| reader.read_exact(&mut wav[lo..hi]))
            .map_err(|_| stale("Verified voice-only original changed during the window read"))?;
        covered = end;
    }
    if covered != range.end {
        return Err(stale(
            "Saved voice cut does not cover the exact output window",
        ));
    }
    let latest = service
        .project(project_id)
        .map_err(|_| stale("Voice-only source project became unavailable"))?;
    if latest.stamp() != *expected {
        return Err(stale("Voice-only source revision changed during the read"));
    }
    Ok(wav)
}

fn verify_measured_voice_file(voice: &VerifiedMasterVoice) -> NativeResult<u64> {
    if !digest_valid(&voice.sha256) || !(44..=MAX_WAV_BYTES).contains(&voice.size_bytes) {
        return Err(invalid(
            "Measured voice has invalid SHA-256 or bounded size",
        ));
    }
    // VerifiedMasterVoice was resolved through StudioService's project-bound
    // CAS; do not take this filesystem path from WebView or model arguments.
    let metadata = fs::symlink_metadata(&voice.path)
        .map_err(|_| stale("Imported measured WAV is unavailable"))?;
    if metadata.file_type().is_symlink()
        || !metadata.is_file()
        || metadata.len() != voice.size_bytes
    {
        return Err(stale(
            "Imported measured WAV changed or is not a regular file",
        ));
    }
    let mut input =
        File::open(&voice.path).map_err(|_| stale("Imported measured WAV cannot be opened"))?;
    let sample_frames = wave_sample_frames(&mut input, voice.size_bytes)?;
    input
        .rewind()
        .map_err(|_| stale("Imported measured WAV cannot be rewound"))?;
    let mut hash = Sha256::new();
    let mut consumed = 0_u64;
    let mut block = [0_u8; 128 * 1024];
    loop {
        let n = input
            .read(&mut block)
            .map_err(|_| stale("Measured WAV changed while reading"))?;
        if n == 0 {
            break;
        }
        consumed = consumed
            .checked_add(n as u64)
            .ok_or_else(|| invalid("Measured WAV size overflow"))?;
        if consumed > voice.size_bytes || consumed > MAX_WAV_BYTES {
            return Err(stale("Measured WAV grew during verification"));
        }
        hash.update(&block[..n]);
    }
    if consumed != voice.size_bytes || hex::encode(hash.finalize()) != voice.sha256 {
        return Err(stale("Measured WAV no longer matches its imported SHA-256"));
    }
    Ok(sample_frames)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MultiSegmentAudioReadiness {
    pub project_resource: String,
    pub generation: Uuid,
    pub revision: u64,
    pub deliverable_id: Uuid,
    pub voice_track_id: Uuid,
    pub audio_sha256: String,
    pub audio_size_bytes: u64,
    /// Exact PCM sample frames counted from the SHA-256-verified RIFF data chunk.
    pub audio_pcm_frames: u64,
    pub audio_sample_rate: u32,
    pub audio_channels: u16,
    pub video_input_sha256: String,
    pub video_segment_count: usize,
    pub total_frames: u64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub final_profile: String,
    /// Optional source-bound native Film caption grammar for the saved Burn-in
    /// choice. This does NOT certify the final lossy MP4 pixels or readability.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caption_cue_count: Option<usize>,
    /// Deterministic source digest for a later, separately authorized mux.
    pub source_fingerprint: String,
    pub evidence_scope: String,
}

/// Reject any purported captioned master that lacks an authored, frame-exact,
/// voice-bound source. The real film/shot containment and every rendered
/// frame are independently verified by preflight_multi_segment_mlt above this
/// audio gate. This helper never authenticates speech, performs recognition,
/// measures the final H.264 pixels or approves release.
fn validated_native_caption_cues(
    project: &Project,
    profile: &DeliverableProfile,
    voice: &motionwright_domain::VoiceTrack,
    fps_num: u32,
    fps_den: u32,
) -> NativeResult<Option<(usize, String)>> {
    if !profile.burn_in_captions {
        return Ok(None);
    }
    if !profile.captions || profile.voice_track_id != Some(voice.id) || fps_num == 0 || fps_den == 0
    {
        return Err(unsupported(
            "Native captioned master requires enabled captions, Burn-in and exactly the bound measured voice",
        ));
    }
    let cues = transcript_for_profile(project, profile).map_err(|_| {
        unsupported("Native captioned master requires an exact, owner-authored transcript for the selected source cut")
    })?;
    if cues.is_empty() || cues.len() > 96 {
        return Err(unsupported(
            "Native captioned master admits 1–96 known source cues",
        ));
    }
    let aligned = |time: motionwright_domain::RationalTime| {
        let numerator = i128::from(time.num) * i128::from(fps_num);
        let denominator = i128::from(time.den) * i128::from(fps_den);
        denominator > 0 && numerator >= 0 && numerator % denominator == 0
    };
    let less_or_equal = |left: motionwright_domain::RationalTime,
                         right: motionwright_domain::RationalTime| {
        i128::from(left.num) * i128::from(right.den) <= i128::from(right.num) * i128::from(left.den)
    };
    for (index, cue) in cues.iter().enumerate() {
        if cue.voice_track_id != voice.id
            || !aligned(cue.start)
            || !aligned(cue.end)
            || !less_or_equal(cue.end, voice.measured_duration)
            || !less_or_equal(cue.start, cue.end)
            || cue.start == cue.end
            || matches!(cue.alignment, AlignmentEvidence::Unknown)
            || matches!(&cue.alignment,
                AlignmentEvidence::Measured { source_sha256, .. }
                    if source_sha256 != &voice.source_sha256)
            || (index > 0 && !less_or_equal(cues[index - 1].end, cue.start))
        {
            return Err(unsupported(
                "Native Burn-in is not source-bound, frame-exact, nonoverlapping or within measured voice duration",
            ));
        }
    }
    let serialized = serde_json::to_vec(&cues)
        .map_err(|_| invalid("Native caption source hash could not be serialized"))?;
    Ok(Some((cues.len(), hex::encode(Sha256::digest(serialized)))))
}

/// Exact audio + already-produced FFV1 input compatibility. A future owner
/// Coordinator must call this with its own private StudioService CAS source
/// and owner output root, then independently authorize and verify av.mux.
/// A successful readiness plan is not an assembled H.264/AAC master.
pub fn preflight_multi_segment_audio(
    project: &Project,
    deliverable_id: Uuid,
    recipe: &MltNativeVideoRecipe,
    prepared: &MltPreparedMezzanines,
    voice: &VerifiedMasterVoice,
    owner_output_root: &Path,
) -> NativeResult<MultiSegmentAudioReadiness> {
    preflight_audio_source(
        project,
        deliverable_id,
        recipe,
        prepared,
        voice,
        None,
        owner_output_root,
    )
}

pub(crate) fn preflight_multi_segment_saved_mix(
    project: &Project,
    deliverable_id: Uuid,
    recipe: &MltNativeVideoRecipe,
    prepared: &MltPreparedMezzanines,
    voice: &VerifiedMasterVoice,
    saved_mix: &PreparedOriginalMix,
    owner_output_root: &Path,
) -> NativeResult<MultiSegmentAudioReadiness> {
    preflight_audio_source(
        project,
        deliverable_id,
        recipe,
        prepared,
        voice,
        Some(AudioOverride::Mix(saved_mix)),
        owner_output_root,
    )
}

pub(crate) fn preflight_multi_segment_voice_cut(
    project: &Project,
    deliverable_id: Uuid,
    recipe: &MltNativeVideoRecipe,
    prepared: &MltPreparedMezzanines,
    voice: &VerifiedMasterVoice,
    cut: &PreparedVoiceCut,
    owner_output_root: &Path,
) -> NativeResult<MultiSegmentAudioReadiness> {
    preflight_audio_source(
        project,
        deliverable_id,
        recipe,
        prepared,
        voice,
        Some(AudioOverride::VoiceCut(cut)),
        owner_output_root,
    )
}

#[derive(Clone, Copy)]
enum AudioOverride<'a> {
    Mix(&'a PreparedOriginalMix),
    VoiceCut(&'a PreparedVoiceCut),
}

fn preflight_audio_source(
    project: &Project,
    deliverable_id: Uuid,
    recipe: &MltNativeVideoRecipe,
    prepared: &MltPreparedMezzanines,
    voice: &VerifiedMasterVoice,
    audio_override: Option<AudioOverride<'_>>,
    owner_output_root: &Path,
) -> NativeResult<MultiSegmentAudioReadiness> {
    let saved_mix = match audio_override {
        Some(AudioOverride::Mix(mix)) => Some(mix),
        _ => None,
    };
    let voice_cut = match audio_override {
        Some(AudioOverride::VoiceCut(cut)) => Some(cut),
        _ => None,
    };
    project.validate().map_err(|error| {
        invalid(format!(
            "Project contains invalid versioned semantics: {error}",
        ))
    })?;
    let profile = project
        .deliverables
        .iter()
        .find(|item| item.id == deliverable_id)
        .ok_or_else(|| invalid("Multi-segment AV profile is not saved"))?;
    let track_id = profile.voice_track_id.ok_or_else(|| {
        unsupported("Bind one measured voice WAV to the selected delivery profile")
    })?;
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|item| item.id == track_id)
        .ok_or_else(|| invalid("Selected measured voice track is missing"))?;
    let asset = project
        .assets
        .iter()
        .find(|item| item.id == track.asset_id)
        .ok_or_else(|| invalid("Measured voice asset is absent from this project"))?;
    if !matches!(
        asset.media_type.as_str(),
        "audio/wav" | "audio/wave" | "audio/x-wav"
    ) || asset.content_sha256.as_deref() != Some(track.source_sha256.as_str())
        || !digest_valid(&track.source_sha256)
        || track.source_sha256 != voice.sha256
        || track.sample_rate_hz != 48_000
        || track.channels != 2
        || profile.audio_sample_rate_hz != 48_000
        || profile.audio_codec != AudioCodec::Aac
        || profile.video_codec != VideoCodec::H264
        || profile.container != OutputContainer::Mp4
        || profile.color_space != OutputColorSpace::Rec709
    {
        return Err(unsupported(
            "Multi-segment AV requires exactly bound measured stereo 48 kHz WAV and H.264/AAC Rec.709 MP4",
        ));
    }
    if (saved_mix.is_none() && project.audio.mix.voice_gain_db != 0.0)
        || project.audio.mix.target_lufs.is_some()
        || project.audio.mix.target_true_peak_dbfs.is_some()
    {
        return Err(unsupported(
            "Multi-segment AV does not implement gain changes or claimed LUFS/true-peak mastering; clear them or author an independently verified mix",
        ));
    }
    let has_saved_mix = project
        .production_design
        .delivery_recipes
        .get(&deliverable_id)
        .and_then(|recipe| recipe.original_mix.as_ref())
        .is_some();
    let consumes_sfx = !project
        .validated_sfx_schedule_for_profile(deliverable_id)
        .map_err(|error| invalid(error.to_string()))?
        .is_empty();
    let has_voice_cut = project
        .production_design
        .delivery_recipes
        .get(&deliverable_id)
        .is_some_and(|recipe| recipe.voice_only_cut_sha256.is_some());
    if has_saved_mix != saved_mix.is_some()
        || has_voice_cut != voice_cut.is_some()
        || (consumes_sfx && saved_mix.is_none())
    {
        return Err(unsupported(
            "Native master cannot omit a saved mix or replace authored semantic SFX with a voice-only WAV",
        ));
    }
    if let Some(mix) = saved_mix {
        mix.verify_project(project, deliverable_id)
            .map_err(|error| stale(format!("Saved mix is not current source content: {error}")))?;
    }
    if let Some(cut) = voice_cut {
        cut.verify_project(project, deliverable_id)?;
    }
    for (resource, generation, revision, profile_id) in [
        (
            &recipe.project_resource,
            recipe.generation,
            recipe.revision,
            recipe.deliverable_id,
        ),
        (
            &prepared.project_resource,
            prepared.generation,
            prepared.revision,
            prepared.deliverable_id,
        ),
    ] {
        if *resource != project.resource_key()
            || generation != project.generation
            || revision != project.revision
            || profile_id != deliverable_id
        {
            return Err(stale(
                "MLT source data belongs to a different project generation, revision or output profile",
            ));
        }
    }
    if recipe.scope != "owner-source-bound-mlt-semantic-edit-recipe-not-rendered"
        || prepared.evidence_scope != "real-source-ffv1-segments-not-composited"
        || !digest_valid(&recipe.input_sha256)
        || recipe.input_sha256 != prepared.input_sha256
        || recipe.final_mux_profile != "h264-aac-mp4"
        || recipe.lossless_sequence_profile != "lossless"
        || recipe.total_frames != prepared.total_frames
        || recipe.provider_profile.fps_num != prepared.fps_num
        || recipe.provider_profile.fps_den != prepared.fps_den
        || recipe.provider_profile.fps_num == 0
        || recipe.provider_profile.fps_den == 0
        || i64::from(recipe.provider_profile.fps_num) != profile.frame_rate.num
        || i64::from(recipe.provider_profile.fps_den) != profile.frame_rate.den
        || recipe.provider_profile.width != profile.width
        || recipe.provider_profile.height != profile.height
        || recipe.provider_profile.colorspace != 709
        || recipe.provider_profile.audio_channels != 2
        || recipe.clips.len() != prepared.verified_video_segments.len()
        || !(2..=MAX_FFV1_SEGMENTS).contains(&recipe.clips.len())
        || recipe.total_frames == 0
        || recipe.total_frames > 36_000
    {
        return Err(stale(
            "MLT FFV1 preparation does not match the canonical future AV profile and source fingerprint",
        ));
    }
    let output_duration = if let Some(mix) = saved_mix {
        motionwright_domain::RationalTime::new(mix.plan().sample_frames as i64, 48_000)
            .map_err(|_| invalid("Saved mix output duration is invalid"))?
    } else if let Some(cut) = voice_cut {
        motionwright_domain::RationalTime::new(cut.output_frames() as i64, 48_000)
            .map_err(|_| invalid("Voice-only cut output duration is invalid"))?
    } else {
        track.measured_duration
    };
    measured_voice_matches_cut(
        output_duration.num,
        output_duration.den,
        recipe.total_frames,
        recipe.provider_profile.fps_num,
        recipe.provider_profile.fps_den,
    )?;
    // Source verification performs file SHA-256 recheck. An outcome-unknown
    // native operation cannot be promoted by a forged or stale metadata row.
    let mut total_bytes = 0_u64;
    let mut next_frame = 0_u64;
    let mut seen_segments = HashSet::new();
    let mut seen_paths = HashSet::new();
    for (clip, media) in recipe.clips.iter().zip(&prepared.verified_video_segments) {
        if clip.segment_id != media.segment_id
            || clip.scene_ids != media.scene_ids
            || clip.source_native_job_ref != media.native_render_job_ref
            || clip.start_frame != next_frame
            || media.output_start_frame != next_frame
            || clip.source_in != 0
            || clip.source_out_exclusive != media.frame_count
            || clip.source_manifest_sha256 != media.source_manifest_sha256
            || clip.ffv1_output_path != media.artifact_path
            || !digest_valid(&media.artifact_sha256)
            || !(1..=MAX_FFV1_BYTES).contains(&media.artifact_bytes)
            || !seen_segments.insert(&clip.segment_id)
            || !seen_paths.insert(&clip.ffv1_output_path)
        {
            return Err(stale(
                "Native FFV1 segment identity, frame range, job, manifest or digest differs from the canonical source recipe",
            ));
        }
        next_frame = next_frame
            .checked_add(media.frame_count)
            .ok_or_else(|| invalid("Native FFV1 frame range overflow"))?;
        total_bytes = total_bytes
            .checked_add(media.artifact_bytes)
            .ok_or_else(|| invalid("Native FFV1 aggregate byte count overflow"))?;
        if total_bytes > MAX_FFV1_TOTAL_BYTES || next_frame > recipe.total_frames {
            return Err(unsupported(
                "Prepared multisegment FFV1 sources exceed bounded media budgets",
            ));
        }
        let path = verified_native_media_path(
            owner_output_root,
            &clip.ffv1_output_path,
            &media.artifact_sha256,
            MAX_FFV1_BYTES,
        )?;
        if fs::metadata(path)
            .map_err(|_| stale("Native FFV1 file became unavailable"))?
            .len()
            != media.artifact_bytes
        {
            return Err(stale(
                "Native FFV1 file size differs from the trusted production receipt",
            ));
        }
    }
    if next_frame != recipe.total_frames {
        return Err(stale(
            "MLT FFV1 segments have an incomplete or overlapping exact cut",
        ));
    }
    let samples = verify_measured_voice_file(voice)?;
    if let Some(mix) = saved_mix
        && (mix.plan().measured_voice.sample_frames != samples
            || mix.plan().measured_voice.source_asset_sha256 != voice.sha256)
    {
        return Err(stale(
            "Saved mix differs from the exact measured voice sample clock",
        ));
    }
    if let Some(cut) = voice_cut
        && (cut.source_frames() != samples || cut.source_sha256() != voice.sha256)
    {
        return Err(stale(
            "Voice-only cut differs from the exact measured source WAV",
        ));
    }
    let (audio_sha256, audio_size_bytes) = if let Some(mix) = saved_mix {
        (mix.wav_sha256().to_string(), mix.wav_bytes().len() as u64)
    } else if let Some(cut) = voice_cut {
        (cut.wav_sha256().to_string(), cut.wav_bytes().len() as u64)
    } else {
        (track.source_sha256.clone(), voice.size_bytes)
    };
    // The sample-count declared by the actual WAV must itself match the
    // source track's measured duration, not just its project-level metadata.
    let measured = i128::from(track.measured_duration.num)
        .checked_mul(i128::from(AUDIO_RATE))
        .ok_or_else(|| invalid("Measured audio sample count overflow"))?;
    let actual = i128::from(samples)
        .checked_mul(i128::from(track.measured_duration.den))
        .ok_or_else(|| invalid("Actual WAV sample count overflow"))?;
    if measured.abs_diff(actual) > track.measured_duration.den as u128 {
        return Err(unsupported(
            "Actual WAV PCM sample count disagrees with the recorded measured voice duration",
        ));
    }

    // Native caption admission uses the same selected measured voice and
    // exact output-frame clock as the already-verified Motion Canvas Film.
    // Its authoritative per-shot and per-frame validation happens before
    // native FFV1 encoding, not in a second renderer.
    let captions = validated_native_caption_cues(
        project,
        profile,
        track,
        recipe.provider_profile.fps_num,
        recipe.provider_profile.fps_den,
    )?;

    // Stable, nonpath identity. No real media, absolute CAS paths or raw
    // source payloads are serialized to the result or available to WebView.
    let input = serde_json::to_vec(&(
        project.resource_key(),
        project.generation,
        project.revision,
        deliverable_id,
        track.id,
        &track.source_sha256,
        &recipe.input_sha256,
        recipe.total_frames,
        recipe.provider_profile.fps_num,
        recipe.provider_profile.fps_den,
        &prepared.verified_video_segments,
    ))
    .map_err(|_| invalid("Multi-segment AV readiness source could not be serialized"))?;
    let source_fingerprint = hex::encode(Sha256::digest(input));
    // Preserve the exact legacy fingerprint for projects without Burn-in.
    // A captioned project additionally commits to the complete selected
    // transcript bytes through a digest, without exposing speech/text.
    let source_fingerprint = if let Some((count, digest)) = &captions {
        hex::encode(Sha256::digest(
            serde_json::to_vec(&(
                &source_fingerprint,
                count,
                digest,
                "native-captions-original-film-v1",
            ))
            .map_err(|_| invalid("Native captioned source fingerprint could not be serialized"))?,
        ))
    } else {
        source_fingerprint
    };
    let source_fingerprint = if let Some(mix) = saved_mix {
        hex::encode(Sha256::digest(
            serde_json::to_vec(&(
                "native-saved-original-mix-v1",
                &source_fingerprint,
                mix.audio_inputs_sha256(),
                &mix.evidence().source_plan_sha256,
                mix.wav_sha256(),
            ))
            .map_err(|_| invalid("Saved mix source fingerprint could not be serialized"))?,
        ))
    } else if let Some(cut) = voice_cut {
        hex::encode(Sha256::digest(
            serde_json::to_vec(&(
                "native-saved-voice-only-cut-v1",
                &source_fingerprint,
                cut.audio_inputs_sha256(),
                cut.cut_sha256(),
                cut.wav_sha256(),
            ))
            .map_err(|_| invalid("Voice-only cut source fingerprint could not be serialized"))?,
        ))
    } else {
        source_fingerprint
    };
    Ok(MultiSegmentAudioReadiness {
        project_resource: project.resource_key(),
        generation: project.generation,
        revision: project.revision,
        deliverable_id,
        voice_track_id: track.id,
        audio_sha256,
        audio_size_bytes,
        audio_pcm_frames: saved_mix
            .map(|mix| mix.plan().sample_frames)
            .or_else(|| voice_cut.map(PreparedVoiceCut::output_frames))
            .unwrap_or(samples),
        audio_sample_rate: 48_000,
        audio_channels: 2,
        video_input_sha256: recipe.input_sha256.clone(),
        video_segment_count: recipe.clips.len(),
        total_frames: recipe.total_frames,
        fps_num: recipe.provider_profile.fps_num,
        fps_den: recipe.provider_profile.fps_den,
        final_profile: recipe.final_mux_profile.clone(),
        caption_cue_count: captions.as_ref().map(|(count, _)| *count),
        source_fingerprint,
        evidence_scope: match (saved_mix.is_some(), captions.is_some()) {
            (true, true) => "verified-owner-saved-mix-ffv1-native-captioned-source-not-muxed-mp4",
            (true, false) => "verified-owner-saved-mix-ffv1-inputs-not-muxed-mp4",
            (false, true) => "verified-owner-audio-ffv1-native-captioned-source-not-muxed-mp4",
            (false, false) => "verified-owner-audio-ffv1-inputs-not-muxed-mp4",
        }
        .into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        assembly::{MultiSegmentAssemblyPreflight, SegmentForMlt},
        mlt_edit_plan::mlt_native_video_recipe,
        production::MltVerifiedMezzanine,
    };
    use motionwright_domain::{
        AlignmentEvidence, Asset, Change, RationalTime, TranscriptSegment, VoiceTrack,
    };
    use tempfile::TempDir;

    struct Fixture {
        project: Project,
        recipe: MltNativeVideoRecipe,
        prepared: MltPreparedMezzanines,
        voice: VerifiedMasterVoice,
        video_root: TempDir,
        _audio_root: TempDir,
    }

    fn synthetic_wav(frames: usize) -> Vec<u8> {
        let size = frames * 4; // 16-bit stereo PCM
        let mut bytes = Vec::with_capacity(44 + size);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + size as u32).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16_u32.to_le_bytes());
        bytes.extend_from_slice(&1_u16.to_le_bytes());
        bytes.extend_from_slice(&2_u16.to_le_bytes());
        bytes.extend_from_slice(&48_000_u32.to_le_bytes());
        bytes.extend_from_slice(&(48_000 * 4_u32).to_le_bytes());
        bytes.extend_from_slice(&4_u16.to_le_bytes());
        bytes.extend_from_slice(&16_u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&(size as u32).to_le_bytes());
        bytes.resize(44 + size, 0);
        bytes
    }

    #[test]
    fn reviewed_full_voice_cut_copies_only_scene_pcm_after_sqlite_reopen() {
        use motionwright_domain::{
            DeliveryRecipe, derive_original_voice_cut, resolve_original_voice_cut,
        };
        use motionwright_service::{OriginalMixDecodeBudget, VoiceImportMetadata};

        let home = TempDir::new().unwrap();
        let db = home.path().join("studio.sqlite3");
        let service = StudioService::open(&db).unwrap();
        let mut project = Project::new("Voice cut with a source gap").unwrap();
        for name in ["Opening", "Closing"] {
            project
                .apply_change(&Change::AddScene {
                    name: name.into(),
                    objective: "Retain exact voice samples".into(),
                    duration_seconds: 9,
                })
                .unwrap();
        }
        project.scenes[1].start = RationalTime::new(10, 1).unwrap();
        service.store().lock().create_project(&project).unwrap();

        let mut source = synthetic_wav(912_000);
        let (frames, remainder) = source[44..].as_chunks_mut::<4>();
        assert!(remainder.is_empty());
        for (index, frame) in frames.iter_mut().enumerate() {
            let level: i16 = match index {
                0..432_000 => 1_000,
                432_000..480_000 => 9_000,
                _ => 2_000,
            };
            frame[..2].copy_from_slice(&level.to_le_bytes());
            frame[2..].copy_from_slice(&(-level).to_le_bytes());
        }
        let wav_path = home.path().join("original.wav");
        fs::write(&wav_path, &source).unwrap();
        project = service
            .import_voice_file(
                project.id,
                &project.stamp(),
                "import-original-gapped-voice",
                &wav_path,
                VoiceImportMetadata {
                    name: "original.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Synthetic PCM".into(),
                },
            )
            .unwrap()
            .project;
        let track = project.audio.voice_tracks[0].clone();
        let mut profile = project.deliverables[0].clone();
        let profile_id = profile.id;
        profile.voice_track_id = Some(track.id);
        project = service
            .apply(
                project.id,
                &project.stamp(),
                "select-original-gapped-voice",
                &Change::UpsertDeliverable { profile },
            )
            .unwrap()
            .project;
        let profile = &project.deliverables[0];
        assert!(resolve_original_voice_cut(&project, profile, None).is_err());
        let cut = derive_original_voice_cut(&project, profile).unwrap();
        assert_eq!((cut.source_frames, cut.output_frames), (912_000, 864_000));
        assert_eq!(
            cut.spans
                .iter()
                .map(|span| (span.source_start, span.source_end, span.output_start))
                .collect::<Vec<_>>(),
            [(0, 432_000, 0), (480_000, 912_000, 432_000)]
        );
        let budget = OriginalMixDecodeBudget::FullCut180Seconds;
        assert!(
            prepare_saved_voice_cut(&service, project.id, &project.stamp(), profile_id, budget)
                .is_err()
        );
        project = service
            .apply(
                project.id,
                &project.stamp(),
                "save-original-gapped-voice-cut",
                &Change::SetDeliveryRecipe {
                    deliverable_profile_id: profile_id,
                    recipe: Some(DeliveryRecipe {
                        voice_only_cut_sha256: Some(cut.sha256.clone()),
                        ..Default::default()
                    }),
                },
            )
            .unwrap()
            .project;
        assert!(
            prepare_saved_voice_cut(
                &service,
                project.id,
                &project.stamp(),
                profile_id,
                OriginalMixDecodeBudget::Audition15Seconds,
            )
            .is_err()
        );
        let playback =
            prepare_saved_voice_cut(&service, project.id, &project.stamp(), profile_id, budget)
                .unwrap();
        assert_eq!(playback.cut_sha256(), cut.sha256);
        let first_end = 44 + 432_000 * 4;
        assert_eq!(&playback.wav_bytes()[44..first_end], &source[44..first_end]);
        assert_eq!(
            &playback.wav_bytes()[first_end..],
            &source[44 + 480_000 * 4..]
        );

        drop(service);
        let reopened = StudioService::open(&db).unwrap();
        let restored = reopened.project(project.id).unwrap();
        assert_eq!(restored, project);
        let replay = prepare_saved_voice_cut(
            &reopened,
            restored.id,
            &restored.stamp(),
            profile_id,
            budget,
        )
        .unwrap();
        assert_eq!(replay.wav_bytes(), playback.wav_bytes());

        let read_window =
            |stamp: &RevisionStamp, track_id, digest: &str, start_frame, frame_count| {
                read_saved_voice_cut_window(
                    &reopened,
                    restored.id,
                    stamp,
                    profile_id,
                    track_id,
                    digest,
                    OriginalMixAuditionWindow {
                        start_frame,
                        frame_count,
                    },
                )
            };
        let stamp = restored.stamp();
        let digest = track.source_sha256.as_str();
        let crossing = read_window(&stamp, track.id, digest, 431_999, 2).unwrap();
        assert_eq!(
            &crossing[44..48],
            &source[44 + 431_999 * 4..44 + 432_000 * 4]
        );
        assert_eq!(
            &crossing[48..52],
            &source[44 + 480_000 * 4..44 + 480_001 * 4]
        );
        assert_eq!(
            &crossing[44..],
            &replay.wav_bytes()[44 + 431_999 * 4..44 + 432_001 * 4]
        );
        let tail = read_window(&stamp, track.id, digest, 720_000, 144_000).unwrap();
        assert_eq!(&tail[44..], &replay.wav_bytes()[44 + 720_000 * 4..]);
        for (start, count) in [(0, 0), (0, 720_001), (863_999, 2), (u64::MAX, 1)] {
            assert!(read_window(&stamp, track.id, digest, start, count).is_err());
        }
        let mut previous = stamp.clone();
        previous.revision -= 1;
        assert!(read_window(&previous, track.id, digest, 0, 1).is_err());
        assert!(read_window(&stamp, Uuid::new_v4(), digest, 0, 1).is_err());
        assert!(read_window(&stamp, track.id, &"0".repeat(64), 0, 1).is_err());
        assert_eq!(reopened.project(project.id).unwrap(), restored);
        assert_eq!(
            reopened
                .store()
                .lock()
                .read_blob(&track.source_sha256, 4 * 1024 * 1024)
                .unwrap(),
            source
        );
    }

    fn fixture() -> Fixture {
        let mut project = Project::new("Owner AV mix preflight").unwrap();
        for index in 0..2 {
            project
                .apply_change(&Change::AddScene {
                    name: format!("Actual native scene {index}"),
                    objective: "Preserve source cut and voice timing".into(),
                    duration_seconds: 2,
                })
                .unwrap();
        }
        let profile_id = project.deliverables[0].id;
        let audio_root = tempfile::tempdir().unwrap();
        let voice_path = audio_root.path().join("owner-import.wav");
        let data = synthetic_wav(48_000 * 4);
        let audio_digest = hex::encode(Sha256::digest(&data));
        fs::write(&voice_path, &data).unwrap();
        let voice = VerifiedMasterVoice {
            path: voice_path,
            sha256: audio_digest.clone(),
            size_bytes: data.len() as u64,
        };
        let track_id = Uuid::new_v4();
        let asset_id = Uuid::new_v4();
        project.assets.push(Asset {
            id: asset_id,
            name: "Measured, SHA-256-bound voice.wav".into(),
            media_type: "audio/wav".into(),
            content_sha256: Some(audio_digest.clone()),
            source_revision: None,
        });
        project.audio.voice_tracks.push(VoiceTrack {
            id: track_id,
            asset_id,
            label: "Verified voice, four seconds".into(),
            sample_rate_hz: 48_000,
            channels: 2,
            measured_duration: RationalTime::new(4, 1).unwrap(),
            source_sha256: audio_digest,
            loudness_lufs: None,
            true_peak_dbfs: None,
        });
        project.deliverables[0].voice_track_id = Some(track_id);
        project.validate().unwrap();
        let checked = MultiSegmentAssemblyPreflight {
            project_resource: project.resource_key(),
            generation: project.generation,
            revision: project.revision,
            deliverable_id: profile_id,
            mlt_profile: "h264-1080p".into(),
            fps_num: 30,
            fps_den: 1,
            total_frames: 120,
            segments: [(0, 60, "1".repeat(32)), (60, 60, "2".repeat(32))]
                .into_iter()
                .enumerate()
                .map(|(i, (start, count, suffix))| SegmentForMlt {
                    segment_id: format!("canonical-segment-{i}"),
                    scene_ids: vec![project.scenes[i].id],
                    output_start_frame: start,
                    frame_count: count,
                    manifest_path: format!("render-{suffix}/artifact-manifest.json"),
                    manifest_sha256: "a".repeat(64),
                    native_job_ref: format!("motion-job-{i}"),
                })
                .collect(),
            evidence_scope: "manifest-digest-verified-not-composited-mp4".into(),
        };
        let recipe = mlt_native_video_recipe(&checked).unwrap();
        let root = tempfile::tempdir().unwrap();
        let media = recipe
            .clips
            .iter()
            .enumerate()
            .map(|(index, clip)| {
                // Synthetic file data: only owner-root/size/digest checks are
                // under test. This is not FFV1 decoder evidence or a real mux.
                let bytes = format!("synthetic-ffv1-segment-{index}").into_bytes();
                fs::write(root.path().join(&clip.ffv1_output_path), &bytes).unwrap();
                MltVerifiedMezzanine {
                    segment_id: clip.segment_id.clone(),
                    scene_ids: clip.scene_ids.clone(),
                    output_start_frame: clip.start_frame,
                    frame_count: clip.source_out_exclusive,
                    native_render_job_ref: clip.source_native_job_ref.clone(),
                    source_manifest_sha256: clip.source_manifest_sha256.clone(),
                    artifact_path: clip.ffv1_output_path.clone(),
                    artifact_sha256: hex::encode(Sha256::digest(&bytes)),
                    artifact_bytes: bytes.len() as u64,
                }
            })
            .collect::<Vec<_>>();
        let prepared = MltPreparedMezzanines {
            project_resource: project.resource_key(),
            generation: project.generation,
            revision: project.revision,
            deliverable_id: profile_id,
            input_sha256: recipe.input_sha256.clone(),
            fps_num: 30,
            fps_den: 1,
            total_frames: 120,
            verified_video_segments: media,
            evidence_scope: "real-source-ffv1-segments-not-composited".into(),
        };
        Fixture {
            project,
            recipe,
            prepared,
            voice,
            video_root: root,
            _audio_root: audio_root,
        }
    }

    fn check(f: &Fixture) -> NativeResult<MultiSegmentAudioReadiness> {
        preflight_multi_segment_audio(
            &f.project,
            f.project.deliverables[0].id,
            &f.recipe,
            &f.prepared,
            &f.voice,
            f.video_root.path(),
        )
    }

    #[test]
    fn source_bound_multisegment_voice_and_video_have_one_deterministic_readiness_fingerprint() {
        let f = fixture();
        let a = check(&f).unwrap();
        let b = check(&f).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.audio_sample_rate, 48_000);
        assert_eq!(a.audio_pcm_frames, 192_000);
        assert_eq!(a.audio_channels, 2);
        assert_eq!(a.video_segment_count, 2);
        assert_eq!(a.total_frames, 120);
        assert_eq!(a.final_profile, "h264-aac-mp4");
        assert_eq!(
            a.evidence_scope,
            "verified-owner-audio-ffv1-inputs-not-muxed-mp4"
        );
        assert!(digest_valid(&a.source_fingerprint));
        let result = serde_json::to_value(a).unwrap();
        for forbidden in [
            "path",
            "wav_path",
            "source_root",
            "master",
            "mux",
            "video_bytes",
        ] {
            assert!(
                result.get(forbidden).is_none(),
                "No raw media or path should be returned"
            );
        }
    }

    #[test]
    fn timing_uses_rational_fps_without_inventing_resampling_or_padding() {
        assert!(measured_voice_matches_cut(4, 1, 120, 30, 1).is_ok());
        assert!(measured_voice_matches_cut(1001, 1000, 30, 30_000, 1001).is_ok());
        assert!(measured_voice_matches_cut(3999, 1000, 120, 30, 1).is_err());
        assert!(measured_voice_matches_cut(0, 1, 120, 30, 1).is_err());
        assert!(measured_voice_matches_cut(4, 1, 120, 0, 1).is_err());
        // Less than 1/48000 second is accepted; multiple samples are not.
        assert!(measured_voice_matches_cut(192001, 48000, 120, 30, 1).is_ok());
        assert!(measured_voice_matches_cut(192003, 48000, 120, 30, 1).is_err());
    }

    #[test]
    fn source_version_cut_identity_and_semantic_profile_are_fail_closed() {
        let mut f = fixture();
        f.project.revision += 1;
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::StaleReference);
        f = fixture();
        f.prepared.verified_video_segments.swap(0, 1);
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::StaleReference);
        f = fixture();
        f.prepared.verified_video_segments[1].segment_id =
            f.prepared.verified_video_segments[0].segment_id.clone();
        assert!(check(&f).is_err());
        f = fixture();
        f.recipe.provider_profile.width = 1280;
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::StaleReference);
        f = fixture();
        f.prepared.evidence_scope = "assembled-h264-aac-master".into();
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::StaleReference);
        f = fixture();
        f.project.deliverables[0].burn_in_captions = true;
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);
        f = fixture();
        f.project.audio.mix.target_lufs = Some(-14.0);
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);
    }

    #[test]
    fn native_captioned_av_readiness_binds_exact_measured_voice_timing_and_text_hash() {
        let mut f = fixture();
        let original = check(&f).unwrap();
        assert_eq!(original.caption_cue_count, None);
        let voice_track_id = f.project.audio.voice_tracks[0].id;
        f.project.deliverables[0].captions = true;
        f.project.deliverables[0].burn_in_captions = true;
        // Two canonical one-shot transcript intervals in separate scenes.
        f.project.audio.transcript = [
            (1, 2, 1, 1, "Source-bound native caption one"),
            (5, 2, 3, 1, "Source-bound native caption two"),
        ]
        .into_iter()
        .map(
            |(start_num, start_den, end_num, end_den, text)| TranscriptSegment {
                emphasis: Vec::new(),
                id: Uuid::now_v7(),
                voice_track_id,
                start: RationalTime::new(start_num, start_den).unwrap(),
                end: RationalTime::new(end_num, end_den).unwrap(),
                text: text.into(),
                speaker: None,
                alignment: AlignmentEvidence::Manual,
            },
        )
        .collect();
        let admitted = check(&f).unwrap();
        assert_eq!(admitted.caption_cue_count, Some(2));
        assert_eq!(
            admitted.evidence_scope,
            "verified-owner-audio-ffv1-native-captioned-source-not-muxed-mp4"
        );
        assert_ne!(admitted.source_fingerprint, original.source_fingerprint);
        assert!(digest_valid(&admitted.source_fingerprint));
        let same = check(&f).unwrap();
        assert_eq!(same, admitted);
        f.project.audio.transcript[0].text = "Corrected, independently authored words".into();
        assert_ne!(
            check(&f).unwrap().source_fingerprint,
            admitted.source_fingerprint
        );
        f.project.audio.transcript[0].alignment = AlignmentEvidence::Unknown;
        assert!(check(&f).is_err());
        f.project.audio.transcript[0].alignment = AlignmentEvidence::Measured {
            engine: "fixture".into(),
            source_sha256: "c".repeat(64),
            confidence_millis: Some(900),
        };
        assert!(check(&f).is_err());
        f.project.audio.transcript[0].alignment = AlignmentEvidence::Manual;
        f.project.audio.transcript[0].start = RationalTime::new(51, 100).unwrap();
        assert!(check(&f).is_err()); // no silent 30 fps rounding
        f.project.audio.transcript[0].start = RationalTime::new(1, 2).unwrap();
        f.project.deliverables[0].captions = false;
        assert!(check(&f).is_err()); // declared Burn-in cannot be silent
        f.project.deliverables[0].captions = true;
        f.project.audio.transcript.clear();
        assert!(check(&f).is_err()); // never admit an empty burned-in master
    }

    #[test]
    fn measured_track_binding_stale_audio_and_output_byte_tamper_are_rejected() {
        let mut f = fixture();
        f.project.deliverables[0].voice_track_id = None;
        assert!(check(&f).is_err());
        f = fixture();
        f.project.audio.voice_tracks[0].measured_duration = RationalTime::new(39, 10).unwrap();
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);
        f = fixture();
        f.voice.sha256 = "f".repeat(64);
        assert!(check(&f).is_err());
        f = fixture();
        let file = f
            .video_root
            .path()
            .join(&f.prepared.verified_video_segments[0].artifact_path);
        fs::write(&file, b"tampered-after-native-FFV1-receipt").unwrap();
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::StaleReference);
        f = fixture();
        fs::write(&f.voice.path, b"RIFFbadwav-but-different-digest").unwrap();
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::StaleReference);
    }

    fn rebind_source_bytes(f: &mut Fixture, bytes: &[u8]) {
        fs::write(&f.voice.path, bytes).unwrap();
        let sha = hex::encode(Sha256::digest(bytes));
        f.voice.sha256 = sha.clone();
        f.voice.size_bytes = bytes.len() as u64;
        f.project.assets[0].content_sha256 = Some(sha.clone());
        f.project.audio.voice_tracks[0].source_sha256 = sha;
    }

    #[test]
    fn actual_wave_header_and_pcm_sample_count_must_match_recorded_audio_metadata() {
        let mut f = fixture();
        // A cryptographically correct WAV may still declare 44.1kHz even if
        // a caller forged 48kHz VoiceTrack metadata. Never infer 48k from it.
        let mut rate = synthetic_wav(48_000 * 4);
        rate[24..28].copy_from_slice(&44_100_u32.to_le_bytes());
        rate[28..32].copy_from_slice(&(44_100 * 4_u32).to_le_bytes());
        rebind_source_bytes(&mut f, &rate);
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);

        f = fixture();
        let mut channels = synthetic_wav(48_000 * 4);
        channels[22..24].copy_from_slice(&1_u16.to_le_bytes());
        channels[28..32].copy_from_slice(&(48_000 * 2_u32).to_le_bytes());
        channels[32..34].copy_from_slice(&2_u16.to_le_bytes());
        rebind_source_bytes(&mut f, &channels);
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);

        // The hash and headers are both valid, but only 3 seconds of actual
        // stereo samples were provided instead of the recorded 4 seconds.
        f = fixture();
        let short = synthetic_wav(48_000 * 3);
        rebind_source_bytes(&mut f, &short);
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);

        f = fixture();
        let mut bad_riff = synthetic_wav(48_000 * 4);
        bad_riff[4..8].copy_from_slice(&123_u32.to_le_bytes());
        rebind_source_bytes(&mut f, &bad_riff);
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);

        f = fixture();
        let mut doubled = synthetic_wav(48_000 * 4);
        doubled.extend_from_slice(b"data");
        doubled.extend_from_slice(&4_u32.to_le_bytes());
        doubled.extend_from_slice(&[0u8; 4]);
        let new_riff_size = (doubled.len() as u32 - 8).to_le_bytes();
        doubled[4..8].copy_from_slice(&new_riff_size);
        rebind_source_bytes(&mut f, &doubled);
        assert_eq!(check(&f).unwrap_err().code, ErrorCode::Unsupported);
    }

    #[cfg(unix)]
    #[test]
    fn untrusted_symlinked_native_output_is_not_read_as_authoritative_audio_source() {
        use std::os::unix::fs::symlink;
        let f = fixture();
        let first = &f.prepared.verified_video_segments[0];
        let original = f.video_root.path().join(&first.artifact_path);
        let retained = f.video_root.path().join("retained.mkv");
        fs::rename(&original, &retained).unwrap();
        symlink(&retained, &original).unwrap();
        assert!(check(&f).is_err());
    }
}
