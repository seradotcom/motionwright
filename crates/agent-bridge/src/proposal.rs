//! Proposal validation at the bridge's door.
//!
//! These rules mirror the Studio's own readers (`assistantExchange.ts`) and the
//! shared fixtures in `fixtures/proposals` keep both honest. The Studio
//! validates again when the person opens a proposal; this check only keeps
//! malformed or out-of-scope proposals out of the inbox and tells the agent
//! exactly what to fix.

use crate::error::{BridgeError, ErrorCode, Result};
use crate::scene_code::{self, KnownScene};
use crate::store::{ProjectContext, ProjectSource};
use crate::{MAX_PROPOSAL_BYTES, MAX_SCENE_CODE_BYTES};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProposalKind {
    Objects,
    Objective,
    NewScene,
    SceneOrder,
    Board,
    SceneCode,
}

impl ProposalKind {
    pub const ALL: [ProposalKind; 6] = [
        Self::Objects,
        Self::Objective,
        Self::NewScene,
        Self::SceneOrder,
        Self::Board,
        Self::SceneCode,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Objects => "objects",
            Self::Objective => "objective",
            Self::NewScene => "new-scene",
            Self::SceneOrder => "scene-order",
            Self::Board => "board",
            Self::SceneCode => "scene-code",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.id() == value)
    }

    pub fn request_schema(self) -> &'static str {
        match self {
            Self::Objects => "motionwright.assistant-request/1",
            Self::Objective => "motionwright.assistant-objective-request/1",
            Self::NewScene => "motionwright.assistant-new-scene-request/1",
            Self::SceneOrder => "motionwright.assistant-scene-order-request/1",
            Self::Board => "motionwright.assistant-board-request/1",
            Self::SceneCode => "motionwright.assistant-scene-code-request/1",
        }
    }

    pub fn proposal_schema(self) -> &'static str {
        match self {
            Self::Objects => "motionwright.assistant-proposal/1",
            Self::Objective => "motionwright.assistant-objective-proposal/1",
            Self::NewScene => "motionwright.assistant-new-scene-proposal/1",
            Self::SceneOrder => "motionwright.assistant-scene-order-proposal/1",
            Self::Board => "motionwright.assistant-board-proposal/1",
            Self::SceneCode => "motionwright.assistant-scene-code-proposal/1",
        }
    }

    pub fn from_request_schema(schema: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|kind| kind.request_schema() == schema)
    }

    pub fn from_proposal_schema(schema: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|kind| kind.proposal_schema() == schema)
    }

    /// Scene-bound proposals carry `scene_id` in their source.
    pub fn scene_bound(self) -> bool {
        matches!(self, Self::Objects | Self::Objective)
    }

    /// Board proposals change only the planning board, which keeps its own
    /// revision, and scene code names the version of each scene it was written
    /// from. A newer project revision does not make either out of date.
    pub fn follows_project_revision(self) -> bool {
        !matches!(self, Self::Board | Self::SceneCode)
    }

    pub fn max_bytes(self) -> usize {
        match self {
            Self::SceneCode => MAX_SCENE_CODE_BYTES,
            _ => MAX_PROPOSAL_BYTES,
        }
    }

    /// Board proposals answer a request the person sent from the Board.
    pub fn needs_request(self) -> bool {
        self == Self::Board
    }

    fn fields(self) -> [&'static str; 4] {
        match self {
            Self::Objects => ["schema", "source", "rationale", "edits"],
            Self::Objective => ["schema", "source", "rationale", "objective"],
            Self::NewScene => ["schema", "source", "rationale", "name"],
            Self::SceneOrder => ["schema", "source", "rationale", "scene_ids"],
            Self::Board => ["schema", "source", "rationale", "ops"],
            Self::SceneCode => ["schema", "source", "rationale", "scenes"],
        }
    }
}

