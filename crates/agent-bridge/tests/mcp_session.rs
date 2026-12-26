//! End-to-end sessions against the real `motionwright-mcp` binary.

use motionwright_agent_bridge::Bridge;
use motionwright_agent_bridge::look::{
    FrameAccess, LookAnswer, LookState, Picture, SceneLook, SceneRef,
};
use motionwright_agent_bridge::proposal::ProposalKind;
use motionwright_agent_bridge::store::{
    ContextNode, ContextScene, ProjectContext, ProjectSource, ProposalStatus, ReadScope,
    RequestState, ReviewState, SharedRequest,
};
use serde_json::{Map, Value, json};
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use uuid::Uuid;

const PROJECT: &str = "0190f5a4-6c1e-7a00-8000-000000000001";
const GENERATION: &str = "0190f5a4-6c1e-7a00-8000-0000000000aa";

fn fixture(name: &str) -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("fixtures/proposals")
        .join(format!("{name}.json"));
    serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
}

fn project_id() -> Uuid {
    Uuid::parse_str(PROJECT).unwrap()
}

fn context(revision: u64) -> ProjectContext {
    let node = |id: &str| ContextNode {
        id: id.into(),
        fields: Map::from_iter([("name".to_owned(), json!(id))]),
    };
    ProjectContext {
        source: ProjectSource {
            project_id: project_id(),
            generation: Uuid::parse_str(GENERATION).unwrap(),
            branch_id: "main".into(),
            revision,
        },
        title: "Launch film".into(),
        published_at_ms: 1,
        scenes: vec![
            ContextScene {
                id: "scene-open".into(),
                name: "Opening".into(),
                objective: "Hook the viewer".into(),
                nodes: vec![node("title"), node("logo")],
                ..Default::default()
            },
            ContextScene {
                id: "scene-close".into(),
                name: "Close".into(),
                objective: "Ask".into(),
                ..Default::default()
            },
        ],
        film: None,
        brand_profile: None,
        assets: vec![],
    }
}

struct Setup {
    dir: tempfile::TempDir,
    bridge: Bridge,
    key: String,
    request_id: Uuid,
}

fn setup(scope: ReadScope) -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let bridge = Bridge::new(dir.path().join("agent-bridge"));
    bridge.set_enabled(true).unwrap();
    let key = bridge.create_connection("Codex", scope, false).unwrap().key;
    let request_id = Uuid::new_v4();
    bridge
        .publish_request(&SharedRequest {
            request_id,
            project_id: project_id(),
            kind: ProposalKind::Objects,
            intention: "Tighten the headline".into(),
            created_at_ms: 10,
            state: RequestState::Open,
            request: fixture("objects-valid")["request"].clone(),
            for_connection: None,
        })
        .unwrap();
    bridge.publish_context(&context(7)).unwrap();
    Setup {
        dir,
        bridge,
        key,
        request_id,
    }
}

