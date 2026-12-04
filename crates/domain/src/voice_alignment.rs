//! Atomic retention and projection of qualified voice alignment results.
//!
//! These serializable values are journal data, not a capability. Only the
//! private native caller may construct this Change from an authenticated,
//! qualified observation; generic adapters must reject the entire variant.
use crate::{
    AlignmentEvidence, AudioCue, AudioState, Change, CueEvidence, DomainError, LockKind, Project,
    RationalTime, Result, TranscriptSegment, VoiceTrack,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use uuid::Uuid;

pub const VOICE_ALIGNMENT_PROFILE_V1: &str = "acc007-en-ctc-1";
pub const MAX_VOICE_ALIGNMENT_TRANSCRIPT_VERSION: u64 = 9_007_199_254_740_991;
/// Maximum number of original alignment results retained in one audio state.
pub const MAX_RETAINED_VOICE_ALIGNMENT_RESULTS: usize = 64;

impl TranscriptSegment {
    pub(crate) fn same_alignment_basis(&self, other: &Self) -> bool {
        self.id == other.id
            && self.voice_track_id == other.voice_track_id
            && self.text == other.text
            && self.start == other.start
            && self.end == other.end
            && self.alignment == other.alignment
    }
}

impl Project {
    /// Resolves the currently approved editorial wording before voice alignment.
    pub fn approved_voice_alignment_script(
        &self,
        version: u64,
        text: &str,
    ) -> Result<VoiceAlignmentScriptRef> {
        let script = self
            .narrative
            .editing
            .as_ref()
            .and_then(|editing| editing.script.as_ref())
            .filter(|script| script.version == version && script.text == text)
            .ok_or_else(|| {
                invalid("alignment text is not the presently approved editorial script")
            })?;
        let approval = script
            .approval
            .as_ref()
            .filter(|approval| {
                !script.id.is_nil()
                    && !approval.id.is_nil()
                    && approval.script_id == script.id
                    && approval.script_version == version
                    && approval.script_sha256 == script.sha256
                    && script.sha256 == crate::script_sha256(text)
            })
            .ok_or_else(|| {
                invalid("alignment text is not the presently approved editorial script")
            })?;
        Ok(VoiceAlignmentScriptRef {
            script_id: script.id,
            approval_id: approval.id,
        })
    }

    /// A saved presentation edit can carry the same qualified timing only
    /// when its entire measured basis is unchanged in the current revision.
    /// Callers still enforce the ordinary editing grant and revision CAS.
    pub fn retains_qualified_audio_evidence(&self, change: &Change) -> bool {
        match change {
            Change::UpsertTranscriptSegment { segment }
                if matches!(segment.alignment, AlignmentEvidence::Measured { .. }) =>
            {
                self.audio
                    .transcript
                    .iter()
                    .any(|saved| saved.same_alignment_basis(segment))
            }
            Change::UpsertAudioCue { cue }
                if matches!(
                    cue.evidence,
                    CueEvidence::Measured | CueEvidence::TranscriptAligned
                ) =>
            {
                self.audio.cues.iter().any(|saved| {
                    saved.id == cue.id
                        && saved.at == cue.at
                        && saved.source_segment_id == cue.source_segment_id
                        && saved.evidence == cue.evidence
                })
            }
            _ => false,
        }
    }
}

/// An integrity reference to the actual durable observation. Its presence
/// never authenticates a native invocation or grants permission to edit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VoiceAlignmentReceiptRef {
    pub id: Uuid,
    pub request_id: String,
    pub request_sha256: String,
    pub command: String,
    /// motionwright_storage::voice_alignment_receipt_sha256_v1 of the actual
    /// receipt returned after its successful durable append.
    pub receipt_sha256: String,
}

/// Identifies the specific approval of the text and version held by the result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VoiceAlignmentScriptRef {
    pub script_id: Uuid,
    pub approval_id: Uuid,
}

/// An original measurement and its editorial approval, when the result was
/// qualified against the saved script. The domain generates no IDs or times.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VoiceAlignmentApplication {
    /// An earlier measured revision when retaining its evidence in a new edit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_revision: Option<u64>,
    pub profile: String,
    pub voice_track_id: Uuid,
    pub asset_id: Uuid,
    pub source_sha256: String,
    pub transcript_version: u64,
    pub transcript_text: String,
    pub transcript_sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approved_script: Option<VoiceAlignmentScriptRef>,
    pub receipt: VoiceAlignmentReceiptRef,
    pub segments: Vec<TranscriptSegment>,
    pub cues: Vec<AudioCue>,
    /// Zero-based script word positions with no observed interval.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unresolved_word_indices: Vec<u16>,
}

