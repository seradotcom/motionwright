use motionwright_agent_bridge::contract::contract;
use motionwright_agent_bridge::proposal::{ProposalKind, Target, validate};
use motionwright_agent_bridge::scene_code::{GUIDE, describe, summary, warnings};
use motionwright_agent_bridge::{ErrorCode, MAX_PROPOSAL_BYTES, MAX_SCENE_CODE_BYTES};
use motionwright_domain::*;
use serde_json::{Value, json};

fn case(name: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("fixtures/proposals")
        .join(format!("{name}.json"));
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

#[test]
fn the_example_in_the_contract_is_a_valid_proposal() {
    let contract = contract(ProposalKind::SceneCode);
    assert_eq!(contract["guide"], GUIDE);
    assert_eq!(contract["limits"]["max_bytes"], MAX_SCENE_CODE_BYTES);
    let mut request = case("scene-code-valid")["request"].clone();
    request["scenes"][0]["code"]["files"][0]["text"] = json!("const turns = 2;");
    let mut proposal = contract["example"].clone();
    proposal["source"] = request["source"].clone();
    proposal["scenes"][1]["scene_id"] = request["scenes"][0]["id"].clone();
    let target = Target::from_request(&request).unwrap();
    let (_, valid) = validate(&proposal, &target).unwrap();
    assert_eq!(valid.edit_count, 2);
}

#[test]
fn code_may_be_larger_than_other_proposals() {
    let mut large = case("scene-code-valid");
    large["proposal"]["scenes"][2]["code"]["files"][0]["text"] =
        json!("x".repeat(MAX_PROPOSAL_BYTES * 2));
    let target = Target::from_request(&large["request"]).unwrap();
    validate(&large["proposal"], &target).unwrap();
    let text = Value::String(" ".repeat(MAX_SCENE_CODE_BYTES + 1));
    assert_eq!(
        validate(&text, &target).unwrap_err().code,
        ErrorCode::TooLarge
    );
}

#[test]
fn an_agent_reads_the_code_with_what_the_person_changed_on_it() {
    let source: FreeSceneSource = serde_json::from_value(json!({
        "entry": "index.html",
        "files": [{ "path": "index.html", "text": "<h1 id=title>Hi</h1>" }],
    }))
    .unwrap();
    let free = FreeScene {
        scene_id: uuid::Uuid::new_v4(),
        current: FreeSceneVersion {
            number: 4,
            author: FreeSceneAuthor::Person,
            note: "Bigger".into(),
            source: source.clone(),
        },
        previous: Vec::new(),
        values: Default::default(),
        adjustments: vec![FreeSceneAdjustment {
            target: FreeSceneTarget::Element {
                selector: "#title".into(),
            },
            label: "Title".into(),
            property: "x".into(),
            value: FreeSceneValue::Number(24.0),
        }],
    };
    let code = describe(&free);
    assert_eq!(code["version"], 4);
    assert_eq!(code["adjustments"][0]["property"], "x");
    assert_eq!(code["files"][0]["text"], "<h1 id=title>Hi</h1>");
    let short = summary(&code);
    assert_eq!(
        short["files"],
        json!([{ "path": "index.html", "bytes": 20 }])
    );
    assert_eq!(short["version"], 4);
}

#[test]
fn code_that_would_not_show_in_the_film_is_pointed_out() {
    let scenes = json!([{ "code": {
        "files": [{ "path": "index.html", "text": "<script src=\"https://cdn.example/gsap.js\"></script><script>gsap.to('h1', {})</script>" }],
        "edits": [{ "path": "scene.js", "find": "a", "replace": "setInterval(tick, 16)" }],
    } }]);
    let found = warnings(Some(&scenes));
    assert_eq!(found.len(), 3, "{found:?}");
    assert!(found[0].contains("GSAP"));
    assert!(found[1].contains("network"));
    assert!(found[2].contains("setInterval does not follow"));
    assert!(warnings(contract(ProposalKind::SceneCode)["example"].get("scenes")).is_empty());
}