/// Sends every message, closes stdin and returns the replies in order.
fn session(setup: &Setup, key: Option<&str>, messages: &[Value]) -> Vec<Value> {
    let mut child = Command::new(env!("CARGO_BIN_EXE_motionwright-mcp"))
        .env("MOTIONWRIGHT_BRIDGE_DIR", setup.bridge.root())
        .env_remove("MOTIONWRIGHT_CONNECTION")
        .envs(key.map(|key| ("MOTIONWRIGHT_CONNECTION", key)))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    {
        let mut stdin = child.stdin.take().unwrap();
        for message in messages {
            writeln!(stdin, "{message}").unwrap();
        }
    }
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn call(id: u64, name: &str, arguments: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": { "name": name, "arguments": arguments } })
}

fn content(reply: &Value) -> &Value {
    &reply["result"]["structuredContent"]
}

fn error_code(reply: &Value) -> &str {
    assert_eq!(reply["result"]["isError"], true, "{reply}");
    content(reply)["error"]["code"].as_str().unwrap()
}

#[test]
fn an_agent_reads_a_shared_request_and_leaves_a_proposal_for_review() {
    let setup = setup(ReadScope::WholeProject);
    let proposal = fixture("objects-valid")["proposal"].clone();
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "test", "version": "1" } } }),
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
            call(3, "list_requests", json!({})),
            call(4, "get_request", json!({ "request_id": setup.request_id })),
            call(5, "get_proposal_contract", json!({ "kind": "objects" })),
            call(
                6,
                "submit_proposal",
                json!({ "request_id": setup.request_id, "proposal": proposal, "summary": "Shorter\nheadline" }),
            ),
        ],
    );
    assert_eq!(replies.len(), 6, "the notification gets no reply");
    assert_eq!(replies[0]["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(replies[0]["result"]["serverInfo"]["name"], "motionwright");
    let names: Vec<&str> = replies[1]["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(names.len(), 10);
    for forbidden in ["apply", "create", "write", "delete"] {
        assert!(
            !names.iter().any(|name| name.contains(forbidden)),
            "{name:?} offers {forbidden}",
            name = names
        );
    }
    assert_eq!(
        content(&replies[2])["requests"][0]["request_id"],
        setup.request_id.to_string()
    );
    assert_eq!(
        content(&replies[3])["request"]["schema"],
        "motionwright.assistant-request/1"
    );
    assert_eq!(
        content(&replies[4])["schema"],
        "motionwright.assistant-proposal/1"
    );
    let submitted = content(&replies[5]);
    assert_eq!(submitted["state"], "waiting_for_review", "{submitted}");
    let proposal_id = submitted["proposal_id"].as_str().unwrap().to_owned();

    let inbox = setup.bridge.inbox(Some(project_id())).unwrap();
    assert_eq!(inbox.len(), 1);
    assert_eq!(inbox[0].client, "Codex");
    assert_eq!(
        inbox[0].summary, "Shorter headline",
        "control characters never reach the inbox"
    );
    assert_eq!(inbox[0].request_id, Some(setup.request_id));

    // The Studio declines it; the agent sees that, and can no longer withdraw.
    setup
        .bridge
        .set_status(&ProposalStatus {
            proposal_id: inbox[0].proposal_id,
            state: ReviewState::Declined,
            updated_at_ms: 20,
            note: Some("Keep the old title".into()),
            applied_revision: None,
        })
        .unwrap();
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            call(
                1,
                "get_proposal_status",
                json!({ "proposal_id": proposal_id }),
            ),
            call(
                2,
                "withdraw_proposal",
                json!({ "proposal_id": proposal_id }),
            ),
        ],
    );
    assert_eq!(content(&replies[0])["state"], "declined");
    assert_eq!(content(&replies[0])["note"], "Keep the old title");
    assert_eq!(error_code(&replies[1]), "not_allowed");

    let activity = setup.bridge.activity(50).unwrap();
    assert!(
        activity
            .iter()
            .any(|entry| entry.action == "submit_proposal"
                && entry.client.as_deref() == Some("Codex"))
    );
}

#[test]
fn modern_clients_discover_the_server_and_unknown_versions_are_named() {
    let setup = setup(ReadScope::WholeProject);
    let meta = |version: &str| json!({ "io.modelcontextprotocol/protocolVersion": version });
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            json!({ "jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": { "_meta": meta("2026-07-28") } }),
            json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "_meta": meta("2026-07-28"), "name": "list_projects", "arguments": {} } }),
            json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list", "params": { "_meta": meta("1900-01-01") } }),
            json!({ "jsonrpc": "2.0", "id": 4, "method": "resources/list" }),
            json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": { "name": "apply_proposal", "arguments": {} } }),
        ],
    );
    assert_eq!(replies[0]["result"]["resultType"], "complete");
    assert!(
        replies[0]["result"]["supportedVersions"]
            .as_array()
            .unwrap()
            .contains(&json!("2026-07-28"))
    );
    assert_eq!(content(&replies[1])["projects"][0]["title"], "Launch film");
    assert_eq!(replies[2]["error"]["code"], -32022);
    assert_eq!(replies[2]["error"]["data"]["requested"], "1900-01-01");
    assert_eq!(replies[3]["error"]["code"], -32601);
    assert_eq!(replies[4]["error"]["code"], -32602);
}

#[test]
fn a_proposal_for_an_older_revision_is_refused_with_the_current_source() {
    let setup = setup(ReadScope::WholeProject);
    setup.bridge.publish_context(&context(8)).unwrap();
    let replies = session(
        &setup,
        Some(&setup.key),
        &[call(
            1,
            "submit_proposal",
            json!({ "request_id": setup.request_id, "proposal": fixture("objects-valid")["proposal"], "summary": "x" }),
        )],
    );
    assert_eq!(error_code(&replies[0]), "stale_source");
    assert_eq!(
        content(&replies[0])["error"]["details"]["current_source"]["revision"],
        8
    );
    assert!(setup.bridge.inbox(None).unwrap().is_empty());
}