/// What a proposal must match: built from a shared request or from the
/// published project context.
#[derive(Debug, Clone, PartialEq)]
pub struct Target {
    pub kind: ProposalKind,
    pub source: Map<String, Value>,
    /// Objects the proposal may edit (objects kind).
    pub scope_node_ids: Vec<String>,
    /// The saved objective (objective kind).
    pub scene_objective: Option<String>,
    /// Saved scene order (scene-order kind).
    pub scene_ids: Vec<String>,
    /// Frames the board request showed (board kind).
    pub board_frame_ids: Vec<String>,
    /// Cards and arrows the board request showed (board kind).
    pub board_other_ids: Vec<String>,
    /// Frame pairs the board's arrows already join, smaller id first.
    pub board_pairs: Vec<(String, String)>,
    /// What each id the board request showed is: `frame`, `linked_frame`,
    /// `arrow`, or a card kind such as `note` or `video`.
    pub board_kinds: Vec<(String, String)>,
    /// The frame pair each arrow the request showed joins, smaller id first.
    pub board_arrow_pairs: Vec<(String, (String, String))>,
    /// Scenes and media the agent was told about (scene-code kind).
    pub known_scenes: Vec<KnownScene>,
    pub media_ids: Vec<Uuid>,
    /// What the person asked to leave alone (scene-code kind).
    pub limits: Option<scene_code::Limits>,
}

