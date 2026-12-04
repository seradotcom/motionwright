use motionwright_domain::Project;
use semwright_native_sdk::{
    Error, ErrorCode, Result as NativeResult, Value,
    cooperation::ResourceVersion,
    effects_readback::{SpecificationInput, prepare_spec},
    graph_adapter::{native_locator, revision_candidate},
    json,
};
use semwright_project_graph as graph;
use serde::{Deserialize, Serialize};

const PROVIDER: &str = "driver:motionwright";

fn graph_error(error: graph::GraphError) -> Error {
    Error::new(
        ErrorCode::InvalidArgument,
        format!("Canonical Project Graph adapter rejected Motionwright projection: {error}"),
    )
}

fn value_error(context: &'static str, error: impl std::fmt::Display) -> Error {
    Error::new(ErrorCode::InvalidArgument, format!("{context}: {error}"))
}

/// Exact application-owned project state used only as an untrusted Graph projection.
/// Canonical freshness is established later by a trusted Project Graph owner.
pub fn project_projection(project: &Project) -> NativeResult<Value> {
    serde_json::to_value(project).map_err(|error| {
        value_error(
            "Motionwright project projection could not be encoded",
            error,
        )
    })
}

/// Construct the Native SDK resource version for the current application-owned revision.
pub fn project_version(project: &Project) -> NativeResult<ResourceVersion> {
    let version = ResourceVersion {
        resource: project.resource_key(),
        generation: project.generation.to_string(),
        revision: semwright_native_sdk::cooperation::RevisionToken::new(
            project.revision.to_string(),
        )?,
    };
    version.validate()?;
    Ok(version)
}