#[test]
fn whole_project_access_can_propose_without_a_request_and_sees_staleness_later() {
    let setup = setup(ReadScope::WholeProject);
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            call(
                1,
                "get_project_context",
                json!({ "project_id": PROJECT, "include": ["scenes"] }),
            ),
            call(
                2,
                "submit_proposal",
                json!({ "proposal": fixture("order-valid")["proposal"], "summary": "Open on the ask" }),
            ),
            call(
                3,
                "submit_proposal",
                json!({ "proposal": fixture("objects-out-of-scope")["proposal"], "summary": "x" }),
            ),
        ],
    );
    let context = content(&replies[0]);
    assert_eq!(context["source"]["revision"], 7);
    assert!(
        context["scenes"][0].get("nodes").is_none(),
        "objects only when asked for"
    );
    let proposal_id = content(&replies[1])["proposal_id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(error_code(&replies[2]), "invalid_proposal");

    setup
        .bridge
        .publish_context(&context_with_revision(9))
        .unwrap();
    let replies = session(
        &setup,
        Some(&setup.key),
        &[call(
            1,
            "get_proposal_status",
            json!({ "proposal_id": proposal_id }),
        )],
    );
    assert_eq!(content(&replies[0])["state"], "stale");
}

fn context_with_revision(revision: u64) -> ProjectContext {
    context(revision)
}

#[test]
fn attached_items_access_cannot_read_the_project_or_propose_without_a_request() {
    let setup = setup(ReadScope::AttachedItems);
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            call(1, "get_project_context", json!({ "project_id": PROJECT })),
            call(
                2,
                "submit_proposal",
                json!({ "proposal": fixture("order-valid")["proposal"], "summary": "x" }),
            ),
            call(3, "list_projects", json!({})),
        ],
    );
    assert_eq!(error_code(&replies[0]), "not_allowed");
    assert_eq!(error_code(&replies[1]), "not_allowed");
    assert_eq!(
        content(&replies[2])["projects"][0]["title"],
        Value::Null,
        "no project content without Whole project"
    );
}

#[test]
fn revoked_connections_and_a_switched_off_server_are_refused() {
    let setup = setup(ReadScope::WholeProject);
    let replies = session(
        &setup,
        Some("mwc_wrong"),
        &[
            call(1, "list_requests", json!({})),
            call(2, "get_studio_info", json!({})),
        ],
    );
    assert_eq!(error_code(&replies[0]), "not_connected");
    assert_eq!(content(&replies[1])["connection"], Value::Null);
    assert!(
        content(&replies[1])["setup"]["hint"]
            .as_str()
            .unwrap()
            .contains("Access for agents")
    );

    let id = setup.bridge.connections().unwrap()[0].id;
    setup.bridge.revoke_connection(id).unwrap();
    let replies = session(
        &setup,
        Some(&setup.key),
        &[call(1, "list_requests", json!({}))],
    );
    assert_eq!(error_code(&replies[0]), "not_connected");

    setup.bridge.set_enabled(false).unwrap();
    let replies = session(&setup, None, &[call(1, "list_requests", json!({}))]);
    assert_eq!(error_code(&replies[0]), "server_off");
}

#[test]
fn stray_files_in_the_bridge_folder_are_ignored() {
    let setup = setup(ReadScope::WholeProject);
    let inbox = setup.bridge.root().join("inbox").join(PROJECT);
    std::fs::create_dir_all(&inbox).unwrap();
    std::fs::write(inbox.join("..%2F..%2Fescape.json"), "{}").unwrap();
    std::fs::write(inbox.join(format!("{}.json", Uuid::new_v4())), "not json").unwrap();
    assert!(setup.bridge.inbox(None).unwrap().is_empty());
    assert!(setup.dir.path().join("agent-bridge").exists());
}

#[test]
fn two_agents_submitting_at_once_both_reach_the_inbox() {
    let setup = setup(ReadScope::WholeProject);
    let second = setup
        .bridge
        .create_connection("opencode", ReadScope::WholeProject, false)
        .unwrap()
        .key;
    let proposal = fixture("objects-valid")["proposal"].clone();
    std::thread::scope(|scope| {
        for key in [&setup.key, &second] {
            let setup = &setup;
            let proposal = proposal.clone();
            scope.spawn(move || {
                let replies = session(
                    setup,
                    Some(key),
                    &(0..5)
                        .map(|id| call(id, "submit_proposal", json!({ "request_id": setup.request_id, "proposal": proposal, "summary": "x" })))
                        .collect::<Vec<_>>(),
                );
                assert!(replies.iter().all(|reply| reply["result"]["isError"] == false));
            });
        }
    });
    assert_eq!(setup.bridge.inbox(None).unwrap().len(), 10);
    assert_eq!(setup.bridge.activity(100).unwrap().len(), 10);
}