/// What the bridge learned about a valid proposal, for the inbox and the agent.
#[derive(Debug, Clone, PartialEq)]
pub struct ValidProposal {
    pub kind: ProposalKind,
    pub source: Map<String, Value>,
    pub edit_count: usize,
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    value
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.get("id").and_then(Value::as_str).map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

pub fn source_object(source: &ProjectSource, scene_id: Option<&str>) -> Map<String, Value> {
    let mut map = Map::new();
    map.insert("project_id".into(), json!(source.project_id.to_string()));
    map.insert("generation".into(), json!(source.generation.to_string()));
    map.insert("branch_id".into(), json!(source.branch_id));
    map.insert("revision".into(), json!(source.revision));
    if let Some(scene_id) = scene_id {
        map.insert("scene_id".into(), json!(scene_id));
    }
    map
}

impl Target {
    /// From the exact request JSON the Studio prepared.
    pub fn from_request(request: &Value) -> Result<Self> {
        let unusable = || {
            BridgeError::new(
                ErrorCode::Unavailable,
                "The shared request is incomplete. Ask the person to share it again.",
            )
        };
        let kind = request
            .get("schema")
            .and_then(Value::as_str)
            .and_then(ProposalKind::from_request_schema)
            .ok_or_else(unusable)?;
        let source = request
            .get("source")
            .and_then(Value::as_object)
            .cloned()
            .ok_or_else(unusable)?;
        let scene_objective = request
            .get("scene")
            .and_then(|scene| scene.get("objective"))
            .and_then(Value::as_str)
            .map(str::to_owned);
        let board = request.get("board");
        let frames = board.and_then(|board| board.get("frames"));
        let mut board_other_ids = string_list(board.and_then(|board| board.get("loose")));
        board_other_ids.extend(string_list(board.and_then(|board| board.get("arrows"))));
        for frame in frames.and_then(Value::as_array).into_iter().flatten() {
            board_other_ids.extend(string_list(frame.get("items")));
        }
        let board_arrow_pairs: Vec<(String, (String, String))> = board
            .and_then(|board| board.get("arrows"))
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|arrow| {
                let id = arrow.get("id")?.as_str()?.to_owned();
                let from = arrow.get("from")?.as_str()?.to_owned();
                let to = arrow.get("to")?.as_str()?.to_owned();
                Some((id, if from < to { (from, to) } else { (to, from) }))
            })
            .collect();
        let board_pairs = board_arrow_pairs
            .iter()
            .map(|(_, pair)| pair.clone())
            .collect();
        let mut board_kinds: Vec<(String, String)> = Vec::new();
        let card_kinds = |list: Option<&Value>| -> Vec<(String, String)> {
            list.and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|item| {
                    let id = item.get("id")?.as_str()?.to_owned();
                    let kind = item.get("kind").and_then(Value::as_str).unwrap_or("card");
                    Some((id, kind.to_owned()))
                })
                .collect()
        };
        for frame in frames.and_then(Value::as_array).into_iter().flatten() {
            if let Some(id) = frame.get("id").and_then(Value::as_str) {
                let linked = frame.get("state").and_then(Value::as_str) == Some("linked");
                board_kinds.push((
                    id.to_owned(),
                    if linked { "linked_frame" } else { "frame" }.to_owned(),
                ));
            }
            board_kinds.extend(card_kinds(frame.get("items")));
        }
        board_kinds.extend(card_kinds(board.and_then(|board| board.get("loose"))));
        board_kinds.extend(
            board_arrow_pairs
                .iter()
                .map(|(id, _)| (id.clone(), "arrow".to_owned())),
        );
        Ok(Self {
            kind,
            source,
            board_pairs,
            scope_node_ids: string_list(request.get("scope")),
            scene_objective,
            scene_ids: string_list(request.get("scenes")),
            board_frame_ids: string_list(frames),
            board_other_ids,
            board_kinds,
            board_arrow_pairs,
            known_scenes: if kind == ProposalKind::SceneCode {
                scene_code::scenes_in_request(request)
            } else {
                Vec::new()
            },
            media_ids: scene_code::media_ids([
                request.get("asset_references"),
                request.get("assets"),
            ]),
            limits: if kind == ProposalKind::SceneCode {
                scene_code::Limits::of(request)?
            } else {
                None
            },
        })
    }

    /// From the published project context, for proposals without a request.
    pub fn from_context(
        context: &ProjectContext,
        kind: ProposalKind,
        scene_id: Option<&str>,
    ) -> Result<Self> {
        if kind.needs_request() {
            return Err(BridgeError::new(
                ErrorCode::NotAllowed,
                "Board proposals answer a request the person sent from the Board.",
            )
            .hint("Call list_requests, then pass request_id."));
        }
        let scene = if kind.scene_bound() {
            let scene_id = scene_id.ok_or_else(|| {
                BridgeError::invalid("Put the scene_id of the scene you edit in source.")
            })?;
            Some(
                context
                    .scenes
                    .iter()
                    .find(|scene| scene.id == scene_id)
                    .ok_or_else(|| {
                        BridgeError::new(
                            ErrorCode::NotFound,
                            "That scene is not in the project context.",
                        )
                    })?,
            )
        } else {
            None
        };
        Ok(Self {
            kind,
            source: source_object(&context.source, scene.map(|scene| scene.id.as_str())),
            scope_node_ids: scene
                .map(|scene| scene.nodes.iter().map(|node| node.id.clone()).collect())
                .unwrap_or_default(),
            scene_objective: scene.map(|scene| scene.objective.clone()),
            scene_ids: context
                .scenes
                .iter()
                .map(|scene| scene.id.clone())
                .collect(),
            board_frame_ids: Vec::new(),
            board_other_ids: Vec::new(),
            board_pairs: Vec::new(),
            board_kinds: Vec::new(),
            board_arrow_pairs: Vec::new(),
            known_scenes: if kind == ProposalKind::SceneCode {
                scene_code::scenes_in_context(context)
            } else {
                Vec::new()
            },
            media_ids: context
                .assets
                .iter()
                .filter_map(|asset| asset.get("id")?.as_str()?.parse().ok())
                .collect(),
            limits: None,
        })
    }
}

fn record<'a>(value: &'a Value, keys: &[&str], label: &str) -> Result<&'a Map<String, Value>> {
    let map = value
        .as_object()
        .filter(|map| map.keys().all(|key| keys.contains(&key.as_str())))
        .ok_or_else(|| BridgeError::invalid(format!("{label} contains unsupported fields.")))?;
    Ok(map)
}

fn reason(value: Option<&Value>, message: &str) -> Result<()> {
    match value.and_then(Value::as_str) {
        Some(text) if !text.trim().is_empty() && text.len() <= 4000 => Ok(()),
        _ => Err(BridgeError::invalid(message)),
    }
}

const TRANSFORM_FIELDS: [&str; 6] = ["x", "y", "width", "height", "rotation_deg", "opacity"];

