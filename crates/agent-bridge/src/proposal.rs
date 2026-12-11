//! Proposal validation at the bridge's door.
//!
//! These rules mirror the Studio's own readers (`assistantExchange.ts`) and the
//! shared fixtures in `fixtures/proposals` keep both honest. The Studio
//! validates again when the person opens a proposal; this check only keeps
//! malformed or out-of-scope proposals out of the inbox and tells the agent
//! exactly what to fix.

use crate::MAX_PROPOSAL_BYTES;
use crate::error::{BridgeError, ErrorCode, Result};
use crate::store::{ProjectContext, ProjectSource};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ProposalKind {
    Objects,
    Objective,
    NewScene,
    SceneOrder,
}

impl ProposalKind {
    pub const ALL: [ProposalKind; 4] = [
        Self::Objects,
        Self::Objective,
        Self::NewScene,
        Self::SceneOrder,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Objects => "objects",
            Self::Objective => "objective",
            Self::NewScene => "new-scene",
            Self::SceneOrder => "scene-order",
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
        }
    }

    pub fn proposal_schema(self) -> &'static str {
        match self {
            Self::Objects => "motionwright.assistant-proposal/1",
            Self::Objective => "motionwright.assistant-objective-proposal/1",
            Self::NewScene => "motionwright.assistant-new-scene-proposal/1",
            Self::SceneOrder => "motionwright.assistant-scene-order-proposal/1",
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

    fn fields(self) -> [&'static str; 4] {
        match self {
            Self::Objects => ["schema", "source", "rationale", "edits"],
            Self::Objective => ["schema", "source", "rationale", "objective"],
            Self::NewScene => ["schema", "source", "rationale", "name"],
            Self::SceneOrder => ["schema", "source", "rationale", "scene_ids"],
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
        Ok(Self {
            kind,
            source,
            scope_node_ids: string_list(request.get("scope")),
            scene_objective,
            scene_ids: string_list(request.get("scenes")),
        })
    }

    /// From the published project context, for proposals without a request.
    pub fn from_context(
        context: &ProjectContext,
        kind: ProposalKind,
        scene_id: Option<&str>,
    ) -> Result<Self> {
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
    let proposal = match raw {
        Value::String(text) => {
            if text.len() > MAX_PROPOSAL_BYTES {
                return Err(BridgeError::new(
                    ErrorCode::TooLarge,
                    "The proposal exceeds 128 KiB.",
                ));
            }
            serde_json::from_str::<Value>(text)
                .map_err(|_| BridgeError::invalid("Use a complete proposal in valid JSON."))?
        }
        other => other.clone(),
    };
    let size = serde_json::to_vec(&proposal)
        .map(|bytes| bytes.len())
        .unwrap_or(usize::MAX);
    if size > MAX_PROPOSAL_BYTES {
        return Err(BridgeError::new(
            ErrorCode::TooLarge,
            "The proposal exceeds 128 KiB.",
        ));
    }
    let kind = target.kind;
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
    if target
        .source
        .iter()
        .any(|(key, value)| source.get(key) != Some(value))
    {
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