#[test]
fn answered_and_outdated_requests_close_and_contexts_can_be_forgotten() {
    let setup = setup(ReadScope::WholeProject);
    assert!(setup.bridge.whole_project_readers().unwrap());
    assert_eq!(
        setup.bridge.close_requests_not_at(project_id(), 7).unwrap(),
        0
    );
    assert_eq!(
        setup.bridge.close_requests_not_at(project_id(), 8).unwrap(),
        1
    );
    let replies = session(
        &setup,
        Some(&setup.key),
        &[call(1, "list_requests", json!({}))],
    );
    assert_eq!(
        content(&replies[0])["requests"].as_array().unwrap().len(),
        0,
        "closed requests are not offered"
    );

    let id = setup.bridge.connections().unwrap()[0].id;
    setup
        .bridge
        .update_connection_access(id, ReadScope::AttachedItems, false)
        .unwrap();
    assert!(!setup.bridge.whole_project_readers().unwrap());
    setup.bridge.clear_contexts().unwrap();
    assert!(setup.bridge.context(project_id()).unwrap().is_none());
}

#[test]
fn a_request_addressed_to_one_connection_is_invisible_to_the_others() {
    let setup = setup(ReadScope::AttachedItems);
    let first = setup.bridge.connections().unwrap()[0].id;
    let second = setup
        .bridge
        .create_connection("opencode", ReadScope::AttachedItems, false)
        .unwrap()
        .key;
    let addressed = Uuid::new_v4();
    setup
        .bridge
        .publish_request(&SharedRequest {
            request_id: addressed,
            project_id: project_id(),
            kind: ProposalKind::Objects,
            intention: "Only for Codex".into(),
            created_at_ms: 20,
            state: RequestState::Open,
            request: fixture("objects-valid")["request"].clone(),
            for_connection: Some(first),
        })
        .unwrap();
    let ids = |replies: &[Value]| -> Vec<String> {
        content(&replies[0])["requests"]
            .as_array()
            .unwrap()
            .iter()
            .map(|request| request["request_id"].as_str().unwrap().to_owned())
            .collect()
    };
    let mine = session(
        &setup,
        Some(&setup.key),
        &[call(1, "list_requests", json!({}))],
    );
    assert!(ids(&mine).contains(&addressed.to_string()));
    assert!(ids(&mine).contains(&setup.request_id.to_string()));
    let theirs = session(
        &setup,
        Some(&second),
        &[
            call(1, "list_requests", json!({})),
            call(2, "get_request", json!({ "request_id": addressed })),
            call(
                3,
                "submit_proposal",
                json!({ "request_id": addressed, "proposal": fixture("objects-valid")["proposal"], "summary": "x" }),
            ),
        ],
    );
    // A request written before addressing existed stays visible to everyone.
    assert_eq!(ids(&theirs), vec![setup.request_id.to_string()]);
    assert_eq!(error_code(&theirs[1]), "not_found");
    assert_eq!(error_code(&theirs[2]), "not_found");
}

#[test]
fn the_model_an_agent_reports_is_kept_as_one_short_line_and_first_contact_is_recorded() {
    let setup = setup(ReadScope::WholeProject);
    let long = format!("  Model\n{}  ", "x".repeat(200));
    session(
        &setup,
        Some(&setup.key),
        &[
            call(1, "get_studio_info", json!({})),
            call(2, "get_studio_info", json!({ "model": long })),
            call(3, "list_requests", json!({ "model": "   " })),
        ],
    );
    let activity = setup.bridge.activity(10).unwrap();
    assert_eq!(activity.len(), 3, "get_studio_info counts as contact");
    let connection = setup.bridge.connections().unwrap()[0].id;
    assert!(
        activity
            .iter()
            .all(|entry| entry.connection_id == Some(connection))
    );
    assert_eq!(activity[0].model, None);
    let model = activity[1].model.clone().unwrap();
    assert!(model.starts_with("Model x"));
    assert_eq!(model.chars().count(), 80);
    assert_eq!(activity[2].model, None);
    // Without a key nothing is recorded for get_studio_info.
    session(&setup, None, &[call(1, "get_studio_info", json!({}))]);
    assert_eq!(setup.bridge.activity(10).unwrap().len(), 3);
}

