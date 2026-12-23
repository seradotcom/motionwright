//! Desktop side of the agent bridge.
//!
//! The Studio turns the bridge on or off, creates and revokes connections,
//! shares requests and a bounded project context, reads the proposal inbox
//! and records review outcomes. Agents only ever reach the bridge folder
//! through `motionwright-mcp`; nothing here lets an agent write a project.

use crate::{
    AppState, desktop_owner,
    effect_grants::{EffectKind, EffectScope},
    local_error::sanitized,
    scene_engine::{Connected, SceneEngine},
    scene_look, selected_connection_path,
};
use motionwright_agent_bridge::detect::{DetectedAgent, SystemEnv, detect};
use motionwright_agent_bridge::look::{FrameAccess, LookAnswer, LookState};
use motionwright_agent_bridge::proposal::ProposalKind;
use motionwright_agent_bridge::scene_code;
use motionwright_agent_bridge::store::{
    ActivityEntry, Connection, ContextNode, ContextScene, InboxEntry, ProjectContext,
    ProjectSource, ProposalStatus, ReadScope, RequestState, ReviewState, SharedRequest,
};
use motionwright_agent_bridge::{Bridge, BridgeError};
use motionwright_domain::Project;
use motionwright_native::production::{ProductionClient, ProductionConnection};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::path::PathBuf;
use tauri::{Manager, State};
use uuid::Uuid;

/// A request can carry the code of the scenes it is about.
const MAX_SHARED_REQUEST_BYTES: usize = 24 * 1024 * 1024;
const MAX_CONTEXT_SCENES: usize = 400;

fn bridge(app: &tauri::AppHandle) -> Result<Bridge, String> {
    app.path()
        .app_data_dir()
        .map(|dir| Bridge::in_app_data(&dir))
        .map_err(|_| "Motionwright app data is unavailable.".to_owned())
}

fn bridge_error(error: BridgeError) -> String {
    sanitized(error.message)
}

/// Where the installed server sits: next to the Studio executable.
fn server_command() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    Some(
        exe.parent()?
            .join(format!("motionwright-mcp{}", std::env::consts::EXE_SUFFIX)),
    )
}

