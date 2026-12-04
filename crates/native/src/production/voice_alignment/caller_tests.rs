use super::super::tests::{fake_transport_connection, transport_reply};
use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use motionwright_domain::{NarrativeEdit, NarrativeEditSource, script_sha256};
use motionwright_service::{StudioService, VoiceImportMetadata};
use motionwright_storage::{ProductionReceipt, ProductionReceiptInput};
use std::fs;
use tempfile::TempDir;

struct BackendFixture {
    coordinator: ProductionCoordinator,
    project: Project,
    temp: TempDir,
    prepared: PreparedAlignment,
    admission: ObservedAlignmentAdmission,
    receipt: ProductionReceipt,
    counter: PathBuf,
}
fn fixture_blob(bytes: &[u8], name: Option<&str>) -> Value {
    let mut v = json!({"encoding":"base64","data":STANDARD.encode(bytes),"sha256":evidence::digest(bytes),"size_bytes":bytes.len()});
    if let Some(name) = name {
        v["name"] = json!(name);
    }
    v
}
fn refresh_file(e: &mut Value, object: &str, file: &str, summary: &str, name: &str) {
    let mut bytes = serde_json::to_vec(&e[object]).unwrap();
    bytes.push(b'\n');
    e[file] = fixture_blob(&bytes, Some(name));
    e["worker_summary"][summary] = json!(evidence::digest(&bytes));
}
fn backend_fixture() -> BackendFixture {
    backend_fixture_with_envelope(include_bytes!("fixtures/high.envelope.json"))
}

fn backend_fixture_with_envelope(envelope: &[u8]) -> BackendFixture {
    create_backend_fixture(envelope, true)
}

