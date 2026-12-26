//! Local agent bridge.
//!
//! Agents on this computer (any MCP client) can read the requests the Studio
//! shares, read a bounded project context the Studio publishes, and leave
//! proposals that wait for review. Nothing here writes a project: the bridge
//! folder is the only thing the `motionwright-mcp` process changes, and the
//! Studio remains the only writer of project data.

pub mod contract;
pub mod detect;
pub mod error;
pub mod look;
pub mod mcp;
pub mod proposal;
pub mod scene_code;
pub mod store;

pub use error::{BridgeError, ErrorCode};
pub use store::Bridge;

/// Version of the request and proposal exchange the bridge speaks.
pub const CONTRACT_VERSION: u32 = 1;
/// Same limit as `MAX_ASSISTANT_PROPOSAL_BYTES` in the Studio.
pub const MAX_PROPOSAL_BYTES: usize = 128 * 1024;
/// Scene code is larger than any other proposal: a film can arrive in one.
/// Same limit as `MAX_SCENE_CODE_PROPOSAL_BYTES` in the Studio.
pub const MAX_SCENE_CODE_BYTES: usize = 8 * 1024 * 1024;
/// Waiting proposals one connection may leave before it must wait for review.
pub const MAX_PENDING_PER_CONNECTION: usize = 30;
/// Environment variable that carries a connection key to `motionwright-mcp`.
pub const CONNECTION_ENV: &str = "MOTIONWRIGHT_CONNECTION";
/// Optional override of the bridge folder, used by tests and portable setups.
pub const BRIDGE_DIR_ENV: &str = "MOTIONWRIGHT_BRIDGE_DIR";

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}
