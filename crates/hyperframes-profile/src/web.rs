//! What the application and the driver say to each other about clips of web
//! scenes and the video that joins them.
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Below the output grant: what the application prepared, and what is made.
pub const SOURCES: &str = "web/sources";
pub const RESULTS: &str = "web/results";
/// The adapter that records and joins, inside the sealed runtime.
pub const ADAPTER: &str = "motionwright-web-cut.mjs";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WebWork {
    Scene,
    Cut,
    /// Still pictures of one scene, with what its page reported.
    Look,
}
impl WebWork {
    pub fn name(self) -> &'static str {
        match self {
            Self::Scene => "scene",
            Self::Cut => "cut",
            Self::Look => "look",
        }
    }
    pub fn request_schema(self) -> &'static str {
        match self {
            Self::Scene => "motionwright.web-scene-request/1",
            Self::Cut => "motionwright.web-cut-request/1",
            Self::Look => "motionwright.web-look-request/1",
        }
    }
    pub fn receipt_schema(self) -> &'static str {
        match self {
            Self::Scene => "motionwright.web-clip-receipt/1",
            Self::Cut => "motionwright.web-video-receipt/1",
            Self::Look => "motionwright.web-look-receipt/1",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebStartArgs {
    pub work: WebWork,
    /// Names the prepared folder under `web/sources`.
    pub fingerprint: String,
    pub manifest_sha256: String,
    pub runtime_lock_sha256: String,
    pub attempt_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WebState {
    Running,
    Succeeded,
    /// The scene or the video cannot be made as it is. `problem` says why.
    Failed,
    Cancelled,
    /// It stopped before finishing. Starting the same work again continues it.
    Interrupted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebProblem {
    pub code: String,
    #[serde(default)]
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebFile {
    pub path: String,
    pub sha256: String,
    pub bytes: u64,
}

/// What a finished folder contains.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebReceipt {
    pub schema: String,
    pub fingerprint: String,
    pub manifest_sha256: String,
    pub runtime_lock_sha256: String,
    pub width: u32,
    pub height: u32,
    pub frames: u64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub has_sound: bool,
    /// What went wrong inside the page while it was looked at.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub problems: Vec<String>,
    pub files: Vec<WebFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebJobView {
    pub job_ref: String,
    pub work: WebWork,
    pub fingerprint: String,
    pub state: WebState,
    /// Frames finished and frames in total. Both are zero while preparing.
    pub done: u64,
    pub total: u64,
    /// The finished folder, relative to the output grant.
    pub directory: Option<String>,
    pub receipt: Option<WebReceipt>,
    pub problem: Option<WebProblem>,
}

/// The sealed engine this computer has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebRuntime {
    pub runtime_lock_sha256: String,
    pub engine_version: String,
    pub browser_version: String,
    pub ffmpeg_version: String,
}