fn transform(value: Option<&Value>) -> Result<()> {
    let map = record(
        value.unwrap_or(&Value::Null),
        &TRANSFORM_FIELDS,
        "Transform",
    )?;
    let numbers: Option<Vec<f64>> = TRANSFORM_FIELDS
        .iter()
        .map(|key| map.get(*key).and_then(Value::as_f64))
        .collect();
    let numbers = numbers
        .filter(|numbers| numbers.iter().all(|number| number.is_finite()))
        .ok_or_else(|| BridgeError::invalid("Every transform field must be a finite number."))?;
    let (width, height, opacity) = (numbers[2], numbers[3], numbers[5]);
    if width <= 0.0 || height <= 0.0 || !(0.0..=1.0).contains(&opacity) {
        return Err(BridgeError::invalid(
            "Size must be positive and opacity must be between zero and one.",
        ));
    }
    Ok(())
}

/// Checks a proposal against its target. `raw` may be the proposal object or
/// a string holding its JSON.
pub fn validate(raw: &Value, target: &Target) -> Result<(Value, ValidProposal)> {
    let kind = target.kind;
    let too_large = || {
        BridgeError::new(
            ErrorCode::TooLarge,
            format!("The proposal exceeds {} KiB.", kind.max_bytes() / 1024),
        )
    };
    let proposal = match raw {
        Value::String(text) => {
            if text.len() > kind.max_bytes() {
                return Err(too_large());
            }
            serde_json::from_str::<Value>(text)
                .map_err(|_| BridgeError::invalid("Use a complete proposal in valid JSON."))?
        }
        other => other.clone(),
    };
    let size = serde_json::to_vec(&proposal)
        .map(|bytes| bytes.len())
        .unwrap_or(usize::MAX);
    if size > kind.max_bytes() {
        return Err(too_large());
    }
    let map = record(&proposal, &kind.fields(), "Proposal")?;
    if map.get("schema").and_then(Value::as_str) != Some(kind.proposal_schema()) {
        return Err(BridgeError::invalid(format!(
            "Use schema {} for this request.",
            kind.proposal_schema()
        ))
        .hint("Call get_proposal_contract for the exact shape."));
    }
    let expected_keys: Vec<&str> = target.source.keys().map(String::as_str).collect();
    let source = record(
        map.get("source").unwrap_or(&Value::Null),
        &expected_keys,
        "Source",
    )?;
    if target.source.iter().any(|(key, value)| {
        // Each scene carries the version of its own code instead.
        let any_revision = kind == ProposalKind::SceneCode && key == "revision";
        if any_revision {
            !source.get(key).is_some_and(Value::is_u64)
        } else {
            source.get(key) != Some(value)
        }
    }) {
        return Err(BridgeError::new(
            ErrorCode::SourceMismatch,
            "This proposal belongs to a different project, branch, scene or revision.",
        )
        .hint("Copy the source object from the request exactly.")
        .details(json!({ "expected_source": target.source })));
    }
    reason(
        map.get("rationale"),
        "Enter a proposal reason of 1–4000 UTF-8 bytes.",
    )?;

    let edit_count = match kind {
        ProposalKind::Objects => validate_edits(map.get("edits"), target)?,
        ProposalKind::Objective => {
            reason(
                map.get("objective"),
                "Enter a scene objective of 1–4000 UTF-8 bytes.",
            )?;
            let objective = map
                .get("objective")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if target.scene_objective.as_deref() == Some(objective.trim()) {
                return Err(BridgeError::invalid(
                    "The objective already matches the saved scene.",
                ));
            }
            1
        }
        ProposalKind::NewScene => {
            let name = map.get("name").and_then(Value::as_str).unwrap_or_default();
            let trimmed = name.trim();
            if trimmed.is_empty() || trimmed.len() > 160 || name.contains(['\r', '\n']) {
                return Err(BridgeError::invalid(
                    "Enter a scene name of 1–160 UTF-8 bytes on one line.",
                ));
            }
            1
        }
        ProposalKind::SceneOrder => {
            let saved = &target.scene_ids;
            let ids: Option<Vec<&str>> = map
                .get("scene_ids")
                .and_then(Value::as_array)
                .map(|ids| ids.iter().filter_map(Value::as_str).collect());
            let available: HashSet<&str> = saved.iter().map(String::as_str).collect();
            let valid = ids.as_ref().is_some_and(|ids| {
                saved.len() >= 2
                    && ids.len() == saved.len()
                    && map["scene_ids"]
                        .as_array()
                        .is_some_and(|raw| raw.len() == ids.len())
                    && ids.iter().collect::<HashSet<_>>().len() == saved.len()
                    && ids.iter().all(|id| available.contains(id))
            });
            if !valid {
                return Err(BridgeError::invalid("List every saved scene ID once."));
            }
            if ids.unwrap().iter().zip(saved).all(|(a, b)| *a == b) {
                return Err(BridgeError::invalid(
                    "The scene order already matches the saved cut.",
                ));
            }
            1
        }
        ProposalKind::Board => validate_board_ops(map.get("ops"), target)?,
        ProposalKind::SceneCode => scene_code::check(
            map.get("scenes"),
            &target.known_scenes,
            &target.media_ids,
            target.limits.as_ref(),
        )?,
    };
    Ok((
        proposal.clone(),
        ValidProposal {
            kind,
            source: target.source.clone(),
            edit_count,
        },
    ))
}