#[derive(Debug, Serialize)]
pub(crate) struct ConnectionView {
    id: Uuid,
    client: String,
    read_scope: ReadScope,
    can_draft_projects: bool,
    frames: FrameAccess,
    created_at_ms: u64,
    revoked_at_ms: Option<u64>,
    last_used_ms: Option<u64>,
    /// The latest model this agent reported. Untrusted plain text.
    reported_model: Option<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct BridgeView {
    enabled: bool,
    server_command: Option<String>,
    server_available: bool,
    connections: Vec<ConnectionView>,
}

/// Nothing stays readable once no live connection may read whole projects.
fn forget_contexts_without_readers(bridge: &Bridge) -> Result<(), String> {
    if !bridge.whole_project_readers().map_err(bridge_error)? {
        bridge.clear_contexts().map_err(bridge_error)?;
    }
    Ok(())
}

fn view(bridge: &Bridge) -> Result<BridgeView, String> {
    let settings = bridge.settings().map_err(bridge_error)?;
    let activity = bridge.activity(500).map_err(bridge_error)?;
    let connections = bridge
        .connections()
        .map_err(bridge_error)?
        .into_iter()
        .map(|connection: Connection| ConnectionView {
            last_used_ms: activity
                .iter()
                .find(|entry| entry.connection_id == Some(connection.id))
                .map(|entry| entry.at_ms),
            reported_model: activity
                .iter()
                .filter(|entry| entry.connection_id == Some(connection.id))
                .find_map(|entry| entry.model.clone()),
            id: connection.id,
            client: connection.client,
            read_scope: connection.read_scope,
            can_draft_projects: connection.can_draft_projects,
            frames: connection.frames,
            created_at_ms: connection.created_at_ms,
            revoked_at_ms: connection.revoked_at_ms,
        })
        .collect();
    let command = server_command();
    Ok(BridgeView {
        enabled: settings.enabled,
        server_available: command.as_ref().is_some_and(|path| path.is_file()),
        server_command: command.map(|path| path.to_string_lossy().into_owned()),
        connections,
    })
}

#[tauri::command]
pub(crate) fn agent_bridge_state(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
) -> Result<BridgeView, String> {
    view(&bridge(&app)?)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SetEnabledRequest {
    enabled: bool,
}

#[tauri::command]
pub(crate) fn agent_bridge_set_enabled(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: SetEnabledRequest,
) -> Result<BridgeView, String> {
    let bridge = bridge(&app)?;
    bridge.set_enabled(request.enabled).map_err(bridge_error)?;
    forget_contexts_without_readers(&bridge)?;
    view(&bridge)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CreateConnectionRequest {
    client: String,
    read_scope: ReadScope,
    can_draft_projects: bool,
}

#[derive(Debug, Serialize)]
pub(crate) struct CreatedConnection {
    id: Uuid,
    /// Shown once in the setup snippet and never stored by the Studio.
    key: String,
    server_command: Option<String>,
}

#[tauri::command]
pub(crate) fn agent_bridge_create_connection(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: CreateConnectionRequest,
) -> Result<CreatedConnection, String> {
    let created = bridge(&app)?
        .create_connection(
            &request.client,
            request.read_scope,
            request.can_draft_projects,
        )
        .map_err(bridge_error)?;
    Ok(CreatedConnection {
        id: created.connection.id,
        key: created.key,
        server_command: server_command().map(|path| path.to_string_lossy().into_owned()),
    })
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ConnectionAccessRequest {
    id: Uuid,
    read_scope: ReadScope,
    can_draft_projects: bool,
}

#[tauri::command]
pub(crate) fn agent_bridge_change_access(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: ConnectionAccessRequest,
) -> Result<BridgeView, String> {
    let bridge = bridge(&app)?;
    bridge
        .update_connection_access(request.id, request.read_scope, request.can_draft_projects)
        .map_err(bridge_error)?;
    forget_contexts_without_readers(&bridge)?;
    view(&bridge)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ConnectionIdRequest {
    id: Uuid,
}

#[tauri::command]
pub(crate) fn agent_bridge_revoke_connection(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: ConnectionIdRequest,
) -> Result<BridgeView, String> {
    let bridge = bridge(&app)?;
    bridge.revoke_connection(request.id).map_err(bridge_error)?;
    forget_contexts_without_readers(&bridge)?;
    view(&bridge)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FrameAccessRequest {
    id: Uuid,
    frames: FrameAccess,
}

/// Whether an agent may see frames of the film while it writes scenes.
#[tauri::command]
pub(crate) fn agent_bridge_frame_access(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: FrameAccessRequest,
) -> Result<BridgeView, String> {
    let bridge = bridge(&app)?;
    bridge
        .set_frame_access(request.id, request.frames)
        .map_err(bridge_error)?;
    view(&bridge)
}

#[derive(Debug, Serialize)]
pub(crate) struct LookView {
    look_id: Uuid,
    connection_id: Uuid,
    client: String,
    /// Whether the person still has to decide about this agent.
    asks: bool,
}

/// What agents want to see of one project. Tells each of them that the Studio
/// noticed, so it does not take the app for closed.
#[tauri::command]
pub(crate) fn agent_bridge_looks(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    project_id: Uuid,
) -> Result<Vec<LookView>, String> {
    let bridge = bridge(&app)?;
    let connections = bridge.connections().map_err(bridge_error)?;
    let mut open = Vec::new();
    for look in bridge.open_looks(project_id).map_err(bridge_error)? {
        let access = connections
            .iter()
            .find(|connection| {
                connection.id == look.connection_id && connection.revoked_at_ms.is_none()
            })
            .map(|connection| connection.frames);
        let asks = match access {
            Some(FrameAccess::Ask) => true,
            Some(FrameAccess::Allowed) => false,
            Some(FrameAccess::Refused) | None => {
                bridge
                    .answer_look(look.look_id, &LookAnswer::failed(scene_look::NOT_ALLOWED))
                    .map_err(bridge_error)?;
                continue;
            }
        };
        let state = if asks {
            LookState::Asking
        } else {
            LookState::Working
        };
        bridge
            .notice_look(look.look_id, state)
            .map_err(bridge_error)?;
        open.push(LookView {
            look_id: look.look_id,
            connection_id: look.connection_id,
            client: look.client,
            asks,
        });
    }
    Ok(open)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TakeLookRequest {
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    deliverable_id: Uuid,
    look_id: Uuid,
    effect_grant: Uuid,
}

/// Draws the scenes one agent asked about and leaves it the pictures. The agent
/// is told about a failure, so this only fails when it cannot be told.
#[tauri::command]
pub(crate) async fn agent_bridge_take_look(
    mut owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    request: TakeLookRequest,
) -> Result<(), String> {
    let bridge = bridge(&app)?;
    let Some(look) = bridge
        .look(request.look_id)
        .map_err(bridge_error)?
        .filter(|look| look.project_id == request.project_id)
    else {
        return Ok(());
    };
    let allowed = bridge
        .connections()
        .map_err(bridge_error)?
        .iter()
        .any(|connection| {
            connection.id == look.connection_id
                && connection.revoked_at_ms.is_none()
                && connection.frames == FrameAccess::Allowed
        });
    if !allowed || !bridge.settings().map_err(bridge_error)?.enabled {
        return bridge
            .answer_look(look.look_id, &LookAnswer::failed(scene_look::NOT_ALLOWED))
            .map_err(bridge_error);
    }
    owner.begin_phase()?;
    state.effect_grants.consume(
        request.effect_grant,
        EffectKind::RenderLocal,
        EffectScope::project(request.project_id, request.generation, request.revision),
        &format!("scene-look:{}", request.look_id),
    )?;
    let path = selected_connection_path(&state, request.project_id)?;
    let (service, engine) = (state.service.clone(), state.scene_engine.clone());
    let worker = owner.worker_owner();
    desktop_owner::spawn_blocking(owner.worker_owner(), move || {
        let answer = match answer(&service, &engine, path, &request, &look, || {
            // The agent asked for something else, or the app is closing.
            worker.phase().is_err() || !matches!(bridge.look(look.look_id), Ok(Some(_)))
        }) {
            Ok(answer) => answer,
            Err(message) => LookAnswer::failed(message),
        };
        bridge
            .answer_look(look.look_id, &answer)
            .map_err(bridge_error)
    })
    .await
    .map_err(|_| "The pictures could not be taken.".to_string())?
}

fn answer(
    service: &motionwright_service::StudioService,
    engine: &SceneEngine,
    path: Option<PathBuf>,
    request: &TakeLookRequest,
    look: &motionwright_agent_bridge::look::Look,
    cancelled: impl Fn() -> bool,
) -> Result<LookAnswer, String> {
    let project = service.project(request.project_id).map_err(sanitized)?;
    let subjects = scene_look::prepare(&project, request.deliverable_id, look)?;
    let connected =
        Connected::new(engine, &project, path).map_err(|_| scene_look::NO_ENGINE.to_string())?;
    let client = connected
        .as_ref()
        .and_then(|connected| ProductionConnection::load(&connected.path).ok())
        .filter(|connection| connection.resource == project.resource_key())
        .and_then(|connection| ProductionClient::new(connection).ok())
        .ok_or(scene_look::NO_ENGINE)?;
    Ok(scene_look::take(&client, service, subjects, cancelled))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ShareRequest {
    project_id: Uuid,
    /// The exact JSON the Studio prepares for a request file.
    request: String,
    /// The connection the person chose. Only that agent sees the request.
    #[serde(default)]
    for_connection: Option<Uuid>,
}

/// Checks a prepared request before agents can see it.
pub(crate) fn shared_request(
    project_id: Uuid,
    raw: &str,
    now_ms: u64,
) -> Result<SharedRequest, String> {
    if raw.len() > MAX_SHARED_REQUEST_BYTES {
        return Err("The request is too large to share.".into());
    }
    let request: Value =
        serde_json::from_str(raw).map_err(|_| "The request is not valid JSON.".to_owned())?;
    let kind = request
        .get("schema")
        .and_then(Value::as_str)
        .and_then(ProposalKind::from_request_schema)
        .ok_or_else(|| "This request type cannot be shared with agents.".to_owned())?;
    let owner = request
        .get("source")
        .and_then(|source| source.get("project_id"))
        .and_then(Value::as_str)
        .and_then(|id| Uuid::parse_str(id).ok());
    if owner != Some(project_id) {
        return Err("The request belongs to a different project.".into());
    }
    let intention = request
        .get("intention")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    Ok(SharedRequest {
        request_id: Uuid::new_v4(),
        project_id,
        kind,
        intention,
        created_at_ms: now_ms,
        state: RequestState::Open,
        request,
        for_connection: None,
    })
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

#[tauri::command]
pub(crate) fn agent_bridge_share_request(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: ShareRequest,
) -> Result<Value, String> {
    let bridge = bridge(&app)?;
    if !bridge.settings().map_err(bridge_error)?.enabled {
        return Err("Turn on access for agents in Settings, Agent before sharing requests.".into());
    }
    let mut shared = shared_request(request.project_id, &request.request, now_ms())?;
    if let Some(id) = request.for_connection {
        let live = bridge
            .connections()
            .map_err(bridge_error)?
            .iter()
            .any(|connection| connection.id == id && connection.revoked_at_ms.is_none());
        if !live {
            return Err("That agent is no longer connected. Choose another in the Agent.".into());
        }
        shared.for_connection = Some(id);
    }
    bridge.publish_request(&shared).map_err(bridge_error)?;
    Ok(json!({ "request_id": shared.request_id }))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CloseRequest {
    project_id: Uuid,
    request_id: Uuid,
}

#[tauri::command]
pub(crate) fn agent_bridge_close_request(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: CloseRequest,
) -> Result<(), String> {
    bridge(&app)?
        .close_request(request.project_id, request.request_id)
        .map_err(bridge_error)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CloseStaleRequests {
    project_id: Uuid,
    revision: u64,
}

/// Closes shared requests prepared on another revision of this project.
#[tauri::command]
pub(crate) fn agent_bridge_close_stale_requests(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: CloseStaleRequests,
) -> Result<usize, String> {
    bridge(&app)?
        .close_requests_not_at(request.project_id, request.revision)
        .map_err(bridge_error)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PublishContextRequest {
    project_id: Uuid,
    include_brand: bool,
    include_media: bool,
}

/// The bounded context agents with Whole project access read. Names, text,
/// objectives, geometry, timing and scene code only; never media bytes, paths
/// or comments.
pub(crate) fn project_context(
    project: &Project,
    include_brand: bool,
    include_media: bool,
    now_ms: u64,
) -> ProjectContext {
    let scenes = project
        .scenes
        .iter()
        .take(MAX_CONTEXT_SCENES)
        .map(|scene| ContextScene {
            id: scene.id.to_string(),
            name: scene.name.clone(),
            objective: scene.objective.clone(),
            start_seconds: scene_code::timing(scene).0,
            seconds: scene_code::timing(scene).1,
            spoken: scene_code::spoken(project, scene),
            code: project.free_scene(scene.id).map(scene_code::describe),
            nodes: scene
                .nodes
                .iter()
                .map(|node| {
                    let mut fields = Map::new();
                    fields.insert("name".into(), json!(node.name));
                    fields.insert("kind".into(), json!(node.kind));
                    fields.insert("text".into(), json!(node.text));
                    fields.insert(
                        "transform".into(),
                        json!({ "x": node.x, "y": node.y, "width": node.width, "height": node.height, "rotation_deg": node.rotation_deg, "opacity": node.opacity }),
                    );
                    fields.insert("property_locks".into(), json!(node.property_locks));
                    ContextNode { id: node.id.to_string(), fields }
                })
                .collect(),
        })
        .collect();
    let brand_profile = include_brand
        .then_some(project.production_design.brand_profile.as_ref())
        .flatten()
        .map(|profile| json!({ "id": profile.id, "version": profile.version, "label": profile.label, "rules": profile.rules }));
    let assets = if include_media {
        project
            .assets
            .iter()
            .map(|asset| json!({ "id": asset.id, "name": asset.name, "media_type": asset.media_type, "sha256": asset.content_sha256 }))
            .collect()
    } else {
        Vec::new()
    };
    ProjectContext {
        source: ProjectSource {
            project_id: project.id,
            generation: project.generation,
            branch_id: project.active_branch.to_string(),
            revision: project.revision,
        },
        title: project.title.clone(),
        published_at_ms: now_ms,
        film: Some(scene_code::film(project)),
        scenes,
        brand_profile,
        assets,
    }
}

/// Publishes the current saved project for agents, when the bridge is on.
/// Returns whether anything was published.
#[tauri::command]
pub(crate) async fn agent_bridge_publish_context(
    mut owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    request: PublishContextRequest,
) -> Result<bool, String> {
    let bridge = bridge(&app)?;
    if !bridge.whole_project_readers().map_err(bridge_error)? {
        return Ok(false);
    }
    let service = state.service.clone();
    desktop_owner::spawn_blocking(owner.worker_owner(), move || {
        let project = service.project(request.project_id).map_err(sanitized)?;
        if project.id != request.project_id {
            return Err("The stored project identity differs from its index entry.".to_owned());
        }
        let context = project_context(
            &project,
            request.include_brand,
            request.include_media,
            now_ms(),
        );
        bridge.publish_context(&context).map_err(bridge_error)?;
        Ok(true)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct InboxRequest {
    #[serde(default)]
    project_id: Option<Uuid>,
}

#[derive(Debug, Serialize)]
pub(crate) struct InboxItem {
    #[serde(flatten)]
    entry: InboxEntry,
    state: ReviewState,
    reviewed_at_ms: Option<u64>,
}

#[tauri::command]
pub(crate) fn agent_bridge_inbox(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: InboxRequest,
) -> Result<Vec<InboxItem>, String> {
    let bridge = bridge(&app)?;
    bridge
        .inbox(request.project_id)
        .map_err(bridge_error)?
        .into_iter()
        .map(|entry| {
            let status = bridge.status(entry.proposal_id).map_err(bridge_error)?;
            Ok(InboxItem {
                state: status
                    .as_ref()
                    .map_or(ReviewState::WaitingForReview, |status| status.state),
                reviewed_at_ms: status.map(|status| status.updated_at_ms),
                entry,
            })
        })
        .collect()
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ReviewOutcomeRequest {
    proposal_id: Uuid,
    state: ReviewState,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    applied_revision: Option<u64>,
}

/// Records what the person decided. Only review outcomes can be recorded here;
/// withdrawing belongs to the agent.
#[tauri::command]
pub(crate) fn agent_bridge_record_review(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: ReviewOutcomeRequest,
) -> Result<(), String> {
    if !matches!(
        request.state,
        ReviewState::Applied | ReviewState::Declined | ReviewState::Stale
    ) {
        return Err("Record Applied, Declined or Out of date only.".into());
    }
    let bridge = bridge(&app)?;
    let Some(entry) = bridge
        .inbox_entry(request.proposal_id)
        .map_err(bridge_error)?
    else {
        return Err("Proposal not found.".into());
    };
    if bridge
        .review_state(request.proposal_id)
        .map_err(bridge_error)?
        == ReviewState::Withdrawn
    {
        return Err("The agent withdrew this proposal.".into());
    }
    bridge
        .set_status(&ProposalStatus {
            proposal_id: request.proposal_id,
            state: request.state,
            updated_at_ms: now_ms(),
            note: request.note,
            applied_revision: request.applied_revision,
        })
        .map_err(bridge_error)?;
    // The request is answered; agents stop seeing it as open.
    if let Some(request_id) = entry.request_id {
        bridge
            .close_request(entry.project_id, request_id)
            .map_err(bridge_error)?;
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ActivityRequest {
    limit: usize,
}

#[tauri::command]
pub(crate) fn agent_bridge_activity(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
    request: ActivityRequest,
) -> Result<Vec<ActivityEntry>, String> {
    bridge(&app)?
        .activity(request.limit.min(200))
        .map_err(bridge_error)
}

#[tauri::command]
pub(crate) fn agent_bridge_clear_activity(
    _owner: desktop_owner::OwnerInvocation,
    app: tauri::AppHandle,
) -> Result<(), String> {
    bridge(&app)?.clear_activity().map_err(bridge_error)
}

/// Finds installed agents. Runs only when the person opens the agent settings
/// or asks to check again, never at startup.
#[tauri::command]
pub(crate) async fn agent_bridge_detect_agents(
    _owner: desktop_owner::OwnerInvocation,
) -> Result<Vec<DetectedAgent>, String> {
    tauri::async_runtime::spawn_blocking(|| detect(&SystemEnv::current()))
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_request_types_for_the_same_project_can_be_shared() {
        let project = Uuid::new_v4();
        let raw = json!({ "schema": "motionwright.assistant-objective-request/1", "source": { "project_id": project.to_string() }, "intention": "Sharper" }).to_string();
        let shared = shared_request(project, &raw, 5).unwrap();
        assert_eq!(shared.kind, ProposalKind::Objective);
        assert_eq!(shared.intention, "Sharper");
        assert!(shared_request(Uuid::new_v4(), &raw, 5).is_err());
        let other = json!({ "schema": "motionwright.something/1", "source": { "project_id": project.to_string() } }).to_string();
        assert!(shared_request(project, &other, 5).is_err());
        assert!(shared_request(project, &" ".repeat(MAX_SHARED_REQUEST_BYTES + 1), 5).is_err());
    }
}
