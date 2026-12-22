//! The bridge folder: the only state shared between the Studio and agents.
//!
//! | Path | Writer |
//! |---|---|
//! | `settings.json` | Studio |
//! | `connections.json` | Studio |
//! | `requests/<project>/<request>.json` | Studio |
//! | `context/<project>.json` | Studio |
//! | `inbox/<project>/<proposal>.json` | agent bridge process |
//! | `status/<proposal>.json` | Studio (review), agent bridge (withdraw only) |
//! | `looks/<look>.json` | agent bridge process |
//! | `looks/<look>.answer.json` | Studio |
//! | `activity.jsonl` | both, append only |
//!
//! File names are always ids generated here, never text from an agent.

use crate::error::{BridgeError, ErrorCode, Result};
use crate::look::{FORGET_AFTER_MS, FrameAccess, Look, LookAnswer, LookState};
use crate::proposal::ProposalKind;
use crate::{BRIDGE_DIR_ENV, CONTRACT_VERSION, now_ms};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use uuid::Uuid;

const APP_IDENTIFIER: &str = "com.seradotcom.motionwright";
const ACTIVITY_ROTATE_BYTES: u64 = 1024 * 1024;
/// A project's whole code, or a proposal with a whole film.
const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadScope {
    /// Only requests the person shared, with their attachments.
    AttachedItems,
    /// Shared requests plus the published project context.
    WholeProject,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BridgeSettings {
    pub enabled: bool,
    pub contract_version: u32,
}

impl Default for BridgeSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            contract_version: CONTRACT_VERSION,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Connection {
    pub id: Uuid,
    /// Label the person chose when creating the connection, e.g. "Codex".
    pub client: String,
    pub key_sha256: String,
    pub read_scope: ReadScope,
    pub can_draft_projects: bool,
    #[serde(default)]
    pub frames: FrameAccess,
    pub created_at_ms: u64,
    #[serde(default)]
    pub revoked_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ConnectionsFile {
    connections: Vec<Connection>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RequestState {
    Open,
    Closed,
}

/// A request the person shared with agents. `request` is the exact JSON the
/// Studio prepares for a request file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SharedRequest {
    pub request_id: Uuid,
    pub project_id: Uuid,
    pub kind: ProposalKind,
    pub intention: String,
    pub created_at_ms: u64,
    pub state: RequestState,
    pub request: Value,
    /// The one connection this request is addressed to. Requests written
    /// before addressing existed have none and stay readable by every
    /// connection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub for_connection: Option<Uuid>,
}

impl SharedRequest {
    /// Whether this connection may see the request.
    pub fn is_for(&self, connection_id: Uuid) -> bool {
        self.for_connection.is_none_or(|id| id == connection_id)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectSource {
    pub project_id: Uuid,
    pub generation: Uuid,
    pub branch_id: String,
    pub revision: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ContextNode {
    pub id: String,
    #[serde(flatten)]
    pub fields: Map<String, Value>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ContextScene {
    pub id: String,
    pub name: String,
    pub objective: String,
    #[serde(default)]
    pub nodes: Vec<ContextNode>,
    /// When it starts and how long it lasts, in seconds.
    #[serde(default)]
    pub start_seconds: f64,
    #[serde(default)]
    pub seconds: f64,
    /// Phrases heard during the scene, with seconds from its start.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub spoken: Vec<Value>,
    /// The code that draws it, as `scene_code::describe` writes it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<Value>,
}

/// Bounded, read-only project context the Studio publishes for agents with
/// "Whole project" access. Already filtered by the person's permissions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectContext {
    pub source: ProjectSource,
    pub title: String,
    pub published_at_ms: u64,
    pub scenes: Vec<ContextScene>,
    /// Stage size, frame rate and length of the film.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub film: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brand_profile: Option<Value>,
    #[serde(default)]
    pub assets: Vec<Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InboxEntry {
    pub proposal_id: Uuid,
    pub project_id: Uuid,
    #[serde(default)]
    pub request_id: Option<Uuid>,
    pub kind: ProposalKind,
    pub connection_id: Uuid,
    pub client: String,
    pub summary: String,
    pub created_at_ms: u64,
    pub proposal: Value,
    /// The limits of the request it answers. The Studio applies them again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<crate::scene_code::Limits>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewState {
    WaitingForReview,
    Applied,
    Declined,
    Stale,
    Withdrawn,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProposalStatus {
    pub proposal_id: Uuid,
    pub state: ReviewState,
    pub updated_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub applied_revision: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActivityOutcome {
    Ok,
    Refused,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ActivityEntry {
    pub at_ms: u64,
    #[serde(default)]
    pub connection_id: Option<Uuid>,
    #[serde(default)]
    pub client: Option<String>,
    pub action: String,
    #[serde(default)]
    pub project_id: Option<Uuid>,
    pub outcome: ActivityOutcome,
    #[serde(default)]
    pub detail: Option<String>,
    /// The model the agent said it was running, as plain text. Untrusted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

/// A new connection and its key. The key is returned once and never stored.
#[derive(Debug, Clone)]
pub struct NewConnection {
    pub connection: Connection,
    pub key: String,
}

pub fn key_digest(key: &str) -> String {
    hex::encode(Sha256::digest(key.as_bytes()))
}

fn bounded_label(value: &str, field: &str, max: usize) -> Result<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().count() > max || trimmed.chars().any(char::is_control)
    {
        return Err(BridgeError::new(
            ErrorCode::InvalidInput,
            format!("{field} must be 1 to {max} characters on one line."),
        ));
    }
    Ok(trimmed.to_owned())
}

/// The platform folder Tauri uses for app data, plus `agent-bridge`.
pub fn default_root() -> Option<PathBuf> {
    if let Some(value) = std::env::var_os(BRIDGE_DIR_ENV).filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(value));
    }
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support"))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"))
            })
    }?;
    Some(base.join(APP_IDENTIFIER).join("agent-bridge"))
}

#[derive(Debug, Clone)]
pub struct Bridge {
    root: PathBuf,
}

impl Bridge {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// The bridge rooted inside an app data folder (the desktop app's own).
    pub fn in_app_data(app_data_dir: &Path) -> Self {
        Self::new(app_data_dir.join("agent-bridge"))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn path(&self, parts: &[&str]) -> PathBuf {
        parts
            .iter()
            .fold(self.root.clone(), |path, part| path.join(part))
    }

    // ----- shared helpers -----

    fn ensure_dir(&self, dir: &Path) -> Result<()> {
        fs::create_dir_all(dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // Owner only, from the root down to this folder.
            let mut current = Some(dir);
            while let Some(path) = current {
                if !path.starts_with(&self.root) {
                    break;
                }
                fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
                current = path.parent();
            }
        }
        Ok(())
    }

    fn write_json<T: Serialize>(&self, path: &Path, value: &T) -> Result<()> {
        let dir = path.parent().expect("bridge paths have a parent");
        self.ensure_dir(dir)?;
        let bytes = serde_json::to_vec_pretty(value)
            .map_err(|error| BridgeError::new(ErrorCode::Unavailable, error.to_string()))?;
        let mut file = tempfile::NamedTempFile::new_in(dir)?;
        file.write_all(&bytes)?;
        file.as_file().sync_all()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(file.path(), fs::Permissions::from_mode(0o600))?;
        }
        // Windows can refuse a replace while another process reads the target.
        let mut attempt = 0;
        loop {
            match file.persist(path) {
                Ok(_) => return Ok(()),
                Err(error) if attempt < 5 && error.error.kind() == ErrorKind::PermissionDenied => {
                    file = error.file;
                    attempt += 1;
                    std::thread::sleep(std::time::Duration::from_millis(20 * attempt));
                }
                Err(error) => return Err(error.error.into()),
            }
        }
    }

    fn read_json<T: DeserializeOwned>(&self, path: &Path) -> Result<Option<T>> {
        let metadata = match fs::symlink_metadata(path) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        if !metadata.is_file() || metadata.len() > MAX_FILE_BYTES {
            return Err(BridgeError::new(
                ErrorCode::Unavailable,
                "A bridge file is not a regular file or is too large.",
            ));
        }
        let bytes = fs::read(path)?;
        serde_json::from_slice(&bytes).map(Some).map_err(|_| {
            BridgeError::new(ErrorCode::Unavailable, "A bridge file could not be read.")
        })
    }

    fn read_dir_json<T: DeserializeOwned>(&self, dir: &Path) -> Result<Vec<T>> {
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.into()),
        };
        let mut items = Vec::new();
        for entry in entries {
            let path = entry?.path();
            let is_id = path.extension().is_some_and(|ext| ext == "json")
                && path
                    .file_stem()
                    .and_then(|stem| stem.to_str())
                    .is_some_and(|stem| Uuid::parse_str(stem).is_ok());
            if !is_id {
                continue;
            }
            // A file that fails to parse is skipped, not fatal: one bad entry
            // must not hide the rest of the inbox.
            if let Ok(Some(item)) = self.read_json(&path) {
                items.push(item);
            }
        }
        Ok(items)
    }

    // ----- settings and connections (Studio writes) -----

    pub fn settings(&self) -> Result<BridgeSettings> {
        Ok(self
            .read_json(&self.path(&["settings.json"]))?
            .unwrap_or_default())
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<BridgeSettings> {
        let settings = BridgeSettings {
            enabled,
            contract_version: CONTRACT_VERSION,
        };
        self.write_json(&self.path(&["settings.json"]), &settings)?;
        Ok(settings)
    }

    pub fn connections(&self) -> Result<Vec<Connection>> {
        Ok(self
            .read_json::<ConnectionsFile>(&self.path(&["connections.json"]))?
            .unwrap_or_default()
            .connections)
    }

    pub fn create_connection(
        &self,
        client: &str,
        read_scope: ReadScope,
        can_draft_projects: bool,
    ) -> Result<NewConnection> {
        let client = bounded_label(client, "Client name", 64)?;
        let key = format!("mwc_{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let connection = Connection {
            id: Uuid::new_v4(),
            client,
            key_sha256: key_digest(&key),
            read_scope,
            can_draft_projects,
            frames: FrameAccess::default(),
            created_at_ms: now_ms(),
            revoked_at_ms: None,
        };
        let mut file = ConnectionsFile {
            connections: self.connections()?,
        };
        file.connections.push(connection.clone());
        self.write_json(&self.path(&["connections.json"]), &file)?;
        Ok(NewConnection { connection, key })
    }

    pub fn update_connection_access(
        &self,
        id: Uuid,
        read_scope: ReadScope,
        can_draft_projects: bool,
    ) -> Result<Connection> {
        self.modify_connection(id, |connection| {
            connection.read_scope = read_scope;
            connection.can_draft_projects = can_draft_projects;
        })
    }

    /// Whether this agent may see frames of its scenes.
    pub fn set_frame_access(&self, id: Uuid, frames: FrameAccess) -> Result<Connection> {
        self.modify_connection(id, |connection| connection.frames = frames)
    }

    pub fn revoke_connection(&self, id: Uuid) -> Result<Connection> {
        self.modify_connection(id, |connection| {
            connection.revoked_at_ms.get_or_insert_with(now_ms);
        })
    }

    fn modify_connection(
        &self,
        id: Uuid,
        change: impl FnOnce(&mut Connection),
    ) -> Result<Connection> {
        let mut file = ConnectionsFile {
            connections: self.connections()?,
        };
        let connection = file
            .connections
            .iter_mut()
            .find(|connection| connection.id == id)
            .ok_or_else(|| BridgeError::new(ErrorCode::NotFound, "Connection not found."))?;
        change(connection);
        let updated = connection.clone();
        self.write_json(&self.path(&["connections.json"]), &file)?;
        Ok(updated)
    }

    /// The live connection for a key, or why there is none.
    pub fn authenticate(&self, key: Option<&str>) -> Result<Connection> {
        let setup_hint = "Open Motionwright, Settings, Agent, Access for agents.";
        if !self.settings()?.enabled {
            return Err(BridgeError::new(
                ErrorCode::ServerOff,
                "Access for agents is turned off in Motionwright.",
            )
            .hint(setup_hint));
        }
        let key = key
            .map(str::trim)
            .filter(|key| !key.is_empty())
            .ok_or_else(|| {
                BridgeError::new(ErrorCode::NotConnected, "No connection key was provided.")
                    .hint(setup_hint)
            })?;
        let digest = key_digest(key);
        self.connections()?
            .into_iter()
            .find(|connection| {
                connection.key_sha256 == digest && connection.revoked_at_ms.is_none()
            })
            .ok_or_else(|| {
                BridgeError::new(
                    ErrorCode::NotConnected,
                    "This connection is unknown or was revoked.",
                )
                .hint(setup_hint)
            })
    }

    // ----- requests and context (Studio writes, agents read) -----

    pub fn publish_request(&self, request: &SharedRequest) -> Result<()> {
        let path = self.request_path(request.project_id, request.request_id);
        self.write_json(&path, request)
    }

    pub fn close_request(&self, project_id: Uuid, request_id: Uuid) -> Result<()> {
        let path = self.request_path(project_id, request_id);
        if let Some(mut request) = self.read_json::<SharedRequest>(&path)? {
            request.state = RequestState::Closed;
            self.write_json(&path, &request)?;
        }
        Ok(())
    }

    fn request_path(&self, project_id: Uuid, request_id: Uuid) -> PathBuf {
        self.path(&[
            "requests",
            &project_id.to_string(),
            &format!("{request_id}.json"),
        ])
    }

    pub fn requests(&self, project_id: Option<Uuid>) -> Result<Vec<SharedRequest>> {
        let projects = match project_id {
            Some(id) => vec![id],
            None => self.child_ids(&self.path(&["requests"]))?,
        };
        let mut requests = Vec::new();
        for project in projects {
            requests.extend(
                self.read_dir_json::<SharedRequest>(
                    &self.path(&["requests", &project.to_string()]),
                )?,
            );
        }
        requests.sort_by_key(|request| std::cmp::Reverse(request.created_at_ms));
        Ok(requests)
    }

    pub fn request(&self, request_id: Uuid) -> Result<Option<SharedRequest>> {
        Ok(self
            .requests(None)?
            .into_iter()
            .find(|request| request.request_id == request_id))
    }

    pub fn publish_context(&self, context: &ProjectContext) -> Result<()> {
        self.write_json(
            &self.path(&["context", &format!("{}.json", context.source.project_id)]),
            context,
        )
    }

    pub fn remove_context(&self, project_id: Uuid) -> Result<()> {
        match fs::remove_file(self.path(&["context", &format!("{project_id}.json")])) {
            Err(error) if error.kind() != ErrorKind::NotFound => Err(error.into()),
            _ => Ok(()),
        }
    }

    /// Removes every published project context, so nothing stays readable
    /// once no connection may read whole projects.
    pub fn clear_contexts(&self) -> Result<()> {
        let dir = self.path(&["context"]);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        };
        for entry in entries {
            let path = entry?.path();
            if path.extension().is_some_and(|ext| ext == "json") {
                match fs::remove_file(&path) {
                    Err(error) if error.kind() != ErrorKind::NotFound => return Err(error.into()),
                    _ => {}
                }
            }
        }
        Ok(())
    }

    /// Whether any live connection may read whole projects.
    pub fn whole_project_readers(&self) -> Result<bool> {
        Ok(self.settings()?.enabled
            && self.connections()?.iter().any(|connection| {
                connection.revoked_at_ms.is_none()
                    && connection.read_scope == ReadScope::WholeProject
            }))
    }

    /// Closes the project's open requests prepared on another revision, so
    /// agents stop reading requests that can no longer be answered.
    pub fn close_requests_not_at(&self, project_id: Uuid, revision: u64) -> Result<usize> {
        let mut closed = 0;
        for request in self.requests(Some(project_id))? {
            let request_revision = request
                .request
                .get("source")
                .and_then(|source| source.get("revision"))
                .and_then(Value::as_u64);
            if request.state == RequestState::Open
                && request.kind.follows_project_revision()
                && request_revision != Some(revision)
            {
                self.close_request(project_id, request.request_id)?;
                closed += 1;
            }
        }
        Ok(closed)
    }

    pub fn context(&self, project_id: Uuid) -> Result<Option<ProjectContext>> {
        self.read_json(&self.path(&["context", &format!("{project_id}.json")]))
    }

    pub fn contexts(&self) -> Result<Vec<ProjectContext>> {
        self.read_dir_json(&self.path(&["context"]))
    }

    fn child_ids(&self, dir: &Path) -> Result<Vec<Uuid>> {
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.into()),
        };
        let mut ids = Vec::new();
        for entry in entries {
            let entry = entry?;
            if entry.file_type()?.is_dir()
                && let Some(id) = entry
                    .file_name()
                    .to_str()
                    .and_then(|name| Uuid::parse_str(name).ok())
            {
                ids.push(id);
            }
        }
        Ok(ids)
    }

    // ----- inbox and status -----

    pub fn add_to_inbox(&self, entry: &InboxEntry) -> Result<()> {
        let path = self.path(&[
            "inbox",
            &entry.project_id.to_string(),
            &format!("{}.json", entry.proposal_id),
        ]);
        self.write_json(&path, entry)
    }

    pub fn inbox(&self, project_id: Option<Uuid>) -> Result<Vec<InboxEntry>> {
        let projects = match project_id {
            Some(id) => vec![id],
            None => self.child_ids(&self.path(&["inbox"]))?,
        };
        let mut entries = Vec::new();
        for project in projects {
            entries.extend(
                self.read_dir_json::<InboxEntry>(&self.path(&["inbox", &project.to_string()]))?,
            );
        }
        entries.sort_by_key(|entry| std::cmp::Reverse(entry.created_at_ms));
        Ok(entries)
    }

    pub fn inbox_entry(&self, proposal_id: Uuid) -> Result<Option<InboxEntry>> {
        Ok(self
            .inbox(None)?
            .into_iter()
            .find(|entry| entry.proposal_id == proposal_id))
    }

    /// Recorded review state. A proposal without a status file is waiting.
    pub fn status(&self, proposal_id: Uuid) -> Result<Option<ProposalStatus>> {
        self.read_json(&self.path(&["status", &format!("{proposal_id}.json")]))
    }

    pub fn review_state(&self, proposal_id: Uuid) -> Result<ReviewState> {
        Ok(self
            .status(proposal_id)?
            .map_or(ReviewState::WaitingForReview, |status| status.state))
    }

    pub fn set_status(&self, status: &ProposalStatus) -> Result<()> {
        if let Some(note) = &status.note {
            bounded_label(note, "Note", 400)?;
        }
        self.write_json(
            &self.path(&["status", &format!("{}.json", status.proposal_id)]),
            status,
        )
    }

    // ----- looks (agents ask, the Studio answers) -----

    fn look_path(&self, look_id: Uuid) -> PathBuf {
        self.path(&["looks", &format!("{look_id}.json")])
    }

    fn look_answer_path(&self, look_id: Uuid) -> PathBuf {
        self.path(&["looks", &format!("{look_id}.answer.json")])
    }

    /// Leaves a question. An agent has one at a time: a new one replaces it.
    pub fn ask_look(&self, look: &Look) -> Result<()> {
        for other in self.all_looks()? {
            if other.connection_id == look.connection_id {
                self.forget_look(other.look_id)?;
            }
        }
        self.write_json(&self.look_path(look.look_id), look)
    }

    fn all_looks(&self) -> Result<Vec<Look>> {
        self.read_dir_json(&self.path(&["looks"]))
    }

    pub fn look(&self, look_id: Uuid) -> Result<Option<Look>> {
        self.read_json(&self.look_path(look_id))
    }

    /// Questions about one project that have no final answer, oldest first.
    /// Old ones nobody came back for are deleted.
    pub fn open_looks(&self, project_id: Uuid) -> Result<Vec<Look>> {
        let now = now_ms();
        let mut open = Vec::new();
        for look in self.all_looks()? {
            if now.saturating_sub(look.created_at_ms) > FORGET_AFTER_MS {
                self.forget_look(look.look_id)?;
            } else if look.project_id == project_id
                && !self
                    .look_answer(look.look_id)?
                    .is_some_and(|answer| answer.is_final())
            {
                open.push(look);
            }
        }
        open.sort_by_key(|look| look.created_at_ms);
        Ok(open)
    }

    pub fn answer_look(&self, look_id: Uuid, answer: &LookAnswer) -> Result<()> {
        // The agent may have replaced or dropped the question meanwhile.
        if self.look(look_id)?.is_none() {
            return Ok(());
        }
        self.write_json(&self.look_answer_path(look_id), answer)
    }

    /// Tells the agent its question was seen. Never writes over an answer.
    pub fn notice_look(&self, look_id: Uuid, state: LookState) -> Result<()> {
        match self.look_answer(look_id)? {
            Some(answer) if answer.state == state || answer.is_final() => Ok(()),
            _ => self.answer_look(look_id, &LookAnswer::state(state)),
        }
    }

    pub fn look_answer(&self, look_id: Uuid) -> Result<Option<LookAnswer>> {
        self.read_json(&self.look_answer_path(look_id))
    }

    /// Deletes a question and its pictures.
    pub fn forget_look(&self, look_id: Uuid) -> Result<()> {
        for path in [self.look_path(look_id), self.look_answer_path(look_id)] {
            match fs::remove_file(path) {
                Err(error) if error.kind() != ErrorKind::NotFound => return Err(error.into()),
                _ => {}
            }
        }
        Ok(())
    }

    // ----- activity -----

    pub fn record(&self, entry: &ActivityEntry) -> Result<()> {
        self.ensure_dir(&self.root)?;
        let path = self.path(&["activity.jsonl"]);
        if fs::metadata(&path).is_ok_and(|metadata| metadata.len() > ACTIVITY_ROTATE_BYTES) {
            // Losing a race here only means one extra rotation.
            let _ = fs::rename(&path, self.path(&["activity.1.jsonl"]));
        }
        let mut line = serde_json::to_vec(entry)
            .map_err(|error| BridgeError::new(ErrorCode::Unavailable, error.to_string()))?;
        line.push(b'\n');
        let mut options = fs::OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        // One write call per line keeps concurrent appends whole.
        options.open(&path)?.write_all(&line)?;
        Ok(())
    }

    /// Newest first.
    pub fn activity(&self, limit: usize) -> Result<Vec<ActivityEntry>> {
        let text = match fs::read_to_string(self.path(&["activity.jsonl"])) {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.into()),
        };
        Ok(text
            .lines()
            .rev()
            .filter_map(|line| serde_json::from_str(line).ok())
            .take(limit)
            .collect())
    }

    pub fn clear_activity(&self) -> Result<()> {
        for name in ["activity.jsonl", "activity.1.jsonl"] {
            match fs::remove_file(self.path(&[name])) {
                Err(error) if error.kind() != ErrorKind::NotFound => return Err(error.into()),
                _ => {}
            }
        }
        Ok(())
    }
}