fn validate_edits(edits: Option<&Value>, target: &Target) -> Result<usize> {
    let edits = edits
        .and_then(Value::as_array)
        .filter(|edits| !edits.is_empty() && edits.len() <= 128)
        .ok_or_else(|| BridgeError::invalid("A proposal must contain 1–128 edits."))?;
    let scope: HashSet<&str> = target.scope_node_ids.iter().map(String::as_str).collect();
    let mut seen = HashSet::new();
    for item in edits {
        let edit = record(item, &["kind", "node_id", "text", "transform"], "Edit")?;
        let node = edit
            .get("node_id")
            .and_then(Value::as_str)
            .filter(|id| scope.contains(id))
            .ok_or_else(|| {
                BridgeError::invalid("A proposed object is outside the selected scope.")
            })?;
        let kind = edit.get("kind").and_then(Value::as_str);
        if !matches!(kind, Some("text" | "transform")) {
            return Err(BridgeError::invalid(
                "Only text and transform edits are supported.",
            ));
        }
        if !seen.insert((node, kind)) {
            return Err(BridgeError::invalid(
                "The proposal repeats a property of the same object.",
            ));
        }
        if kind == Some("text") {
            let text = edit.get("text").and_then(Value::as_str);
            // The Studio counts UTF-16 code units, as JavaScript does.
            if edit.contains_key("transform")
                || text.is_none_or(|text| text.encode_utf16().count() > 8000)
            {
                return Err(BridgeError::invalid(
                    "A text edit requires replacement text of at most 8000 characters.",
                ));
            }
        } else {
            if edit.contains_key("text") {
                return Err(BridgeError::invalid(
                    "Put text and transform changes in separate edits.",
                ));
            }
            transform(edit.get("transform"))?;
        }
    }
    Ok(edits.len())
}

/// Most operations one board proposal may carry.
pub const MAX_BOARD_OPS: usize = 64;
const MAX_BOARD_REF_BYTES: usize = 64;
const MAX_BOARD_TEXT_CHARS: usize = 4000;
const MAX_BOARD_NAME_CHARS: usize = 160;
/// Ops a later version of the contract may allow: media and scenes of the film stay with the person.
const LATER_BOARD_OPS: [&str; 4] = ["add_media", "link_frame", "add_scene", "set_position"];

fn board_text(value: Option<&Value>, required: bool, message: &str) -> Result<()> {
    match value {
        None if !required => Ok(()),
        Some(Value::String(text))
            if text.chars().count() <= MAX_BOARD_TEXT_CHARS
                && (!required || !text.trim().is_empty()) =>
        {
            Ok(())
        }
        _ => Err(BridgeError::invalid(message)),
    }
}

