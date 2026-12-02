//! Projection of authenticated saved decode observations for the current master.
use super::*;

#[derive(Clone, Debug, Serialize)]
pub struct SavedMasterTechnicalReadback {
    schema: &'static str,
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    deliverable_id: Uuid,
    mux_receipt_id: Uuid,
    artifact_sha256: String,
    artifact_bytes: u64,
    observation: SavedMasterObservation,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum SavedMasterObservation {
    Unknown,
    Observed(Box<DecodedMasterObservation>),
}

#[derive(Clone, Debug, Serialize)]
struct DecodedMasterObservation {
    method: &'static str,
    method_version: u32,
    observation_sha256: String,
    video: DecodedVideo,
    audio: DecodedAudio,
    encoding: DecodedEncoding,
}

#[derive(Clone, Debug, Serialize)]
struct DecodedEncoding {
    video_codec: String,
    pixel_format: String,
    color: DecodedColorCodes,
    decoded_all_pixels_opaque: bool,
    audio_codec: String,
    channel_layout: String,
}

#[derive(Clone, Debug, Serialize)]
struct DecodedColorCodes {
    matrix: u64,
    range: u64,
    primaries: u64,
    transfer: u64,
}

#[derive(Clone, Debug, Serialize)]
struct DecodedVideo {
    width: u64,
    height: u64,
    fps_num: u64,
    fps_den: u64,
    first_frame: u64,
    end_frame_exclusive: u64,
    exact_clock: bool,
}

#[derive(Clone, Debug, Serialize)]
struct DecodedAudio {
    sample_rate: u64,
    channels: u64,
    start_sample: i64,
    presented_samples: u64,
    authored_samples: u64,
}

impl SavedMasterTechnicalReadback {
    pub(in crate::production) fn unknown(
        project_id: Uuid,
        stamp: &RevisionStamp,
        deliverable_id: Uuid,
        mux_receipt_id: Uuid,
        artifact_sha256: &str,
        artifact_bytes: u64,
    ) -> Self {
        Self {
            schema: "motionwright.saved-master-technical-readback/2",
            project_id,
            generation: stamp.generation,
            revision: stamp.revision,
            deliverable_id,
            mux_receipt_id,
            artifact_sha256: artifact_sha256.into(),
            artifact_bytes,
            observation: SavedMasterObservation::Unknown,
        }
    }

    pub(super) fn attach_verified_decode(
        &mut self,
        decode: &super::super::hybrid_mlt::SavedHybridMasterDecode,
    ) {
        if let Some(observation) = DecodedMasterObservation::project(
            decode.report.profile().wire_name(),
            &decode.observation_sha256,
            decode.report.document(),
            decode.stream_clock,
        ) {
            self.observation = SavedMasterObservation::Observed(Box::new(observation));
        }
    }
}

impl DecodedMasterObservation {
    /// Called only after receipt/path/hash, complete roster, and media binding
    /// have passed the pinned native observation reader. This exposes the
    /// measured readback without asserting an Effects verdict.
    fn project(
        method: &'static str,
        observation_sha256: &str,
        document: &Value,
        clock: HybridMasterStreamClock,
    ) -> Option<Self> {
        let stream = document.get("stream")?;
        let audio_stream = document.get("audio_stream")?;
        let color = stream.get("color")?;
        Some(Self {
            method,
            method_version: 1,
            observation_sha256: observation_sha256.into(),
            video: DecodedVideo {
                width: stream.get("width")?.as_u64()?,
                height: stream.get("height")?.as_u64()?,
                fps_num: stream.get("fps_num")?.as_u64()?,
                fps_den: stream.get("fps_den")?.as_u64()?,
                first_frame: document.get("first_frame")?.as_u64()?,
                end_frame_exclusive: document.get("end_frame_exclusive")?.as_u64()?,
                exact_clock: clock.exact_video_clock,
            },
            audio: DecodedAudio {
                sample_rate: audio_stream.get("sample_rate")?.as_u64()?,
                channels: audio_stream.get("channels")?.as_u64()?,
                start_sample: clock.audio_start_sample?,
                presented_samples: clock.presented_audio_samples?,
                authored_samples: clock.authored_audio_samples,
            },
            encoding: DecodedEncoding {
                video_codec: stream.get("codec")?.as_str()?.into(),
                pixel_format: stream.get("pixel_format")?.as_str()?.into(),
                color: DecodedColorCodes {
                    matrix: color.get("matrix")?.as_u64()?,
                    range: color.get("range")?.as_u64()?,
                    primaries: color.get("primaries")?.as_u64()?,
                    transfer: color.get("transfer")?.as_u64()?,
                },
                decoded_all_pixels_opaque: document.get("all_pixels_opaque")?.as_bool()?,
                audio_codec: audio_stream.get("codec")?.as_str()?.into(),
                channel_layout: audio_stream.get("channel_layout")?.as_str()?.into(),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decoded_readback_preserves_measured_mismatch_and_requires_audio_coverage() {
        let document = json!({
            "stream": {"width":1920,"height":1080,"fps_num":30,"fps_den":1,"codec":"h264",
                "pixel_format":"yuv420p","color":{"matrix":1,"range":1,"primaries":1,"transfer":1}},
            "first_frame": 0, "end_frame_exclusive":24, "all_pixels_opaque":true,
            "audio_stream": {"sample_rate":48000,"channels":2,"codec":"aac","channel_layout":"stereo"},
        });
        let mut clock = HybridMasterStreamClock {
            exact_video_clock: false,
            audio_start_sample: Some(-1),
            presented_audio_samples: Some(38_399),
            authored_audio_samples: 38_400,
        };
        let method =
            semwright_video_domain::native_observation::ObservationProfile::MltH264AacMaster
                .wire_name();
        let sha = "a".repeat(64);
        let observed = DecodedMasterObservation::project(method, &sha, &document, clock).unwrap();
        assert_eq!(
            serde_json::to_value(SavedMasterObservation::Observed(Box::new(observed))).unwrap(),
            json!({
                "status":"observed",
                "method":"mlt-h264-aac-master-rec709-v1",
                "method_version":1,
                "observation_sha256":sha,
                "video":{"width":1920,"height":1080,"fps_num":30,"fps_den":1,
                    "first_frame":0,"end_frame_exclusive":24,"exact_clock":false},
                "audio":{"sample_rate":48000,"channels":2,"start_sample":-1,
                    "presented_samples":38399,"authored_samples":38400},
                "encoding":{"video_codec":"h264","pixel_format":"yuv420p",
                    "color":{"matrix":1,"range":1,"primaries":1,"transfer":1},
                    "decoded_all_pixels_opaque":true,"audio_codec":"aac","channel_layout":"stereo"}
            })
        );
        clock.audio_start_sample = None;
        assert!(DecodedMasterObservation::project(method, &sha, &document, clock).is_none());
        clock.audio_start_sample = Some(0);
        clock.presented_audio_samples = None;
        assert!(DecodedMasterObservation::project(method, &sha, &document, clock).is_none());
    }
}