fn publish_board_request(setup: &Setup) -> Uuid {
    let request_id = Uuid::new_v4();
    setup
        .bridge
        .publish_request(&SharedRequest {
            request_id,
            project_id: project_id(),
            kind: ProposalKind::Board,
            intention: "Plan the middle of the film".into(),
            created_at_ms: 20,
            state: RequestState::Open,
            request: fixture("board-valid")["request"].clone(),
            for_connection: None,
        })
        .unwrap();
    request_id
}

#[test]
fn a_board_proposal_answers_a_board_request_and_outlives_a_new_project_revision() {
    let setup = setup(ReadScope::WholeProject);
    let request_id = publish_board_request(&setup);
    // The person edits a scene while the agent thinks: the board request stays open.
    setup.bridge.publish_context(&context(8)).unwrap();
    assert_eq!(
        setup.bridge.close_requests_not_at(project_id(), 8).unwrap(),
        1,
        "only the objects request closes"
    );
    let proposal = fixture("board-valid")["proposal"].clone();
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            call(1, "get_request", json!({ "request_id": request_id })),
            call(2, "get_proposal_contract", json!({ "kind": "board" })),
            call(
                3,
                "submit_proposal",
                json!({ "request_id": request_id, "proposal": proposal, "summary": "Middle of the film" }),
            ),
        ],
    );
    let untrusted = content(&replies[0])["untrusted_fields"].as_array().unwrap();
    assert!(untrusted.contains(&json!("request.board")));
    let contract = content(&replies[1]);
    assert_eq!(
        contract["schema"],
        "motionwright.assistant-board-proposal/1"
    );
    assert_eq!(contract["limits"]["max_ops"], 64);
    assert!(
        contract["json_schema"]["properties"]["source"]["required"]
            .as_array()
            .unwrap()
            .contains(&json!("board_revision"))
    );
    let submitted = content(&replies[2]);
    assert_eq!(submitted["state"], "waiting_for_review", "{submitted}");
    assert_eq!(submitted["edits"], 10);
    assert!(submitted["note"].as_str().unwrap().contains("Board"));
    let inbox = setup.bridge.inbox(Some(project_id())).unwrap();
    assert_eq!(inbox.len(), 1);
    assert_eq!(inbox[0].kind, ProposalKind::Board);

    let status = session(
        &setup,
        Some(&setup.key),
        &[call(
            1,
            "get_proposal_status",
            json!({ "proposal_id": submitted["proposal_id"] }),
        )],
    );
    assert_eq!(
        content(&status[0])["state"],
        "waiting_for_review",
        "a newer project revision does not make a board turn out of date"
    );
}

#[test]
fn a_board_proposal_without_a_request_or_with_a_later_op_is_refused() {
    let setup = setup(ReadScope::WholeProject);
    let request_id = publish_board_request(&setup);
    let mut later = fixture("board-later-op")["proposal"].clone();
    later["source"]["revision"] = json!(7);
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            call(
                1,
                "submit_proposal",
                json!({ "proposal": fixture("board-valid")["proposal"], "summary": "No request" }),
            ),
            call(
                2,
                "submit_proposal",
                json!({ "request_id": request_id, "proposal": later, "summary": "Edit" }),
            ),
            call(
                3,
                "submit_proposal",
                json!({ "request_id": request_id, "proposal": fixture("board-changed-source")["proposal"], "summary": "Moved" }),
            ),
        ],
    );
    assert_eq!(error_code(&replies[0]), "not_allowed");
    assert!(
        content(&replies[0])["error"]["message"]
            .as_str()
            .unwrap()
            .contains("request the person sent from the Board")
    );
    assert_eq!(error_code(&replies[1]), "invalid_proposal");
    assert_eq!(error_code(&replies[2]), "source_mismatch");
    assert!(setup.bridge.inbox(Some(project_id())).unwrap().is_empty());
}

