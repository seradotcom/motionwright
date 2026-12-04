use super::{
    AppState, EffectKind, EffectScope, ProductionConnection, ProductionCoordinator,
    desktop_owner::OwnerInvocation, runtime_doctor, selected_connection_path,
};
use motionwright_domain::Project;
use motionwright_native::production::{AdmittedVoiceAlignment, VoiceAlignmentIntent};
use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicBool;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Selection {
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    request_id: Uuid,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Plan {
    selection: Selection,
    voice_track_id: Uuid,
    source_sha256: String,
    script_id: Uuid,
    approval_id: Uuid,
    script_sha256: String,
    connection_identity: String,
    admission_sha256: String,
}

impl Plan {
    fn subject(&self) -> String {
        format!(
            "voice-alignment/1|{}|{}|{}|{}|{}|{}|{}|{}",
            self.selection.request_id,
            self.voice_track_id,
            self.source_sha256,
            self.script_id,
            self.approval_id,
            self.script_sha256,
            self.connection_identity,
            self.admission_sha256
        )
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RunRequest {
    expected: Plan,
    measurement_grant: Uuid,
    save_grant: Uuid,
}

#[derive(Serialize)]
pub(super) struct RunFailure {
    schema: &'static str,
    request_id: Uuid,
    certainty: &'static str,
    message: String,
}

fn current_project(state: &AppState, selection: Selection) -> Result<Project, String> {
    let project = state
        .service
        .project(selection.project_id)
        .map_err(|_| "The project is unavailable for voice alignment.".to_owned())?;
    if project.generation != selection.generation || project.revision != selection.revision {
        return Err("Refresh the saved project before measuring a different revision.".into());
    }
    Ok(project)
}

struct AlignmentContext {
    project: Project,
    connection: ProductionConnection,
    coordinator: ProductionCoordinator,
    intent: VoiceAlignmentIntent,
    admission: AdmittedVoiceAlignment,
    plan: Plan,
}

async fn context(
    owner: &mut OwnerInvocation,
    state: &AppState,
    selection: Selection,
) -> Result<AlignmentContext, String> {
    let project = current_project(state, selection)?;
    let intent = VoiceAlignmentIntent::from_saved_project(&project, selection.request_id)
        .map_err(|error| error.message)?;
    let approval = project
        .approved_voice_alignment_script(intent.transcript_version, &intent.transcript_text)
        .map_err(|error| error.to_string())?;
    let track = project
        .audio
        .voice_tracks
        .iter()
        .find(|track| track.id == intent.voice_track_id)
        .ok_or_else(|| "The original voice take is unavailable.".to_owned())?;
    let path = selected_connection_path(state, project.id)?.ok_or_else(|| {
        "Select an owner-provisioned Semwright connection before measuring voice.".to_owned()
    })?;
    let connection = ProductionConnection::load(path)
        .map_err(|_| "The selected Semwright connection could not be verified.".to_owned())?;
    if connection.resource != project.resource_key() {
        return Err("The selected Semwright connection belongs to another project.".into());
    }
    let coordinator = ProductionCoordinator::with_receipt_custody(
        state.service.clone(),
        connection.clone(),
        &state.production_receipt_custody,
    )
    .map_err(|_| "The selected Semwright connection could not be admitted.".to_owned())?;
    owner.finish_phase();
    let admission = coordinator.admit_voice_alignment().await;
    owner.begin_phase()?;
    let current = current_project(state, selection)?;
    runtime_doctor::require_cli_connection(&state.runtime_connections, &current, &connection)?;
    let admission = admission.map_err(|error| error.message)?;
    let plan = Plan {
        selection,
        admission_sha256: admission.identity().into(),
        voice_track_id: intent.voice_track_id,
        source_sha256: track.source_sha256.clone(),
        script_id: approval.script_id,
        approval_id: approval.approval_id,
        script_sha256: motionwright_domain::script_sha256(&intent.transcript_text),
        connection_identity: connection.identity().map_err(|_| {
            "The selected Semwright connection identity could not be verified.".to_owned()
        })?,
    };
    Ok(AlignmentContext {
        project,
        connection,
        coordinator,
        intent,
        admission,
        plan,
    })
}

pub(super) async fn preflight(
    mut owner: OwnerInvocation,
    state: &AppState,
    selection: Selection,
) -> Result<Plan, String> {
    context(&mut owner, state, selection)
        .await
        .map(|ready| ready.plan)
}

pub(super) async fn run(
    mut owner: OwnerInvocation,
    state: &AppState,
    request: RunRequest,
) -> Result<(), RunFailure> {
    let selection = request.expected.selection;
    let not_started = |message| RunFailure {
        schema: "motionwright.voice-alignment-failure/1",
        request_id: selection.request_id,
        certainty: "not_started",
        message,
    };
    let unconfirmed = || RunFailure {
        schema: "motionwright.voice-alignment-failure/1",
        request_id: selection.request_id,
        certainty: "outcome_unknown",
        message:
            "Voice alignment could not be confirmed. Refresh and inspect the original request."
                .into(),
    };
    let AlignmentContext {
        project,
        connection,
        coordinator,
        intent,
        admission,
        plan,
    } = context(&mut owner, state, selection)
        .await
        .map_err(not_started)?;
    if request.expected != plan {
        return Err(not_started(
            "The voice, approval or runtime changed after inspection.".into(),
        ));
    }
    runtime_doctor::require_cli_connection(&state.runtime_connections, &project, &connection)
        .map_err(not_started)?;
    let scope = EffectScope::project(project.id, project.generation, project.revision);
    let subject = plan.subject();
    state
        .effect_grants
        .consume(
            request.measurement_grant,
            EffectKind::RenderLocal,
            scope,
            &subject,
        )
        .map_err(not_started)?;
    state
        .effect_grants
        .consume(request.save_grant, EffectKind::ProjectEdit, scope, &subject)
        .map_err(not_started)?;
    let cancelled = AtomicBool::new(false);
    let mut result = coordinator
        .prepare_voice_alignment_for_admission(
            project.id,
            &project.stamp(),
            intent,
            admission,
            &cancelled,
        )
        .await
        .map_err(|_| unconfirmed())?;
    owner.finish_phase();
    let current_admission = coordinator.admit_voice_alignment().await;
    owner.begin_phase().map_err(|_| unconfirmed())?;
    let current = current_project(state, selection).map_err(|_| unconfirmed())?;
    runtime_doctor::require_cli_connection(&state.runtime_connections, &current, &connection)
        .map_err(|_| unconfirmed())?;
    if current_admission.map_err(|_| unconfirmed())?.identity() != plan.admission_sha256 {
        return Err(unconfirmed());
    }
    coordinator
        .apply_qualified_voice_alignment(&mut result, &cancelled)
        .map_err(|_| unconfirmed())?;
    Ok(())
}