/// Prepare an untrusted candidate for canonical Project Graph admission.
///
/// This function deliberately does not create Project Graph authority. The canonical
/// project/asset identifiers and binding generation must already come from the trusted
/// Graph owner, while provider_session must come from the authenticated Driver Host
/// channel. Returning this value never means CURRENT, STALE or admitted.
pub fn prepare_project_graph_candidate(
    project: &Project,
    canonical_project: &graph::ProjectId,
    canonical_asset: graph::LogicalAssetId,
    binding_generation: u64,
    provider_session: &str,
    observed_unix_ms: u64,
) -> NativeResult<Value> {
    let version = project_version(project)?;
    let projection = project_projection(project)?;
    let locator = native_locator(PROVIDER, &project.id.to_string(), &project.resource_key())
        .map_err(graph_error)?;
    let candidate = revision_candidate(
        canonical_project,
        canonical_asset,
        binding_generation,
        PROVIDER,
        provider_session,
        &version,
        &projection,
        observed_unix_ms,
        graph::Coverage::complete(),
        true,
    )
    .map_err(graph_error)?;

    Ok(json!({
        "schema_version": "motionwright-canonical-graph-candidate/1",
        "authority": "candidate_only",
        "provider": PROVIDER,
        "application_resource": project.resource_key(),
        "application_generation": project.generation.to_string(),
        "application_revision": project.revision.to_string(),
        "locator": locator,
        "candidate": candidate
    }))
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CanonicalProvenanceInput {
    asset: graph::LogicalAssetId,
    label: String,
    used_revision: graph::AssetRevision,
    observed_revision: Option<graph::AssetRevision>,
    requires_reconcile: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CanonicalNativeProvenance {
    schema: String,
    subject_generation: Option<String>,
    subject_revision: Option<String>,
    view: graph::ProvenanceView,
    inputs: Vec<CanonicalProvenanceInput>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GraphReadResponse {
    project: graph::ProjectId,
    graph_schema: u32,
    result: CanonicalNativeProvenance,
}

fn decode_native_provenance(
    value: Value,
    project: &Project,
    subject: uuid::Uuid,
) -> NativeResult<(graph::ProjectId, CanonicalNativeProvenance)> {
    let resource = project.resource_key();
    let stable_id = subject.to_string();
    let response: GraphReadResponse = serde_json::from_value(value)
        .map_err(|error| value_error("Malformed canonical provenance", error))?;
    let report = &response.result;
    let exact_locator = matches!(
        &report.view.asset.asset.locator,
        Some(graph::DurableLocator::Native { resource: target, stable_id: selected, .. })
            if target.provider == PROVIDER && target.resource == resource && selected == &stable_id
    );
    let pins = report
        .view
        .producer
        .as_ref()
        .map_or(&[][..], |producer| producer.inputs.as_slice());
    let exact_generation = match &report.subject_generation {
        Some(observed) => observed == &project.generation.to_string(),
        None => {
            report.view.asset.latest_revision.is_none()
                && report.view.producer.is_none()
                && report.view.asset.knowledge.freshness == graph::Freshness::Unknown
        }
    };
    // Graph can be current relative to a previously admitted project head.
    // The active project claim needs the exact application revision as well.
    let exact_head = subject != project.id
        || report.view.asset.knowledge.freshness != graph::Freshness::Current
        || report.subject_revision.as_deref() == Some(project.revision.to_string().as_str());
    if response.graph_schema != graph::SCHEMA_VERSION
        || !exact_generation
        || !exact_head
        || report.schema != "semwright.native-graph-provenance/1"
        || !exact_locator
        || pins.len() != report.inputs.len()
        || !pins
            .iter()
            .zip(&report.inputs)
            .all(|(pin, input)| pin.asset == input.asset && pin.revision == input.used_revision)
    {
        return Err(Error::new(
            ErrorCode::ProtocolMismatch,
            "Canonical provenance differs from the requested native locator, version or visible inputs",
        ));
    }
    Ok((response.project, response.result))
}

/// Read one retained native locator through the owner-selected Broker. A
/// successful reply conveys Graph evidence only for the matched locator.
pub async fn read_native_provenance(
    client: &crate::production::ProductionClient,
    project: &Project,
    subject: uuid::Uuid,
) -> NativeResult<(graph::ProjectId, CanonicalNativeProvenance)> {
    let resource = project.resource_key();
    if client.connection().resource != resource
        || (subject != project.id && !project.assets.iter().any(|asset| asset.id == subject))
    {
        return Err(Error::new(
            ErrorCode::PolicyDenied,
            "Native provenance is outside the selected project",
        ));
    }
    let stable_id = subject.to_string();
    let response = client
        .execute(
            "project.asset.provenance",
            json!({
                "root":"motionwright-data",
                "native":{"provider":PROVIDER,"resource":resource,"stable_id":stable_id},
                "limit":64
            }),
            false,
        )
        .await?;
    let data = response.value.get("data").cloned().ok_or_else(|| {
        Error::new(
            ErrorCode::ProtocolMismatch,
            "Canonical provenance data is absent",
        )
    })?;
    decode_native_provenance(data, project, subject)
}

/// Prepare Semwright's protected Effects specification from canonical JSON input.
///
/// The returned specification contains no verdict and confers no execution authority.
/// Protected readback/admission must still run under the Semwright-owned verification
/// path against immutable admitted artifacts.
pub fn prepare_effect_spec(input: Value) -> NativeResult<Value> {
    let definition: SpecificationInput = serde_json::from_value(input)
        .map_err(|error| value_error("Canonical Effects input is malformed", error))?;
    let spec = prepare_spec(definition)
        .map_err(|error| value_error("Canonical Effects specification was rejected", error))?;
    serde_json::to_value(spec).map_err(|error| {
        value_error(
            "Canonical Effects specification could not be encoded",
            error,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use semwright_effect_conformance::{
        ObservedValue, Predicate,
        composition::{Digest, ExecutionStatus, Owner, PrincipalBinding},
    };
    use semwright_native_sdk::effects_readback::{
        ArtifactBinding, PropertyCheck, SPEC_SCHEMA, ScalarKind, Selector, SpecificationInput,
    };

    #[test]
    fn graph_candidate_is_untrusted_exact_revision_projection() {
        let project_id = graph::ProjectId::new();
        let asset_id = graph::LogicalAssetId::new();
        let mut first_project = Project::new("Graph fixture").unwrap();
        let first = prepare_project_graph_candidate(
            &first_project,
            &project_id,
            asset_id.clone(),
            1,
            "authenticated-motionwright-session",
            1,
        )
        .unwrap();

        assert_eq!(first["authority"], "candidate_only");
        assert_eq!(first["provider"], PROVIDER);
        assert_eq!(first["application_revision"], "0");

        first_project.title = "Graph fixture revised".into();
        first_project.revision = 1;
        let second = prepare_project_graph_candidate(
            &first_project,
            &project_id,
            asset_id,
            1,
            "authenticated-motionwright-session",
            2,
        )
        .unwrap();

        assert_eq!(second["application_revision"], "1");
        assert_ne!(
            first["candidate"]["fingerprint"],
            second["candidate"]["fingerprint"]
        );
        assert_ne!(
            first["candidate"]["observation"]["id"],
            second["candidate"]["observation"]["id"]
        );
    }

    #[test]
    fn canonical_native_provenance_requires_exact_locator_and_original_inputs() {
        let project = Project::new("Retained Graph project").unwrap();
        let resource = project.resource_key();
        let stable_id = project.id.to_string();
        let graph_project = graph::ProjectId::new();
        let principal = PrincipalBinding::Named("motionwright-test-owner".into());
        let mut state = graph::ProjectGraph::new(graph_project.clone(), principal.clone()).unwrap();
        let access = graph::ProjectAccess::authorized(
            Owner {
                session: "graph-provenance-test".into(),
                principal,
            },
            graph_project.clone(),
            None,
            true,
            Digest::of_bytes(b"selected-native-source"),
        )
        .unwrap();
        let asset = graph::LogicalAssetId::new();
        state
            .register(
                &access,
                graph::Asset {
                    id: asset.clone(),
                    label: "Saved source".into(),
                    resource_type: "native-project".into(),
                    locator: Some(native_locator(PROVIDER, &stable_id, &resource).unwrap()),
                },
            )
            .unwrap();
        let proven = json!({
            "project": graph_project, "graph_schema": graph::SCHEMA_VERSION,
            "result": {
                "schema":"semwright.native-graph-provenance/1",
                "subject_generation":project.generation,
                "view":state.provenance(&access, &asset, 64).unwrap(),
                "inputs":[]
            }
        });
        let report = decode_native_provenance(proven.clone(), &project, project.id).unwrap();
        let mut replacement = project.clone();
        replacement.generation = uuid::Uuid::new_v4();
        assert!(decode_native_provenance(proven.clone(), &replacement, replacement.id).is_err());

        let mut current = proven.clone();
        current["result"]["view"]["asset"]["knowledge"]["freshness"] = json!("current");
        current["result"]["view"]["asset"]["latest_revision"] = json!(graph::AssetRevision::new());
        current["result"]["subject_revision"] = json!((project.revision + 1).to_string());
        assert!(decode_native_provenance(current.clone(), &project, project.id).is_err());
        current["result"]["subject_revision"] = json!(project.revision.to_string());
        assert!(decode_native_provenance(current, &project, project.id).is_ok());
        let mut legacy = proven.clone();
        legacy["result"]
            .as_object_mut()
            .unwrap()
            .remove("subject_generation");
        assert!(decode_native_provenance(legacy.clone(), &project, project.id).is_ok());
        legacy["result"]["view"]["asset"]["latest_revision"] = json!(graph::AssetRevision::new());
        assert!(decode_native_provenance(legacy, &project, project.id).is_err());
        assert_eq!(report.0, graph_project);
        assert_eq!(report.1.view.asset.asset.id, asset);
        assert!(decode_native_provenance(proven.clone(), &project, uuid::Uuid::new_v4()).is_err());
        let mut forged = proven;
        forged["result"]["inputs"] = json!([{
            "asset": asset, "label": "Unrecorded source",
            "used_revision": graph::AssetRevision::new(),
            "observed_revision": null, "requires_reconcile": false
        }]);
        assert!(decode_native_provenance(forged, &project, project.id).is_err());
    }

    #[test]
    fn effect_preparation_uses_canonical_spec_without_minting_a_verdict() {
        let bytes = br#"{"duration_frames":120}"#;
        let input = SpecificationInput {
            owner: Owner {
                session: "motionwright-effects-test".into(),
                principal: PrincipalBinding::Named("motionwright-test-owner".into()),
            },
            request_id: "motionwright_effect_one".into(),
            source_digest: Digest::of_bytes(b"motionwright-source"),
            runtime_digest: Digest::of_bytes(b"motionwright-runtime"),
            declared_producer_execution_status: ExecutionStatus::Unknown,
            application_roots: vec!["/tmp/motionwright-application".into()],
            artifacts: vec![ArtifactBinding {
                slot: "manifest".into(),
                path: "artifact.json".into(),
                sha256: Digest::of_bytes(bytes),
                bytes: bytes.len() as u64,
                mime_type: "application/json".into(),
            }],
            checks: vec![PropertyCheck {
                id: "duration_frames".into(),
                artifact_slot: "manifest".into(),
                selector: Selector::Json {
                    pointer: "/duration_frames".into(),
                    scalar: ScalarKind::Number {
                        units: "frame".into(),
                    },
                },
                predicate: Predicate::Equals {
                    expected: ObservedValue::Number {
                        value: 120.0,
                        units: "frame".into(),
                    },
                },
            }],
        };

        let prepared = prepare_effect_spec(serde_json::to_value(input).unwrap()).unwrap();
        assert_eq!(prepared["schema_version"], SPEC_SCHEMA);
        assert!(prepared.get("verdict").is_none());
        assert_eq!(
            prepared["definition"]["request_id"],
            "motionwright_effect_one"
        );
    }
}