fn create_backend_fixture(envelope: &[u8], retain_direct_receipt: bool) -> BackendFixture {
    let temp = tempfile::tempdir().unwrap();
    let service = StudioService::open(temp.path().join("motionwright.sqlite3")).unwrap();
    let project = service
        .create_project("Synthetic qualified receiver fixture")
        .unwrap();
    let wav = include_bytes!("fixtures/source.wav");
    let wav_path = temp.path().join("synthetic.wav");
    fs::write(&wav_path, wav).unwrap();
    let project = service
        .import_voice_file(
            project.id,
            &RevisionStamp::from(&project),
            "synthetic-voice-import",
            &wav_path,
            VoiceImportMetadata {
                name: "Synthetic PCM fixture".into(),
                media_type: "audio/wav".into(),
                label: "Not recorded speech".into(),
            },
        )
        .unwrap()
        .project;
    let script_id = Uuid::new_v4();
    let mut project = project;
    for edit in [
        NarrativeEdit::SetScript {
            script_id,
            expected_version: None,
            text: "A B".into(),
        },
        NarrativeEdit::ApproveScript {
            approval_id: Uuid::new_v4(),
            script_id,
            expected_version: 1,
            expected_sha256: script_sha256("A B"),
            reviewer: "Fixture editorial reviewer".into(),
            reason: "Approve fixture script".into(),
        },
    ] {
        project = service
            .apply(
                project.id,
                &project.stamp(),
                &Uuid::new_v4().to_string(),
                &Change::EditNarrative {
                    expected: NarrativeEditSource::from(&project),
                    edit: Box::new(edit),
                },
            )
            .unwrap()
            .project;
    }
    let track = project.audio.voice_tracks[0].clone();
    assert_eq!(
        project.audio.active_voice_track_id,
        Some(track.id),
        "first voice import must be selected for this fixture"
    );
    let output =
        serde_json::to_string(&transport_reply("driver.motion-canvas.composition.inspect"))
            .unwrap();
    let (connection, counter) =
        fake_transport_connection(&temp, project.resource_key(), &output, "", 0);
    let coordinator = ProductionCoordinator::new(service, connection).unwrap();
    let source = evidence::inspect_source(wav).unwrap();
    assert_eq!(source.sha256, track.source_sha256);
    let mut request: Value =
        serde_json::from_slice(include_bytes!("fixtures/request.json")).unwrap();
    request["project_id"] = json!(project.id);
    request["project_generation"] = json!(project.generation);
    request["project_revision"] = json!(project.revision);
    request["voice_track_id"] = json!(track.id);
    request["asset_id"] = json!(track.asset_id);
    let request_id = Uuid::parse_str(request["request_id"].as_str().unwrap()).unwrap();
    let intent = VoiceAlignmentIntent {
        request_id,
        voice_track_id: track.id,
        transcript_version: 1,
        transcript_text: "A B".into(),
    };
    let request_sha = evidence::digest(&evidence::canonical_request(&request).unwrap());
    let mut envelope: Value = serde_json::from_slice(envelope).unwrap();
    envelope["request_sha256"] = json!(request_sha);
    envelope["candidate"]["request_sha256"] = json!(request_sha);
    envelope["execution"]["request_sha256"] = json!(request_sha);
    envelope["validation"]["request_sha256"] = json!(request_sha);
    envelope["worker_summary"]["request_sha256"] = json!(request_sha);
    envelope["worker_summary"]["request_id"] = json!(request_id);
    envelope["candidate"]["binding"] = json!({"request_id":request_id,"project_id":project.id,"project_generation":project.generation,
  "project_revision":project.revision,"voice_track_id":track.id,"asset_id":track.asset_id,"source_commit":request["source_commit"],
  "source_sha256":source.sha256,"transcript_version":1,"transcript_sha256":request["transcript"]["sha256"]});
    refresh_file(
        &mut envelope,
        "candidate",
        "candidate_file",
        "result_sha256",
        "result.json",
    );
    refresh_file(
        &mut envelope,
        "execution",
        "execution_file",
        "execution_sha256",
        "execution.json",
    );
    evidence::validate(&request, &source, &envelope).unwrap();
    let mut stdout = serde_json::to_vec(&envelope).unwrap();
    stdout.push(b'\n');
    let data = json!({"runtime_output":fixture_blob(&stdout,None),"runtime_job":{
  "id":"synthetic-job-no-native-execution","status":"succeeded","tool_name":TOOL,
  "request_id":request_id,"request_sha256":request_sha,
  "candidate_sha256":envelope["candidate_file"]["sha256"],"execution_sha256":envelope["execution_file"]["sha256"]}});
    let result = json!({"data":data,"warnings":[],"provenance_checked":true,"execution":{
  "backend":PROVIDER,"duration_ms":1,"policy_decision":"allow","fallbacks_attempted":[],"dry_run":false,
  "provenance":{"provider":PROVIDER,"source":SourceKind::Driver,"provider_version":"test","capability_version":"test",
   "descriptor_sha256":"ab".repeat(32),"untrusted_metadata":true,"catalog_revision":1,"execution_provider":PROVIDER,"provider_generation":17}}});
    let args = json!({"file_name":format!("{request_id}.wav"),"request":request});
    let input = ProductionReceiptInput {
        project_id: project.id,
        generation: project.generation,
        revision: project.revision,
        request_id: request_id.to_string(),
        request_sha256: request_digest(COMMAND, &args).unwrap(),
        command: COMMAND.into(),
        stage: "completed".into(),
        payload: json!({"result":result,"broker_request_id":"synthetic-cli-fixture","job_ref":null}),
    };
    let receipt = if retain_direct_receipt {
        coordinator
            .service
            .append_production_receipt(input)
            .unwrap()
    } else {
        ProductionReceipt {
            id: Uuid::nil(),
            project_id: input.project_id,
            generation: input.generation,
            revision: input.revision,
            request_id: input.request_id,
            request_sha256: input.request_sha256,
            command: input.command,
            stage: input.stage,
            payload: input.payload,
            created_at: String::new(),
        }
    };
    let input_path = temp.path().join("alignment-input");
    fs::create_dir(&input_path).unwrap();
    let native_input = AlignmentInput {
        owner: semwright_platform_services::filesystem()
            .open_root(&input_path, true, true)
            .unwrap(),
        mount_path: input_path,
    };
    let admission = ObservedAlignmentAdmission {
        binding: None,
        connection_identity: coordinator.client.connection().identity().unwrap(),
        provider_generation: 17,
        catalog_revision: 1,
        descriptor_sha256: "ab".repeat(32),
        provider_version: "test".into(),
        capability_version: "test".into(),
        source_commit: "ab".repeat(20),
        admission_binding_sha256: "cd".repeat(32),
        native_input,
    };
    let prepared = PreparedAlignment {
        project_id: project.id,
        expected: RevisionStamp::from(&project),
        approved_script: project
            .approved_voice_alignment_script(intent.transcript_version, &intent.transcript_text)
            .unwrap(),
        intent,
        asset_id: track.asset_id,
        request: args["request"].clone(),
        args,
        source,
    };
    BackendFixture {
        coordinator,
        project,
        temp,
        prepared,
        admission,
        receipt,
        counter,
    }
}
fn synthetic_witness(
    receipt: ProductionReceipt,
    prepared: &PreparedAlignment,
) -> Box<AuthenticatedSdkResult> {
    let result_value = receipt.payload["result"].clone();
    let broker_request_id = receipt.payload["broker_request_id"].clone();
    Box::new(AuthenticatedSdkResult {
        completed_receipt: receipt,
        command: COMMAND.into(),
        mutation: true,
        caller_request_id: prepared.intent.request_id.to_string(),
        project_id: prepared.project_id,
        expected_stamp: json!(prepared.expected),
        result_value,
        broker_request_id,
    })
}
fn qualified_fixture() -> (
    ProductionCoordinator,
    QualifiedVoiceAlignment,
    TempDir,
    Project,
) {
    let f = backend_fixture();
    let observed = synthetic_witness(f.receipt, &f.prepared);
    let qualified = f
        .coordinator
        .qualify_voice_alignment(*observed, f.prepared, &f.admission)
        .unwrap();
    (f.coordinator, qualified, f.temp, f.project)
}