#[test]
fn limits_hold_for_the_answer_and_cannot_be_dropped_by_leaving_the_request_out() {
    let setup = setup(ReadScope::WholeProject);
    let case = fixture("scene-code-limit-scenes");
    let request_id = Uuid::new_v4();
    setup
        .bridge
        .publish_request(&SharedRequest {
            request_id,
            project_id: project_id(),
            kind: ProposalKind::SceneCode,
            intention: "Only the opening".into(),
            created_at_ms: 20,
            state: RequestState::Open,
            request: case["request"].clone(),
            for_connection: None,
        })
        .unwrap();
    let mut inside = case["proposal"].clone();
    inside["scenes"].as_array_mut().unwrap().truncate(1);
    let send = |id: u64, mut arguments: Value| {
        arguments["summary"] = json!("Livelier");
        call(id, "submit_proposal", arguments)
    };
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            send(
                1,
                json!({ "request_id": request_id, "proposal": case["proposal"] }),
            ),
            send(2, json!({ "proposal": inside })),
            send(3, json!({ "request_id": request_id, "proposal": inside })),
        ],
    );
    assert_eq!(error_code(&replies[0]), "not_allowed");
    assert_eq!(error_code(&replies[1]), "not_allowed");
    assert_eq!(content(&replies[2])["state"], "waiting_for_review");
    let inbox = setup.bridge.inbox(Some(project_id())).unwrap();
    assert_eq!(inbox.len(), 1);
    assert!(inbox[0].limits.as_ref().unwrap().scenes.is_some());
}

#[test]
fn an_agent_sees_its_scenes_before_proposing_them() {
    let setup = setup(ReadScope::AttachedItems);
    let case = fixture("scene-code-valid");
    let request_id = Uuid::new_v4();
    setup
        .bridge
        .publish_request(&SharedRequest {
            request_id,
            project_id: project_id(),
            kind: ProposalKind::SceneCode,
            intention: "A livelier opening".into(),
            created_at_ms: 20,
            state: RequestState::Open,
            request: case["request"].clone(),
            for_connection: None,
        })
        .unwrap();
    // The Studio: notices the question, takes the pictures and answers.
    let bridge = setup.bridge.clone();
    let studio = std::thread::spawn(move || {
        loop {
            if let Some(look) = bridge.open_looks(project_id()).unwrap().pop() {
                assert_eq!(look.shots[0].scene, SceneRef::Written(0));
                assert_eq!(look.shots[0].seconds, [0.5]);
                bridge
                    .answer_look(look.look_id, &LookAnswer::state(LookState::Working))
                    .unwrap();
                let mut answer = LookAnswer::state(LookState::Ready);
                answer.scenes.push(SceneLook {
                    scene: SceneRef::Written(0),
                    name: "Opening".into(),
                    seconds: 4.0,
                    pictures: vec![Picture {
                        seconds: 0.5,
                        jpeg: "cGljdHVyZQ==".into(),
                    }],
                    problems: vec!["title is not defined (line 3)".into()],
                });
                bridge.answer_look(look.look_id, &answer).unwrap();
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    });
    let ask = |id: u64, shots: Value| {
        call(
            id,
            "look_at_scenes",
            json!({ "request_id": request_id, "proposal": case["proposal"], "shots": shots }),
        )
    };
    let replies = session(
        &setup,
        Some(&setup.key),
        &[
            ask(1, json!([{ "scene": 0, "seconds": [0.5] }])),
            ask(2, json!([{ "scene": 99, "seconds": [0.5] }])),
        ],
    );
    studio.join().unwrap();
    let parts = replies[0]["result"]["content"].as_array().unwrap();
    assert_eq!(parts[1]["text"], "Opening, at 0.5 of 4 seconds");
    assert_eq!(parts[2]["type"], "image");
    assert_eq!(parts[2]["data"], "cGljdHVyZQ==");
    let seen = content(&replies[0]);
    assert_eq!(
        seen["scenes"][0]["problems"][0],
        "title is not defined (line 3)"
    );
    assert!(!seen.to_string().contains("cGljdHVyZQ=="));
    assert_eq!(error_code(&replies[1]), "invalid_input");
    // Nothing stays behind, and nothing was proposed.
    let left = std::fs::read_dir(setup.bridge.root().join("looks")).unwrap();
    assert_eq!(left.count(), 0);
    assert!(setup.bridge.inbox(None).unwrap().is_empty());

    let connection = setup.bridge.connections().unwrap()[0].id;
    setup
        .bridge
        .set_frame_access(connection, FrameAccess::Refused)
        .unwrap();
    let replies = session(&setup, Some(&setup.key), &[ask(1, Value::Null)]);
    assert_eq!(error_code(&replies[0]), "not_allowed");
}
