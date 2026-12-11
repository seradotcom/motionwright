//! Shared fixtures: the Studio's own readers run the same files.

use motionwright_agent_bridge::proposal::{Target, validate};
use serde_json::Value;
use std::path::Path;

#[test]
fn shared_proposal_fixtures_match_the_studio_rules() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/proposals");
    let mut checked = 0;
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let case: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let name = path.file_stem().unwrap().to_string_lossy().into_owned();
        let target = Target::from_request(&case["request"]).unwrap();
        let outcome = validate(&case["proposal"], &target);
        match case["expect"].as_str().unwrap() {
            "valid" => assert!(outcome.is_ok(), "{name}: {:?}", outcome.err()),
            "SCHEMA" => assert!(outcome.is_err(), "{name} should fail on its schema"),
            expected => {
                let error = outcome.expect_err(&name);
                assert!(
                    error.message.contains(expected),
                    "{name}: {:?} does not contain {expected:?}",
                    error.message
                );
            }
        }
        checked += 1;
    }
    assert!(checked >= 18);
}

#[test]
fn a_proposal_given_as_a_json_string_is_read_the_same_way() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/proposals");
    let case: Value =
        serde_json::from_slice(&std::fs::read(dir.join("objects-valid.json")).unwrap()).unwrap();
    let target = Target::from_request(&case["request"]).unwrap();
    let text = Value::String(case["proposal"].to_string());
    let (_, valid) = validate(&text, &target).unwrap();
    assert_eq!(valid.edit_count, 2);
}

#[test]
fn oversized_proposals_are_refused_before_parsing() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/proposals");
    let case: Value =
        serde_json::from_slice(&std::fs::read(dir.join("objects-valid.json")).unwrap()).unwrap();
    let target = Target::from_request(&case["request"]).unwrap();
    let huge = Value::String(" ".repeat(129 * 1024));
    let error = validate(&huge, &target).unwrap_err();
    assert_eq!(error.code, motionwright_agent_bridge::ErrorCode::TooLarge);
}
