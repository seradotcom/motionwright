//! The proposal contracts, as agents see them through `get_proposal_contract`.
//! No project data appears here.

use crate::proposal::ProposalKind;
use serde_json::{Value, json};

fn source_schema(kind: ProposalKind) -> Value {
    let scene_bound = kind.scene_bound();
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
    if kind == ProposalKind::Board {
        properties["board_revision"] = json!({ "type": "integer", "minimum": 0 });
        required.push("board_revision");
    }
    json!({ "type": "object", "additionalProperties": false, "properties": properties, "required": required })
}

fn example_source(kind: ProposalKind) -> Value {
    let scene_bound = kind.scene_bound();
    let mut source = json!({
        "project_id": "<from the request or project context>",
        "generation": "<same>",
        "branch_id": "<same>",
        "revision": 12,
    });
    if scene_bound {
        source["scene_id"] = json!("<the scene you edit>");
    }
    if kind == ProposalKind::Board {
        source["board_revision"] = json!(4);
    }
    source
}

const REASON: &str = "A plain reason the person will read, 1–4000 UTF-8 bytes.";

pub fn contract(kind: ProposalKind) -> Value {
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
        ProposalKind::Board => {
            let frame_name = json!({ "type": "string", "description": "A frame id from the request, or the ref of a frame an earlier op adds" });
            let existing =
                json!({ "type": "string", "description": "An id from the request; never a ref" });
            (
                json!({ "ops": {
                    "type": "array", "minItems": 0, "maxItems": crate::proposal::MAX_BOARD_OPS,
                    "items": { "oneOf": [
                        { "type": "object", "additionalProperties": false, "required": ["op", "ref", "name"],
                          "properties": { "op": { "const": "add_frame" }, "ref": { "type": "string", "minLength": 1, "maxLength": 64 },
                            "name": { "type": "string", "minLength": 1, "maxLength": 160 }, "after": frame_name } },
                        { "type": "object", "additionalProperties": false, "required": ["op", "ref", "kind", "text"],
                          "properties": { "op": { "const": "add_item" }, "ref": { "type": "string", "minLength": 1, "maxLength": 64 },
                            "kind": { "enum": ["note", "text", "beat"] }, "text": { "type": "string", "minLength": 1, "maxLength": 4000 },
                            "detail": { "type": "string", "maxLength": 4000, "description": "Beats only" }, "parent": frame_name } },
                        { "type": "object", "additionalProperties": false, "required": ["op", "from", "to", "kind", "label"],
                          "properties": { "op": { "const": "add_arrow" }, "from": frame_name, "to": frame_name,
                            "kind": { "enum": ["then", "same_scene", "alternative"] }, "label": { "type": "string", "maxLength": 160 } } },
                        { "type": "object", "additionalProperties": false, "required": ["op", "id", "text"],
                          "properties": { "op": { "const": "set_text" }, "id": existing,
                            "text": { "type": "string", "minLength": 1, "maxLength": 4000, "description": "A frame's name is one line of up to 160 characters" },
                            "detail": { "type": "string", "maxLength": 4000, "description": "Beats only" } } },
                        { "type": "object", "additionalProperties": false, "required": ["op", "id", "frame"],
                          "properties": { "op": { "const": "move_to_frame" }, "id": existing,
                            "frame": { "oneOf": [frame_name, { "type": "null" }], "description": "null takes the card out of its frame" } } },
                        { "type": "object", "additionalProperties": false, "required": ["op", "id"],
                          "properties": { "op": { "const": "set_arrow" }, "id": existing,
                            "kind": { "enum": ["then", "same_scene", "alternative"] }, "label": { "type": "string", "maxLength": 160 } } },
                        { "type": "object", "additionalProperties": false, "required": ["op", "id"],
                          "properties": { "op": { "const": "remove_item" }, "id": existing } },
                        { "type": "object", "additionalProperties": false, "required": ["op", "id"],
                          "properties": { "op": { "const": "remove_arrow" }, "id": existing } }
                    ] } } }),
                json!({ "ops": [
                    { "op": "add_frame", "ref": "f1", "name": "The problem", "after": "<a frame id from the request>" },
                    { "op": "add_item", "ref": "n1", "kind": "note", "text": "Open on the cluttered desk.", "parent": "f1" },
                    { "op": "add_item", "ref": "b1", "kind": "beat", "text": "Name the pain", "detail": "Three tools, one task.", "parent": "f1" },
                    { "op": "add_arrow", "from": "<a frame id from the request>", "to": "f1", "kind": "then", "label": "" },
                    { "op": "set_text", "id": "<a note id from the request>", "text": "Slow push in, room tone only" },
                    { "op": "move_to_frame", "id": "<a card id from the request>", "frame": "f1" }
                ] }),
                vec![
                    "Board proposals add, edit, move and remove draft frames, notes, text, beats and arrows on the person's planning board. They answer a request sent from the Board: pass its request_id.",
                    "If the person only asked a question, or nothing on the board should change, return no ops and put your answer in rationale, as plain text. You cannot change the film's scenes from here. If they ask for that, say so in your answer.",
                    "They are placed on the person's Board and the person can undo them. Removing anything, replacing text the person wrote, touching a frame linked to a scene of the film, or changing more than 3 existing frames waits for the person's review. Nothing in the film's scenes changes.",
                    "Edits name ids from the request. A frame linked to a scene cannot be removed, frames and arrows are not moved, and media keeps the words the person gave it.",
                    "Never choose ids or positions. Give each new frame or card a ref; Motionwright creates the ids and places everything.",
                    "Name only ids that came in the request, or refs that an earlier op adds. Arrows and parents name frames.",
                    "Two frames are joined by one arrow at most, counting the arrows already on the board.",
                    "Media with described: false has no description yet. Do not infer what it shows from its file name.",
                    "Text is shown as plain text: markdown, links and HTML are not rendered.",
                ],
            )
        }
    };
    let mut properties = json!({
        "schema": { "const": kind.proposal_schema() },
        "source": source_schema(kind),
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
        "source": example_source(kind),
        "rationale": "Tightens the headline so it reads in under two seconds.",
    });
    for (key, value) in example.as_object().expect("object") {
        example_value[key] = value.clone();
    }
    let mut all_rules = vec![
        "Copy source exactly from the request, or from get_project_context when you work without a request.",
        "Answer with this object only. Unknown fields are refused.",
    ];
    if kind != ProposalKind::Board {
        all_rules.push(
            "Your proposal waits for the person's review in Motionwright. You cannot apply it.",
        );
    }
    all_rules.extend(rules);
    let limits = if kind == ProposalKind::Board {
        json!({ "max_bytes": crate::MAX_PROPOSAL_BYTES, "max_ops": crate::proposal::MAX_BOARD_OPS, "max_text_chars": 4000 })
    } else {
        json!({ "max_bytes": crate::MAX_PROPOSAL_BYTES, "max_edits": 128, "max_text_chars": 8000 })
    };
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
        "limits": limits,
        "rules": all_rules,
        "example": example_value,
    })
}