/// A frame the op names: a frame id from the request, or the ref of a frame
/// an earlier op added.
fn board_frame<'a>(
    value: Option<&'a Value>,
    target: &Target,
    frame_refs: &HashSet<&str>,
    item_refs: &HashSet<&str>,
    label: &str,
) -> Result<&'a str> {
    let name = value
        .and_then(Value::as_str)
        .ok_or_else(|| BridgeError::invalid(format!("Give {label} as a frame id or ref.")))?;
    if target.board_frame_ids.iter().any(|id| id == name) || frame_refs.contains(name) {
        return Ok(name);
    }
    if target.board_other_ids.iter().any(|id| id == name) || item_refs.contains(name) {
        return Err(BridgeError::invalid(format!(
            "{label} must be a frame. Arrows and parents join frames only."
        )));
    }
    Err(BridgeError::invalid(format!(
        "{label} names something that is not on the board you were given, and no earlier op adds it."
    )))
}

fn not_removed(name: &str, removed: &HashSet<&str>, label: &str) -> Result<()> {
    if removed.contains(name) {
        return Err(BridgeError::invalid(format!(
            "{label} is removed by an earlier op."
        )));
    }
    Ok(())
}

fn new_board_ref<'a>(op: &'a Map<String, Value>, known: &HashSet<&str>) -> Result<&'a str> {
    let reference = op
        .get("ref")
        .and_then(Value::as_str)
        .filter(|reference| !reference.trim().is_empty() && reference.len() <= MAX_BOARD_REF_BYTES)
        .ok_or_else(|| {
            BridgeError::invalid(format!(
                "Give each new frame or card a ref of 1–{MAX_BOARD_REF_BYTES} bytes."
            ))
        })?;
    if known.contains(reference) {
        return Err(BridgeError::invalid(
            "A ref cannot reuse an id from the board. You never choose ids.",
        ));
    }
    Ok(reference)
}

