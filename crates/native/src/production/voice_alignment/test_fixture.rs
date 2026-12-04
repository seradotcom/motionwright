//! Synthetic source and response shared by the alignment qualification tests.
use super::{VoiceAlignmentIntent, evidence};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use motionwright_domain::{
    Change, NarrativeEdit, NarrativeEditSource, Project, RevisionStamp, script_sha256,
};
use motionwright_service::{StudioService, VoiceImportMetadata};
use semwright_native_sdk::types::SourceKind;
use serde_json::{Value, json};
use std::{fs, path::Path};
use uuid::Uuid;

const TOOL: &str = "audio-alignment-launcher";
const PROVIDER: &str = "driver:audio-analysis";

pub(super) struct SyntheticVoiceAlignment {
    pub(super) service: StudioService,
    pub(super) project: Project,
    pub(super) intent: VoiceAlignmentIntent,
    pub(super) args: Value,
    pub(super) result: Value,
    pub(super) source: evidence::SourceEvidence,
}

pub(super) fn fixture_blob(bytes: &[u8], name: Option<&str>) -> Value {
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

pub(super) fn seed_voice_alignment(root: &Path, envelope: &[u8]) -> SyntheticVoiceAlignment {
    let service = StudioService::open(root.join("motionwright.sqlite3")).unwrap();
    let project = service
        .create_project("Synthetic qualified receiver fixture")
        .unwrap();
    let wav = include_bytes!("fixtures/source.wav");
    let wav_path = root.join("synthetic.wav");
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
    SyntheticVoiceAlignment {
        service,
        project,
        intent,
        args,
        result,
        source,
    }
}