fn invalid(message: &str) -> DomainError {
    DomainError::Invalid(format!("voice alignment: {message}"))
}

fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn token(value: &str) -> bool {
    !value.is_empty() && value.len() <= 256 && !value.chars().any(char::is_control)
}

fn word(value: &str) -> bool {
    !value.is_empty()
        && value
            .split('\'')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_alphabetic()))
}

impl VoiceAlignmentApplication {
    // Structural consistency only. Authentication and qualification belong to
    // the private native boundary; this validator cannot create that authority.
    fn validate_observation(&self, track: &VoiceTrack) -> Result<()> {
        if self.profile != VOICE_ALIGNMENT_PROFILE_V1
            || !(1..=MAX_VOICE_ALIGNMENT_TRANSCRIPT_VERSION).contains(&self.transcript_version)
            || self.transcript_text.is_empty()
            || self.transcript_text.len() > 1024
            || !digest(&self.transcript_sha256)
            || hex::encode(Sha256::digest(self.transcript_text.as_bytes()))
                != self.transcript_sha256
        {
            return Err(invalid(
                "unsupported profile or changed transcript snapshot",
            ));
        }
        let words: Vec<&str> = self.transcript_text.split(' ').collect();
        let unresolved = &self.unresolved_word_indices;
        if words.len() > 128
            || words.iter().any(|value| !word(value))
            || self.segments.len().checked_add(unresolved.len()) != Some(words.len())
            || unresolved
                .last()
                .is_some_and(|index| usize::from(*index) >= words.len())
            || unresolved.windows(2).any(|pair| pair[0] >= pair[1])
            || self.cues.len() > self.segments.len()
        {
            return Err(invalid("the complete exact word roster is required"));
        }
        if self
            .approved_script
            .as_ref()
            .is_some_and(|approval| approval.script_id.is_nil() || approval.approval_id.is_nil())
            || (!unresolved.is_empty() && self.approved_script.is_none())
        {
            return Err(invalid(
                "partial alignment requires its exact editorial approval",
            ));
        }
        if self.receipt.id.is_nil()
            || !token(&self.receipt.request_id)
            || !token(&self.receipt.command)
            || !digest(&self.receipt.request_sha256)
            || !digest(&self.receipt.receipt_sha256)
            || !digest(&self.source_sha256)
        {
            return Err(invalid("invalid durable observation reference"));
        }
        if track.id != self.voice_track_id
            || track.asset_id != self.asset_id
            || track.source_sha256 != self.source_sha256
            || track.measured_duration.validate().is_err()
        {
            return Err(invalid("voice alignment is bound to a different original"));
        }
        let measured_words = words.into_iter().enumerate().filter_map(|(index, text)| {
            unresolved
                .binary_search(&(index as u16))
                .is_err()
                .then_some(text)
        });
        let mut segment_ids = HashSet::new();
        let mut previous_end = RationalTime::ZERO;
        let mut observed_engine: Option<&str> = None;
        for (segment, expected_word) in self.segments.iter().zip(measured_words) {
            if segment.id.is_nil()
                || !segment_ids.insert(segment.id)
                || segment.voice_track_id != self.voice_track_id
                || segment.text != expected_word
                || segment.speaker.is_some()
                || segment.start.validate().is_err()
                || segment.end.validate().is_err()
                || segment.start < previous_end
                || segment.end <= segment.start
                || segment.end > track.measured_duration
            {
                return Err(invalid(
                    "word identity, order or resolved interval is invalid",
                ));
            }
            match &segment.alignment {
                AlignmentEvidence::Measured {
                    engine,
                    source_sha256,
                    confidence_millis: None,
                } if token(engine) && source_sha256 == &self.source_sha256 => {
                    if observed_engine.is_some_and(|prior| prior != engine.as_str()) {
                        return Err(invalid("one qualified result cannot mix alignment engines"));
                    }
                    observed_engine = Some(engine);
                }
                _ => {
                    return Err(invalid(
                        "every word needs qualified source evidence without invented confidence",
                    ));
                }
            }
            previous_end = segment.end;
        }
        let mut cue_ids = HashSet::new();
        let mut cued_segments = HashSet::new();
        for cue in &self.cues {
            let segment = self
                .segments
                .iter()
                .find(|segment| Some(segment.id) == cue.source_segment_id)
                .ok_or_else(|| invalid("a new cue must reference a new word in this result"))?;
            if cue.id.is_nil()
                || !cue_ids.insert(cue.id)
                || !cued_segments.insert(segment.id)
                || cue.at.validate().is_err()
                || cue.at != segment.start
                || cue.evidence != CueEvidence::TranscriptAligned
            {
                return Err(invalid(
                    "cue identity, ownership or exact word start is invalid",
                ));
            }
        }
        Ok(())
    }