fn validate_board_ops(ops: Option<&Value>, target: &Target) -> Result<usize> {
    let ops = ops
        .and_then(Value::as_array)
        // No ops is an answer: the rationale says it, and the board stays as it is.
        .filter(|ops| ops.len() <= MAX_BOARD_OPS)
        .ok_or_else(|| {
            BridgeError::invalid(format!(
                "A board proposal must contain 0–{MAX_BOARD_OPS} ops."
            ))
        })?;
    let known: HashSet<&str> = target
        .board_frame_ids
        .iter()
        .chain(&target.board_other_ids)
        .map(String::as_str)
        .collect();
    let mut frame_refs = HashSet::new();
    let mut item_refs = HashSet::new();
    let mut pairs: HashSet<(&str, &str)> = target
        .board_pairs
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    let kinds: HashMap<&str, &str> = target
        .board_kinds
        .iter()
        .map(|(id, kind)| (id.as_str(), kind.as_str()))
        .collect();
    let mut removed: HashSet<&str> = HashSet::new();
    for op in ops {
        let name = op.get("op").and_then(Value::as_str).unwrap_or_default();
        if LATER_BOARD_OPS.contains(&name) {
            return Err(BridgeError::invalid("This connection cannot do that yet.")
                .hint("Board proposals add, edit, move and remove frames, notes, text, beats and arrows."));
        }
        match name {
            "add_frame" => {
                let op = record(op, &["op", "ref", "name", "after"], "add_frame")?;
                let reference = new_board_ref(op, &known)?;
                let title = op.get("name").and_then(Value::as_str).unwrap_or_default();
                if title.trim().is_empty()
                    || title.chars().count() > MAX_BOARD_NAME_CHARS
                    || title.contains(['\r', '\n'])
                {
                    return Err(BridgeError::invalid(format!(
                        "Give each frame a name of 1–{MAX_BOARD_NAME_CHARS} characters on one line."
                    )));
                }
                if op.contains_key("after") {
                    let after =
                        board_frame(op.get("after"), target, &frame_refs, &item_refs, "after")?;
                    not_removed(after, &removed, "after")?;
                }
                if item_refs.contains(reference) || !frame_refs.insert(reference) {
                    return Err(BridgeError::invalid("Each ref may be used once."));
                }
            }
            "add_item" => {
                let op = record(
                    op,
                    &["op", "ref", "kind", "text", "detail", "parent"],
                    "add_item",
                )?;
                let reference = new_board_ref(op, &known)?;
                let kind = op.get("kind").and_then(Value::as_str);
                if !matches!(kind, Some("note" | "text" | "beat")) {
                    return Err(BridgeError::invalid(
                        "A board proposal can add notes, text and beats.",
                    ));
                }
                board_text(
                    op.get("text"),
                    true,
                    "Give each card text of 1–4000 characters.",
                )?;
                if op.contains_key("detail") {
                    if kind != Some("beat") {
                        return Err(BridgeError::invalid("Only beats have detail."));
                    }
                    board_text(
                        op.get("detail"),
                        false,
                        "Keep a beat's detail to 4000 characters.",
                    )?;
                }
                if op.contains_key("parent") {
                    let parent =
                        board_frame(op.get("parent"), target, &frame_refs, &item_refs, "parent")?;
                    not_removed(parent, &removed, "parent")?;
                }
                if frame_refs.contains(reference) || !item_refs.insert(reference) {
                    return Err(BridgeError::invalid("Each ref may be used once."));
                }
            }
            "add_arrow" => {
                let op = record(op, &["op", "from", "to", "kind", "label"], "add_arrow")?;
                let from = board_frame(op.get("from"), target, &frame_refs, &item_refs, "from")?;
                let to = board_frame(op.get("to"), target, &frame_refs, &item_refs, "to")?;
                if from == to {
                    return Err(BridgeError::invalid("An arrow joins two different frames."));
                }
                not_removed(from, &removed, "from")?;
                not_removed(to, &removed, "to")?;
                if !matches!(
                    op.get("kind").and_then(Value::as_str),
                    Some("then" | "same_scene" | "alternative")
                ) {
                    return Err(BridgeError::invalid(
                        "An arrow's kind is then, same_scene or alternative.",
                    ));
                }
                match op.get("label") {
                    Some(Value::String(label))
                        if label.chars().count() <= MAX_BOARD_NAME_CHARS
                            && !label.contains(['\r', '\n']) => {}
                    _ => {
                        return Err(BridgeError::invalid(format!(
                            "Give each arrow a label of up to {MAX_BOARD_NAME_CHARS} characters on one line, or an empty one."
                        )));
                    }
                }
                let pair = if from < to { (from, to) } else { (to, from) };
                if !pairs.insert(pair) {
                    return Err(BridgeError::invalid(
                        "Two frames are joined by one arrow at most.",
                    ));
                }
            }
            "set_text" => {
                let op = record(op, &["op", "id", "text", "detail"], "set_text")?;
                let (_, kind) = existing(op, &kinds, &removed)?;
                match kind {
                    "frame" | "linked_frame" => {
                        let title = op.get("text").and_then(Value::as_str).unwrap_or_default();
                        if title.trim().is_empty()
                            || title.chars().count() > MAX_BOARD_NAME_CHARS
                            || title.contains(['\r', '\n'])
                        {
                            return Err(BridgeError::invalid(format!(
                                "Give each frame a name of 1–{MAX_BOARD_NAME_CHARS} characters on one line."
                            )));
                        }
                    }
                    "note" | "text" | "beat" => board_text(
                        op.get("text"),
                        true,
                        "Give each card text of 1–4000 characters.",
                    )?,
                    "arrow" => {
                        return Err(BridgeError::invalid("Use set_arrow to change an arrow."));
                    }
                    _ => {
                        return Err(BridgeError::invalid(
                            "Media keeps the words the person gave it. Edit notes, text, beats and frame names.",
                        ));
                    }
                }
                if op.contains_key("detail") {
                    if kind != "beat" {
                        return Err(BridgeError::invalid("Only beats have detail."));
                    }
                    board_text(
                        op.get("detail"),
                        false,
                        "Keep a beat's detail to 4000 characters.",
                    )?;
                }
            }
            "move_to_frame" => {
                let op = record(op, &["op", "id", "frame"], "move_to_frame")?;
                let (_, kind) = existing(op, &kinds, &removed)?;
                if matches!(kind, "frame" | "linked_frame" | "arrow") {
                    return Err(BridgeError::invalid(
                        "move_to_frame moves a card. Frames and arrows stay where they are.",
                    ));
                }
                match op.get("frame") {
                    Some(Value::Null) => {}
                    value => {
                        let frame = board_frame(value, target, &frame_refs, &item_refs, "frame")?;
                        if removed.contains(frame) {
                            return Err(BridgeError::invalid("frame is removed by an earlier op."));
                        }
                    }
                }
            }
            "set_arrow" => {
                let op = record(op, &["op", "id", "kind", "label"], "set_arrow")?;
                let (_, kind) = existing(op, &kinds, &removed)?;
                if kind != "arrow" {
                    return Err(BridgeError::invalid("set_arrow changes an arrow."));
                }
                if !op.contains_key("kind") && !op.contains_key("label") {
                    return Err(BridgeError::invalid(
                        "Give set_arrow a kind, a label or both.",
                    ));
                }
                if op.contains_key("kind")
                    && !matches!(
                        op.get("kind").and_then(Value::as_str),
                        Some("then" | "same_scene" | "alternative")
                    )
                {
                    return Err(BridgeError::invalid(
                        "An arrow's kind is then, same_scene or alternative.",
                    ));
                }
                if op.contains_key("label") {
                    arrow_label(op.get("label"))?;
                }
            }
            "remove_item" => {
                let op = record(op, &["op", "id"], "remove_item")?;
                let (id, kind) = existing(op, &kinds, &removed)?;
                match kind {
                    "arrow" => {
                        return Err(BridgeError::invalid("Use remove_arrow to remove an arrow."));
                    }
                    "linked_frame" => {
                        return Err(BridgeError::invalid(
                            "A frame linked to a scene of the film stays. Remove its cards, or suggest the change in your rationale.",
                        ));
                    }
                    _ => {}
                }
                removed.insert(id);
            }
            "remove_arrow" => {
                let op = record(op, &["op", "id"], "remove_arrow")?;
                let (id, kind) = existing(op, &kinds, &removed)?;
                if kind != "arrow" {
                    return Err(BridgeError::invalid("remove_arrow removes an arrow."));
                }
                if let Some((_, (a, b))) = target
                    .board_arrow_pairs
                    .iter()
                    .find(|(arrow, _)| arrow == id)
                {
                    pairs.remove(&(a.as_str(), b.as_str()));
                }
                removed.insert(id);
            }
            _ => {
                return Err(BridgeError::invalid(
                    "Use add_frame, add_item, add_arrow, set_text, move_to_frame, set_arrow, remove_item or remove_arrow in a board proposal.",
                ));
            }
        }
    }
    Ok(ops.len())
}

/// An id from the request that an edit names, and what it is.
fn existing<'a, 'k>(
    op: &'a Map<String, Value>,
    kinds: &'k HashMap<&'k str, &'k str>,
    removed: &HashSet<&str>,
) -> Result<(&'a str, &'k str)> {
    let id = op
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| BridgeError::invalid("Give the id of what to change, from the request."))?;
    let kind = kinds.get(id).copied().ok_or_else(|| {
        BridgeError::invalid(
            "id names something that is not on the board you were given. Edits name ids from the request, never refs.",
        )
    })?;
    if removed.contains(id) {
        return Err(BridgeError::invalid("id is removed by an earlier op."));
    }
    Ok((id, kind))
}

fn arrow_label(value: Option<&Value>) -> Result<()> {
    match value {
        Some(Value::String(label))
            if label.chars().count() <= MAX_BOARD_NAME_CHARS && !label.contains(['\r', '\n']) =>
        {
            Ok(())
        }
        _ => Err(BridgeError::invalid(format!(
            "Give each arrow a label of up to {MAX_BOARD_NAME_CHARS} characters on one line, or an empty one."
        ))),
    }
}
