//! The proposal contracts, as agents see them through `get_proposal_contract`.
//! No project data appears here.

use crate::proposal::ProposalKind;
use serde_json::{Value, json};

fn source_schema(scene_bound: bool) -> Value {
    let mut properties = json!({
        "project_id": { "type": "string" },
        "generation": { "type": "string" },
        "branch_id": { "type": "string" },
        "revision": { "type": "integer", "minimum": 0 },
    });
    let mut required = vec!["project_id", "generation", "branch_id", "revision"];
    if scene_bound {
        properties["scene_id"] = json!({ "type": "string" });
        required.push("scene_id");
    }
    json!({ "type": "object", "additionalProperties": false, "properties": properties, "required": required })
}

fn example_source(scene_bound: bool) -> Value {
    let mut source = json!({
        "project_id": "<from the request or project context>",
        "generation": "<same>",
        "branch_id": "<same>",
        "revision": 12,
    });
    if scene_bound {
        source["scene_id"] = json!("<the scene you edit>");
    }
    source
}

const REASON: &str = "A plain reason the person will read, 1–4000 UTF-8 bytes.";

pub fn contract(kind: ProposalKind) -> Value {
    let scene_bound = kind.scene_bound();
    let (specific, example, rules): (Value, Value, Vec<&str>) = match kind {
        ProposalKind::Objects => (
            json!({ "edits": {
                "type": "array", "minItems": 1, "maxItems": 128,
                "items": { "oneOf": [
                    { "type": "object", "additionalProperties": false, "required": ["kind", "node_id", "text"],
                      "properties": { "kind": { "const": "text" }, "node_id": { "type": "string" }, "text": { "type": "string", "maxLength": 8000 } } },
                    { "type": "object", "additionalProperties": false, "required": ["kind", "node_id", "transform"],
                      "properties": { "kind": { "const": "transform" }, "node_id": { "type": "string" }, "transform": {
                        "type": "object", "additionalProperties": false,
                        "required": ["x", "y", "width", "height", "rotation_deg", "opacity"],
                        "properties": {
                          "x": { "type": "number" }, "y": { "type": "number" },
                          "width": { "type": "number", "exclusiveMinimum": 0 }, "height": { "type": "number", "exclusiveMinimum": 0 },
                          "rotation_deg": { "type": "number" }, "opacity": { "type": "number", "minimum": 0, "maximum": 1 } } } } }
                ] } } }),
            json!({ "edits": [
                { "kind": "text", "node_id": "<object id in scope>", "text": "Faster renders, same quality" },
                { "kind": "transform", "node_id": "<object id in scope>", "transform": { "x": 120, "y": 80, "width": 640, "height": 120, "rotation_deg": 0, "opacity": 1 } }
            ] }),
            vec![
                "Edit only objects listed in the request scope, or in the scene you name in source.",
                "One text edit and one transform edit per object at most.",
                "Text and transform go in separate edits. A transform has all six fields.",
            ],
        ),
        ProposalKind::Objective => (
            json!({ "objective": { "type": "string", "minLength": 1, "description": "1–4000 UTF-8 bytes" } }),
            json!({ "objective": "Show that one click replaces three manual steps." }),
            vec!["The new objective must differ from the saved one."],
        ),
        ProposalKind::NewScene => (
            json!({ "name": { "type": "string", "minLength": 1, "description": "1–160 UTF-8 bytes on one line" } }),
            json!({ "name": "Closing call to action" }),
            vec!["The person reviews it, and the blank scene is added at the end of the project."],
        ),
        ProposalKind::SceneOrder => (
            json!({ "scene_ids": { "type": "array", "items": { "type": "string" }, "uniqueItems": true } }),
            json!({ "scene_ids": ["<every saved scene id once, in the new order>"] }),
            vec![
                "List every saved scene ID exactly once.",
                "The order must differ from the saved cut.",
            ],
        ),
    };
    let mut properties = json!({
        "schema": { "const": kind.proposal_schema() },
        "source": source_schema(scene_bound),
        "rationale": { "type": "string", "minLength": 1, "description": REASON },
    });
    let mut required = vec![
        "schema".to_owned(),
        "source".to_owned(),
        "rationale".to_owned(),
    ];
    for (key, value) in specific.as_object().expect("object") {
        properties[key] = value.clone();
        required.push(key.clone());
    }
    let mut example_value = json!({
        "schema": kind.proposal_schema(),
        "source": example_source(scene_bound),
        "rationale": "Tightens the headline so it reads in under two seconds.",
    });
    for (key, value) in example.as_object().expect("object") {
        example_value[key] = value.clone();
    }
    let mut all_rules = vec![
        "Copy source exactly from the request, or from get_project_context when you work without a request.",
        "Answer with this object only. Unknown fields are refused.",
        "Your proposal waits for the person's review in Motionwright. You cannot apply it.",
    ];
    all_rules.extend(rules);
    json!({
        "kind": kind.id(),
        "schema": kind.proposal_schema(),
        "json_schema": {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "type": "object",
            "additionalProperties": false,
            "properties": properties,
            "required": required,
        },
        "limits": { "max_bytes": crate::MAX_PROPOSAL_BYTES, "max_edits": 128, "max_text_chars": 8000 },
        "rules": all_rules,
        "example": example_value,
    })
}