    fn source_track<'a>(&self, audio: &'a AudioState) -> Result<&'a VoiceTrack> {
        audio
            .voice_tracks
            .iter()
            .find(|track| track.id == self.voice_track_id)
            .ok_or_else(|| invalid("selected voice does not exist"))
    }

    fn can_fill_transcript(&self, project: &Project) -> Result<bool> {
        let audio = &project.audio;
        let track = self.source_track(audio)?;
        self.validate_observation(track)?;
        self.segments
            .iter()
            .try_for_each(TranscriptSegment::validate)?;
        self.cues.iter().try_for_each(AudioCue::validate)?;
        if let Some(approved_script) = &self.approved_script
            && project
                .approved_voice_alignment_script(self.transcript_version, &self.transcript_text)?
                != *approved_script
        {
            return Err(invalid("editorial script approval changed"));
        }
        if audio.active_voice_track_id != Some(self.voice_track_id)
            || !project.assets.iter().any(|asset| {
                asset.id == self.asset_id
                    && asset.media_type.starts_with("audio/")
                    && asset.content_sha256.as_deref() == Some(self.source_sha256.as_str())
            })
        {
            return Err(invalid(
                "selected voice and exact source asset must still agree",
            ));
        }
        let segments: HashSet<Uuid> = self.segments.iter().map(|segment| segment.id).collect();
        let cues: HashSet<Uuid> = self.cues.iter().map(|cue| cue.id).collect();
        if audio
            .transcript
            .iter()
            .any(|saved| segments.contains(&saved.id))
            || audio.cues.iter().any(|saved| cues.contains(&saved.id))
        {
            return Err(invalid(
                "alignment reuses an existing transcript or cue identity",
            ));
        }
        if let Some(original) = self.original_revision {
            if original >= project.revision || self.approved_script.is_none() {
                return Err(invalid(
                    "retained earlier measurement requires an earlier approved source",
                ));
            }
            return Ok(false);
        }
        let has_transcript = audio
            .transcript
            .iter()
            .any(|saved| saved.voice_track_id == self.voice_track_id);
        if has_transcript && self.approved_script.is_none() {
            return Err(invalid(
                "legacy alignment cannot replace an existing transcript",
            ));
        }
        Ok(!has_transcript && self.unresolved_word_indices.is_empty())
    }
}

pub(crate) fn validate_retained_voice_alignments(audio: &AudioState) -> Result<()> {
    if audio.voice_alignment_results.len() > MAX_RETAINED_VOICE_ALIGNMENT_RESULTS {
        return Err(invalid("too many retained alignment results"));
    }
    let mut ids = HashSet::new();
    let mut requests = HashSet::new();
    for original in &audio.voice_alignment_results {
        if original.approved_script.is_none()
            || !ids.insert(original.receipt.id)
            || !requests.insert(&original.receipt.request_id)
        {
            return Err(invalid("invalid or duplicate retained alignment result"));
        }
        original.validate_observation(original.source_track(audio)?)?;
    }
    Ok(())
}

impl Project {
    pub(crate) fn apply_voice_alignment_in_place(
        &mut self,
        application: &VoiceAlignmentApplication,
    ) -> Result<()> {
        self.ensure_unlocked(&self.resource_key(), &[LockKind::Content, LockKind::Timing])?;
        // The active transcript is an authored timeline. Only a complete
        // observation can fill an empty one.
        if application.can_fill_transcript(self)? {
            self.audio
                .transcript
                .extend(application.segments.iter().cloned());
            self.audio.cues.extend(application.cues.iter().cloned());
        }
        if application.approved_script.is_some() {
            self.audio.voice_alignment_results.push(application.clone());
        }
        // The enclosing clone/validate/assign path also validates all existing
        // dependencies. No rejected Change may leave a partially installed set.
        self.audio.validate()
    }
}
