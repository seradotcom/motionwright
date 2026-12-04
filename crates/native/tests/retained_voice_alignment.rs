//! Reopen a retained, synthetic bound result with the real project Store and CAS.
use motionwright_domain::Change;
use motionwright_native::production::{
    ProductionConnection, ProductionCoordinator, VoiceAlignmentIntent, VoiceAlignmentWorkspace,
};
use motionwright_service::StudioService;
use motionwright_storage::ProductionReceiptInput;
use semwright_native_sdk::types::SourceKind;
use serde_json::{Value, json};
use std::{fs, sync::atomic::AtomicBool};

#[allow(dead_code)]
#[path = "../src/production/voice_alignment/evidence.rs"]
mod evidence;
#[allow(dead_code)]
#[path = "../src/production/voice_alignment/test_fixture.rs"]
mod test_fixture;

const PROVIDER: &str = "driver:audio-analysis";
const COMMAND: &str = "driver.audio-analysis.voice.align";
const RECEIPT_CONTEXT: &str = "provider_bound_voice_alignment";

#[test]
fn retained_bound_voice_result_reopens_and_saves_without_dispatch() {
    const OBSERVATION: &str = "33333333333333333333333333333333";
    const EXECUTION: &str = "11111111111111111111111111111111";
    const CHILD: &str = "22222222222222222222222222222222";
    let temp = tempfile::tempdir().unwrap();
    let fixture = test_fixture::seed_voice_alignment(
        temp.path(),
        include_bytes!("../src/production/voice_alignment/fixtures/high.envelope.json"),
    );
    fs::remove_file(temp.path().join("synthetic.wav")).unwrap();
    let root = temp.path().join("audio-input");
    let output_root = temp.path().join("output");
    fs::create_dir(&root).unwrap();
    fs::create_dir(&output_root).unwrap();
    // The receipt path must run with an unavailable transport and mount.
    let executable = temp.path().join("unused-transport");
    let socket = temp.path().join("unused-socket");
    let session_file = temp.path().join("unused-session.json");
    let inert = b"fixture without an executable transport";
    fs::write(&executable, inert).unwrap();
    fs::write(&socket, b"").unwrap();
    fs::write(&session_file, b"{}").unwrap();
    let connection = ProductionConnection {
        schema: "motionwright-semwright-connection/1".into(),
        executable_sha256: evidence::digest(inert),
        executable,
        socket,
        session_file,
        output_root,
        resource: fixture.project.resource_key(),
        voice_alignment: Some(VoiceAlignmentWorkspace {
            input_root: root.clone(),
            source_commit: fixture.args["request"]["source_commit"]
                .as_str()
                .unwrap()
                .into(),
        }),
    };
    fs::remove_dir(&root).unwrap();
    let identity = connection.identity().unwrap();
    let core = |request_id, command, data| {
        let execution = json!({
            "backend":"core","duration_ms":1,"policy_decision":"allow",
            "fallbacks_attempted":[],"dry_run":false,
            "provenance":{
                "provider":"semwright-core","source":SourceKind::Builtin,
                "provider_version":"1","capability_version":"1","descriptor_sha256":"a".repeat(64),
                "untrusted_metadata":false,"catalog_revision":1,
                "execution_provider":null,"provider_generation":null,
            },
        });
        json!({
            "original_envelope":{"ok":true,"request_id":request_id,"command":command,
                "data":data,"execution":execution,"warnings":[]},
            "data":data,"execution":execution,"warnings":[],"provenance_checked":true,
        })
    };
    let observation = core(
        OBSERVATION,
        "providers.mount.observe",
        json!({
            "binding_ref":"fixture-reference","provider":PROVIDER,"provider_generation":17,
            "connection":"fixture-provider-connection","admission_ttl_ms":30000,
            "mount":{"root":"analysis-input","path":root,"read":true,"write":false,"execute":false},
            "voice_execution":{"command":COMMAND,"capsule_sha256":"d".repeat(64),
                "descriptor_sha256":"ab".repeat(32),"provider_version":"test",
                "capability_version":"test","catalog_revision":1},
        }),
    );
    let context = json!({
        "schema":"motionwright.provider-bound-voice-alignment/1","connection_identity":identity,
        "binding_ref":"fixture-reference","provider":PROVIDER,"provider_generation":17,
        "provider_connection":"fixture-provider-connection","media_root":root,
        "observation_request_id":OBSERVATION,"observation":observation,
    });
    let nested = &fixture.result;
    let result = core(
        EXECUTION,
        "providers.execute_bound",
        json!({
            "binding_ref":"fixture-reference","admission_current":false,"admission_state":"expired",
            "result":{"ok":true,"request_id":CHILD,"command":COMMAND,
                "data":nested["data"],"warnings":[],"execution":nested["execution"]},
        }),
    );
    let args = &fixture.args;
    let digest = evidence::digest(
        &serde_json::to_vec(&(COMMAND, json!({"args":args,(RECEIPT_CONTEXT):context}))).unwrap(),
    );
    let request_id = fixture.intent.request_id.to_string();
    let append = |request_id: &str, digest: &str, stage: &str, payload: Value| {
        fixture
            .service
            .append_production_receipt(ProductionReceiptInput {
                project_id: fixture.project.id,
                generation: fixture.project.generation,
                revision: fixture.project.revision,
                request_id: request_id.to_owned(),
                request_sha256: digest.to_owned(),
                command: COMMAND.into(),
                stage: stage.into(),
                payload,
            })
            .unwrap()
    };
    append(
        &request_id,
        &digest,
        "dispatching",
        json!({"mutation":true,"connection":identity,"job_ref":null,(RECEIPT_CONTEXT):context}),
    );
    let terminal = append(
        &request_id,
        &digest,
        "completed",
        json!({
            "mutation":true,"result":result,"broker_request_id":EXECUTION,"job_ref":null,
            "voice_alignment_qualification":"historical","native_completion":"confirmed",
            (RECEIPT_CONTEXT):context,
        }),
    );
    let refusal_id = uuid::Uuid::new_v4();
    let other_id = uuid::Uuid::new_v4();
    for (id, stage, known, refused) in [
        (refusal_id, "failed_known", true, true),
        (other_id, "outcome_unknown", false, false),
    ] {
        let request = id.to_string();
        let digest = evidence::digest(request.as_bytes());
        append(
            &request,
            &digest,
            "dispatching",
            json!({"mutation":true,"connection":identity,(RECEIPT_CONTEXT):context}),
        );
        append(
            &request,
            &digest,
            stage,
            json!({
                "mutation":true,(RECEIPT_CONTEXT):context,
                "voice_launch_not_started":refused,"error":{"outcome_known":known}
            }),
        );
    }
    let db = temp.path().join("motionwright.sqlite3");
    let project = fixture.project;
    let intent = fixture.intent;
    drop(fixture.service);
    let service = StudioService::open(&db).unwrap();
    let before = service.production_receipt_watermark(project.id).unwrap();
    let other_connection = ProductionConnection {
        socket: connection.session_file.clone(),
        ..connection.clone()
    };
    let foreign = ProductionCoordinator::new(service.clone(), other_connection).unwrap();
    assert!(
        foreign
            .recover_voice_alignment(project.id, &project.stamp(), intent.clone())
            .is_err()
    );
    assert!(
        !foreign
            .voice_alignment_refused_before_launch(project.id, &project.stamp(), refusal_id)
            .unwrap()
    );
    drop(foreign);
    let recovered = ProductionCoordinator::new(service.clone(), connection).unwrap();
    assert!(
        recovered
            .voice_alignment_refused_before_launch(project.id, &project.stamp(), refusal_id)
            .unwrap()
    );
    assert!(
        !recovered
            .voice_alignment_refused_before_launch(project.id, &project.stamp(), other_id)
            .unwrap()
    );
    for request_id in [other_id, refusal_id] {
        let mut incomplete = intent.clone();
        incomplete.request_id = request_id;
        let Err(error) =
            recovered.recover_voice_alignment(project.id, &project.stamp(), incomplete)
        else {
            panic!("only a qualified completed terminal can become saved evidence");
        };
        assert!(
            error
                .to_string()
                .contains("does not have a qualified completed terminal"),
            "{error}"
        );
    }
    recovered
        .verify_voice_alignment_source(project.id, &project.stamp(), intent.clone())
        .unwrap();
    let digest = &project.audio.voice_tracks[0].source_sha256;
    let blob = service
        .store()
        .lock()
        .blob_root()
        .join("sha256")
        .join(&digest[..2])
        .join(digest);
    let retained = blob.with_extension("retained");
    fs::rename(&blob, &retained).unwrap();
    assert!(
        recovered
            .verify_voice_alignment_source(project.id, &project.stamp(), intent.clone())
            .is_err()
    );
    fs::rename(retained, blob).unwrap();
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        before
    );
    assert!(!root.exists());
    let mut newer = project.stamp();
    newer.revision += 1;
    assert!(
        recovered
            .recover_voice_alignment(project.id, &newer, intent.clone())
            .is_err()
    );
    let mut result = recovered
        .recover_voice_alignment(project.id, &project.stamp(), intent.clone())
        .unwrap();
    assert_eq!(result.receipt_ref().unwrap().id, terminal.id);
    assert_eq!(result.original_revision(), None);
    assert_eq!(service.project(project.id).unwrap(), project);
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        before
    );

    let edited = service
        .apply(
            project.id,
            &project.stamp(),
            "rename-after-measurement",
            &Change::RenameProject {
                title: "A later editorial title".into(),
            },
        )
        .unwrap()
        .project;
    assert!(
        recovered
            .apply_qualified_voice_alignment(&mut result, &AtomicBool::new(false))
            .is_err()
    );
    let mut changed_intent = intent.clone();
    changed_intent.transcript_text = "Changed script".into();
    assert!(
        recovered
            .recover_voice_alignment(edited.id, &edited.stamp(), changed_intent)
            .is_err()
    );
    let mut original = recovered
        .recover_voice_alignment(edited.id, &edited.stamp(), intent.clone())
        .unwrap();
    assert_eq!(original.original_revision(), Some(project.revision));
    assert_eq!(original.receipt_ref().unwrap().id, terminal.id);
    assert_eq!(service.project(project.id).unwrap(), edited);
    recovered
        .apply_qualified_voice_alignment(&mut original, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        before
    );
    assert!(!root.exists());
    let head = service.project(project.id).unwrap();
    assert!(
        recovered
            .voice_alignment_refused_before_launch(project.id, &head.stamp(), refusal_id)
            .unwrap()
    );
    drop(recovered);
    drop(service);
    let saved = StudioService::open(&db)
        .unwrap()
        .project(project.id)
        .unwrap();
    assert_eq!(saved.revision, edited.revision + 1);
    assert_eq!(saved.title, edited.title);
    assert_eq!(saved.audio.voice_alignment_results.len(), 1);
    let alignment = &saved.audio.voice_alignment_results[0];
    assert_eq!(alignment.original_revision, Some(project.revision));
    assert_eq!(alignment.receipt.id, terminal.id);
    assert_eq!(
        alignment.source_sha256,
        project.audio.voice_tracks[0].source_sha256
    );
    assert_eq!(
        alignment.receipt.receipt_sha256,
        motionwright_storage::voice_alignment_receipt_sha256_v1(&terminal).unwrap()
    );
    assert!(alignment.unresolved_word_indices.is_empty());
    assert_eq!(alignment.segments.len(), 2);
    assert!(saved.audio.transcript.is_empty());
    assert!(saved.audio.cues.is_empty());
}