#[test]
fn synthetic_qualified_result_applies_one_atomic_revision_and_verified_replay() {
    let (coordinator, mut qualified, _temp, project) = qualified_fixture();
    assert_eq!(coordinator.service.project(project.id).unwrap(), project);
    let first = coordinator
        .apply_qualified_voice_alignment(&mut qualified, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(first["status"], "APPLIED");
    assert_eq!(first["replayed"], false);
    let after = coordinator.service.project(project.id).unwrap();
    assert_eq!(after.revision, project.revision + 1);
    assert_eq!(after.audio.transcript.len(), 2);
    assert_eq!(after.audio.transcript[0].text, "A");
    assert_eq!(after.audio.transcript[1].text, "B");
    assert_eq!(
        after.audio.transcript[0].start,
        RationalTime { num: 1, den: 50 }
    );
    assert_eq!(
        after.audio.transcript[1].end,
        RationalTime { num: 4, den: 25 }
    );
    assert!(after.audio.transcript.iter().all(|s| matches!(
        &s.alignment,
        AlignmentEvidence::Measured {
            confidence_millis: None,
            ..
        }
    )));
    assert_eq!(after.audio.cues, project.audio.cues);
    // A committed apply is observed first, including if cancellation arrived later.
    let replay = coordinator
        .apply_qualified_voice_alignment(&mut qualified, &AtomicBool::new(true))
        .unwrap();
    assert_eq!(replay["status"], "ALREADY_APPLIED");
    assert_eq!(replay["replayed"], true);
    assert_eq!(coordinator.service.project(project.id).unwrap(), after);
    assert_eq!(coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn synthetic_qualified_partial_alignment_keeps_the_unresolved_word_out_of_the_clock() {
    let f = backend_fixture_with_envelope(include_bytes!("fixtures/low.envelope.json"));
    let receipt_id = f.receipt.id;
    let observed = synthetic_witness(f.receipt, &f.prepared);
    let mut result = f
        .coordinator
        .qualify_voice_alignment(*observed, f.prepared, &f.admission)
        .unwrap();
    f.coordinator
        .apply_qualified_voice_alignment(&mut result, &AtomicBool::new(false))
        .unwrap();
    let after = f.coordinator.service.project(f.project.id).unwrap();
    assert_eq!(after.audio.transcript, f.project.audio.transcript);
    assert_eq!(after.audio.cues, f.project.audio.cues);
    let original = &after.audio.voice_alignment_results[0];
    assert_eq!(original.segments.len(), 1);
    assert_eq!(original.segments[0].text, "A");
    assert_eq!(original.receipt.id, receipt_id);
    assert_eq!(original.transcript_text, "A B");
    assert_eq!(original.unresolved_word_indices, vec![1]);
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
}

#[test]
fn cancellation_before_apply_is_sticky_and_preserves_the_complete_project() {
    let (coordinator, mut qualified, _temp, project) = qualified_fixture();
    assert!(
        coordinator
            .apply_qualified_voice_alignment(&mut qualified, &AtomicBool::new(true))
            .is_err()
    );
    assert!(!qualified.apply_attempted);
    assert!(qualified.cancelled);
    assert_eq!(coordinator.service.project(project.id).unwrap(), project);
    assert!(
        coordinator
            .apply_qualified_voice_alignment(&mut qualified, &AtomicBool::new(false))
            .is_err()
    );
    assert!(!qualified.apply_attempted);
    assert_eq!(coordinator.service.project(project.id).unwrap(), project);
    let observation = coordinator
        .service
        .store()
        .lock()
        .observe_apply_receipt_v1(
            project.id,
            &qualified.expected,
            &qualified.apply_request_id,
            &qualified.change,
            APPLY_REQUEST_ENCODING_V1,
        )
        .unwrap();
    assert_eq!(observation, ApplyReceiptObservation::NotFound);
}

#[test]
fn failed_sqlite_apply_is_not_repeated_even_after_fault_is_removed() {
    let (coordinator, mut qualified, temp, project) = qualified_fixture();
    let connection = rusqlite::Connection::open(temp.path().join("motionwright.sqlite3")).unwrap();
    // ID is generated from a canonical UUID; no user SQL is interpolated.
    assert!(
        qualified
            .apply_request_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b':')
    );
    connection.execute_batch(&format!(
  "CREATE TRIGGER block_synthetic_alignment BEFORE INSERT ON receipts WHEN NEW.request_id = '{}' BEGIN SELECT RAISE(ABORT,'synthetic receipt failure'); END;",
  qualified.apply_request_id)).unwrap();
    assert!(
        coordinator
            .apply_qualified_voice_alignment(&mut qualified, &AtomicBool::new(false))
            .is_err()
    );
    assert!(qualified.apply_attempted);
    assert_eq!(coordinator.service.project(project.id).unwrap(), project);
    connection
        .execute_batch("DROP TRIGGER block_synthetic_alignment;")
        .unwrap();
    let error = coordinator
        .apply_qualified_voice_alignment(&mut qualified, &AtomicBool::new(false))
        .unwrap_err();
    assert!(!error.outcome_known);
    assert_eq!(coordinator.service.project(project.id).unwrap(), project);
    let observation = coordinator
        .service
        .store()
        .lock()
        .observe_apply_receipt_v1(
            project.id,
            &qualified.expected,
            &qualified.apply_request_id,
            &qualified.change,
            APPLY_REQUEST_ENCODING_V1,
        )
        .unwrap();
    assert_eq!(observation, ApplyReceiptObservation::NotFound);
}

#[tokio::test]
async fn complete_synthetic_receipt_replay_cannot_reconstruct_native_authority() {
    let f = backend_fixture();
    let outcome = f
        .coordinator
        .execute_with_receipt_origin(
            f.project.id,
            &f.prepared.expected,
            &f.prepared.intent.request_id.to_string(),
            COMMAND,
            f.prepared.args.clone(),
            true,
        )
        .await
        .unwrap();
    assert!(outcome.into_authenticated_result().is_none());
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(!f.counter.exists());
    assert_eq!(
        f.coordinator.service.project(f.project.id).unwrap(),
        f.project
    );
}

#[tokio::test]
async fn reopened_completed_receipt_remains_replay_without_native_authority() {
    let f = backend_fixture();
    let connection = f.coordinator.client.connection().clone();
    drop(f.coordinator);
    let service = StudioService::open(f.temp.path().join("motionwright.sqlite3")).unwrap();
    let recovered = ProductionCoordinator::new(service, connection).unwrap();
    let outcome = recovered
        .execute_with_receipt_origin(
            f.project.id,
            &f.prepared.expected,
            &f.prepared.intent.request_id.to_string(),
            COMMAND,
            f.prepared.args.clone(),
            true,
        )
        .await
        .unwrap();
    assert!(outcome.into_authenticated_result().is_none());
    assert_eq!(recovered.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(!f.counter.exists());
    assert_eq!(recovered.service.project(f.project.id).unwrap(), f.project);
}

#[tokio::test]
async fn fresh_transport_observation_for_another_command_cannot_qualify_alignment() {
    let f = backend_fixture();
    let outcome = f
        .coordinator
        .execute_with_receipt_origin(
            f.project.id,
            &f.prepared.expected,
            "synthetic-other-command",
            "driver.motion-canvas.composition.inspect",
            json!({"transport_fixture_only":true}),
            false,
        )
        .await
        .unwrap();
    let fresh = outcome.into_authenticated_result().unwrap();
    assert!(
        f.coordinator
            .qualify_voice_alignment(*fresh, f.prepared, &f.admission)
            .is_err()
    );
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 1);
    assert_eq!(fs::read(&f.counter).unwrap(), b"invoked\n");
    assert_eq!(
        f.coordinator.service.project(f.project.id).unwrap(),
        f.project
    );
}

#[tokio::test]
async fn missing_runtime_admission_rejects_before_staging_or_dispatch() {
    let f = backend_fixture();
    let intent = VoiceAlignmentIntent {
        request_id: Uuid::new_v4(),
        voice_track_id: f.prepared.intent.voice_track_id,
        transcript_version: 1,
        transcript_text: "A B".into(),
    };
    let result = f
        .coordinator
        .prepare_voice_alignment(
            f.project.id,
            &f.prepared.expected,
            intent,
            &AtomicBool::new(false),
        )
        .await;
    assert!(result.is_err());
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(
        fs::read_dir(&f.admission.native_input.mount_path)
            .unwrap()
            .next()
            .is_none()
    );
    assert!(!f.counter.exists());
    assert_eq!(
        f.coordinator.service.project(f.project.id).unwrap(),
        f.project
    );
}

#[tokio::test]
async fn unknown_production_attempt_never_invokes_the_cli_again() {
    let f = backend_fixture();
    let request_id = Uuid::new_v4().to_string();
    let mut args = f.prepared.args.clone();
    args["request"]["request_id"] = json!(request_id);
    f.coordinator.service.append_production_receipt(ProductionReceiptInput{
  project_id:f.project.id,generation:f.project.generation,revision:f.project.revision,
  request_id:request_id.clone(),request_sha256:request_digest(COMMAND,&args).unwrap(),command:COMMAND.into(),
  stage:"outcome_unknown".into(),payload:json!({"error":"synthetic unknown transport fixture","mutation":true,"job_ref":null}),
 }).unwrap();
    let error = match f
        .coordinator
        .execute_with_receipt_origin(
            f.project.id,
            &f.prepared.expected,
            &request_id,
            COMMAND,
            args,
            true,
        )
        .await
    {
        Err(error) => error,
        Ok(_) => panic!("Unknown alignment unexpectedly dispatched"),
    };
    assert!(!error.outcome_known);
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(!f.counter.exists());
    assert_eq!(
        f.coordinator.service.project(f.project.id).unwrap(),
        f.project
    );
}

#[test]
fn genuine_driver_metadata_classification_is_required() {
    let f = backend_fixture();
    let original = &f.receipt.payload["result"];
    // An external Driver's capability metadata remains untrusted even when
    // its independently authenticated completed receipt is genuine.
    assert!(f.admission.check_result(original).is_ok());

    for forged in [json!(false), json!(null), json!("true")] {
        let mut result = original.clone();
        result["execution"]["provenance"]["untrusted_metadata"] = forged;
        assert!(f.admission.check_result(&result).is_err());
    }
}

#[test]
fn altered_registration_mutation_policy_and_terminal_job_never_qualify() {
    for case in 0..9 {
        let f = backend_fixture();
        let mut observed = synthetic_witness(f.receipt, &f.prepared);
        match case {
            0 => observed.mutation = false,
            1 => {
                observed.completed_receipt.payload["result"]["execution"]["provenance"]["provider_generation"] =
                    json!(18)
            }
            2 => {
                observed.completed_receipt.payload["result"]["execution"]["provenance"]["descriptor_sha256"] =
                    json!("ee".repeat(32))
            }
            3 => {
                observed.completed_receipt.payload["result"]["execution"]["provenance"]["untrusted_metadata"] =
                    json!(false)
            }
            4 => observed.completed_receipt.payload["result"]["execution"]["dry_run"] = json!(true),
            5 => {
                observed.completed_receipt.payload["result"]["execution"]["policy_decision"] =
                    json!("deny")
            }
            6 => {
                observed.completed_receipt.payload["result"]["data"]["runtime_job"]["request_sha256"] =
                    json!("00".repeat(32))
            }
            7 => {
                observed.completed_receipt.payload["result"]["data"]["runtime_job"]["status"] =
                    json!("running")
            }
            _ => {
                observed.completed_receipt.payload["result"]["data"]["runtime_job"]["candidate_sha256"] =
                    json!("00".repeat(32))
            }
        }
        assert!(
            f.coordinator
                .qualify_voice_alignment(*observed, f.prepared, &f.admission)
                .is_err(),
            "case {case}"
        );
        assert_eq!(
            f.coordinator.service.project(f.project.id).unwrap(),
            f.project
        );
        assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    }
}

#[tokio::test]
async fn impossible_ctc_target_rejects_before_staging_dispatch_or_receipt() {
    let f = backend_fixture();
    assert_eq!((f.prepared.source.sample_frames - 400) / 320 + 1, 9);
    let request_id = Uuid::new_v4();
    assert_ne!(request_id, f.prepared.intent.request_id);
    let request_key = request_id.to_string();
    let input_root = f.admission.native_input.mount_path.clone();
    let intent = VoiceAlignmentIntent {
        request_id,
        voice_track_id: f.prepared.intent.voice_track_id,
        transcript_version: 1,
        transcript_text: "ABCDEFGHIJ".into(),
    };
    assert!(evidence::transcript_is_supported(&intent.transcript_text));
    assert!(
        f.coordinator
            .service
            .latest_production_receipt(f.project.id, &request_key)
            .unwrap()
            .is_none()
    );
    let error = match f
        .coordinator
        .prepare_voice_alignment_with_admission(
            f.project.id,
            &f.prepared.expected,
            intent,
            f.admission,
            &AtomicBool::new(false),
        )
        .await
    {
        Err(error) => error,
        Ok(_) => panic!("Impossible CTC target unexpectedly qualified"),
    };
    assert!(format!("{error:?}").contains("not enough model frames for CTC target"));
    assert!(error.outcome_known);
    assert!(fs::read_dir(&input_root).unwrap().next().is_none());
    assert!(!input_root.join(format!("{request_id}.wav")).exists());
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(!f.counter.exists());
    assert!(
        f.coordinator
            .service
            .latest_production_receipt(f.project.id, &request_key)
            .unwrap()
            .is_none()
    );
    assert_eq!(
        f.coordinator.service.project(f.project.id).unwrap(),
        f.project
    );
}

#[tokio::test]
async fn voice_input_is_not_staged_if_the_project_advances_before_dispatch_admission() {
    let mut f = backend_fixture();
    let project_id = f.project.id;
    let expected = f.prepared.expected.clone();
    let peer_stamp = expected.clone();
    let database = f.temp.path().join("motionwright.sqlite3");
    let input_root = f.admission.native_input.mount_path.clone();
    let request_id = Uuid::new_v4();
    let intent = VoiceAlignmentIntent {
        request_id,
        ..f.prepared.intent
    };
    f.coordinator.before_dispatch_admission = Some(std::sync::Arc::new(move || {
        let peer = StudioService::open(&database).unwrap();
        peer.apply(
            project_id,
            &peer_stamp,
            "peer-edit-before-voice-dispatch",
            &Change::RenameProject {
                title: "Peer committed before voice dispatch".into(),
            },
        )
        .unwrap();
    }));

    let result = f
        .coordinator
        .prepare_voice_alignment_with_admission(
            project_id,
            &expected,
            intent,
            f.admission,
            &AtomicBool::new(false),
        )
        .await;
    assert!(result.is_err());
    assert_eq!(
        f.coordinator.service.project(project_id).unwrap().revision,
        f.project.revision + 1,
    );
    assert!(!input_root.join(format!("{request_id}.wav")).exists());
    assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(!f.counter.exists());
    assert!(
        f.coordinator
            .service
            .latest_production_receipt(project_id, &request_id.to_string())
            .unwrap()
            .is_none()
    );
}

#[test]
fn invalid_runtime_job_identifiers_never_qualify() {
    for job_id in [
        "j".repeat(129),
        "job_with_underscore".into(),
        "j\u{00f3}b".into(),
    ] {
        let f = backend_fixture();
        let mut observed = synthetic_witness(f.receipt, &f.prepared);
        observed.completed_receipt.payload["result"]["data"]["runtime_job"]["id"] = json!(job_id);
        let error = match f
            .coordinator
            .qualify_voice_alignment(*observed, f.prepared, &f.admission)
        {
            Err(error) => error,
            Ok(_) => panic!("Invalid runtime job identifier unexpectedly qualified"),
        };
        assert!(
            format!("{error:?}")
                .contains("Runtime job identifier is outside the admitted SDK contract")
        );
        assert_eq!(
            f.coordinator.service.project(f.project.id).unwrap(),
            f.project
        );
        assert_eq!(f.coordinator.client.execute_calls.load(Ordering::SeqCst), 0);
        assert!(!f.counter.exists());
    }
}

#[test]
fn retained_bound_voice_result_reopens_and_saves_without_dispatch() {
    const OBSERVATION: &str = "33333333333333333333333333333333";
    const EXECUTION: &str = "11111111111111111111111111111111";
    const CHILD: &str = "22222222222222222222222222222222";
    let f = create_backend_fixture(include_bytes!("fixtures/low.envelope.json"), false);
    let mut connection = f.coordinator.client.connection().clone();
    let root = f.admission.native_input.mount_path.clone();
    connection.voice_alignment = Some(VoiceAlignmentWorkspace {
        input_root: root.clone(),
        source_commit: f.admission.source_commit.clone(),
    });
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
    let nested = &f.receipt.payload["result"];
    let result = core(
        EXECUTION,
        "providers.execute_bound",
        json!({
            "binding_ref":"fixture-reference","admission_current":false,"admission_state":"expired",
            "result":{"ok":true,"request_id":CHILD,"command":COMMAND,
                "data":nested["data"],"warnings":[],"execution":nested["execution"]},
        }),
    );
    let args = &f.prepared.args;
    let digest = request_digest(COMMAND, &json!({"args":args,(RECEIPT_CONTEXT):context})).unwrap();
    let request_id = f.prepared.intent.request_id.to_string();
    let append = |stage: &str, payload: Value| {
        f.coordinator
            .service
            .append_production_receipt(ProductionReceiptInput {
                project_id: f.project.id,
                generation: f.project.generation,
                revision: f.project.revision,
                request_id: request_id.clone(),
                request_sha256: digest.clone(),
                command: COMMAND.into(),
                stage: stage.into(),
                payload,
            })
            .unwrap()
    };
    append(
        "dispatching",
        json!({"mutation":true,"connection":identity,"job_ref":null,(RECEIPT_CONTEXT):context}),
    );
    let terminal = append(
        "completed",
        json!({
            "mutation":true,"result":result,"broker_request_id":EXECUTION,"job_ref":null,
            "voice_alignment_qualification":"historical","native_completion":"confirmed",
            (RECEIPT_CONTEXT):context,
        }),
    );
    let db = f.temp.path().join("motionwright.sqlite3");
    let project = f.project;
    let intent = f.prepared.intent;
    drop(f.coordinator);
    let service = StudioService::open(&db).unwrap();
    let before = service.production_receipt_watermark(project.id).unwrap();
    let recovered = ProductionCoordinator::new(service.clone(), connection).unwrap();
    let mut result = recovered
        .recover_voice_alignment(project.id, &project.stamp(), intent.clone())
        .unwrap();
    assert_eq!(result.receipt_ref().unwrap().id, terminal.id);
    assert_eq!(service.project(project.id).unwrap(), project);
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        before
    );
    recovered
        .apply_qualified_voice_alignment(&mut result, &AtomicBool::new(false))
        .unwrap();
    assert_eq!(
        service.production_receipt_watermark(project.id).unwrap(),
        before
    );
    assert_eq!(recovered.client.execute_calls.load(Ordering::SeqCst), 0);
    assert!(fs::read_dir(root).unwrap().next().is_none());
    assert!(!f.counter.exists());
    drop(recovered);
    drop(service);
    let saved = StudioService::open(&db)
        .unwrap()
        .project(project.id)
        .unwrap();
    assert_eq!(saved.revision, project.revision + 1);
    let alignment = &saved.audio.voice_alignment_results[0];
    assert_eq!(alignment.receipt.id, terminal.id);
    assert_eq!(alignment.unresolved_word_indices, [1]);
    assert_eq!(alignment.segments.len(), 1);
    assert!(saved.audio.transcript.is_empty());
}
