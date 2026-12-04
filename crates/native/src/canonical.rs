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
const ROOT: &str = "motionwright-data";
pub(crate) const PROVENANCE_COMMAND: &str = "project.asset.provenance";
pub(crate) const OBSERVE_GRAPH_MOUNT: &str = "providers.mount.observe";
pub(crate) const RECONCILE_PROJECT: &str = "project.asset.reconcile_native";
pub(crate) const RECORD_MASTER: &str = "project.asset.record_native_master";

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

pub(crate) fn project_graph_projection_digest(
    project: &Project,
) -> NativeResult<graph::composition::Digest> {
    // Use the Store's exact authored encoding for both source and result observations.
    let snapshot = serde_json::value::to_raw_value(project)
        .map_err(|error| value_error("Could not encode the saved project for Graph", error))?;
    Ok(graph::composition::Digest::of_bytes(
        snapshot.get().as_bytes(),
    ))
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
struct CanonicalProvenanceHop {
    asset: graph::LogicalAssetId,
    label: String,
    used_revision: graph::AssetRevision,
    observed_revision: Option<graph::AssetRevision>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct CanonicalDependencyPath {
    inputs: Vec<CanonicalProvenanceHop>,
    reason: graph::ProvenanceReason,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct CanonicalDependencyCauses {
    paths: Vec<CanonicalDependencyPath>,
    incomplete: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CanonicalNativeProvenance {
    schema: String,
    subject_generation: Option<String>,
    subject_revision: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    subject_sha256: Option<graph::composition::Digest>,
    view: graph::ProvenanceView,
    inputs: Vec<CanonicalProvenanceInput>,
    #[serde(skip_serializing_if = "Option::is_none")]
    dependency_causes: Option<CanonicalDependencyCauses>,
}

impl CanonicalNativeProvenance {
    fn dependency_paths_match(&self) -> bool {
        use graph::ProvenanceReason::*;

        self.dependency_causes.as_ref().is_none_or(|causes| {
            causes.paths.len() <= 24
                && causes.paths.iter().all(|path| {
                    let Some(first) = path.inputs.first() else {
                        return false;
                    };
                    let mut assets = std::collections::BTreeSet::new();
                    assets.insert(&self.view.asset.asset.id);
                    let traversed = path.inputs.len()
                        - usize::from(matches!(
                            path.reason,
                            InputChanged { .. } | InputMissing { .. }
                        ));
                    path.inputs.len() <= 8
                    && path
                        .inputs
                        .iter()
                        .all(|hop| !hop.label.is_empty() && assets.insert(&hop.asset))
                    && path.inputs[..traversed].iter().all(|hop| {
                        hop.observed_revision.as_ref() == Some(&hop.used_revision)
                    })
                    && self.inputs.iter().any(|input| {
                        input.asset == first.asset
                            && input.label == first.label
                            && input.used_revision == first.used_revision
                            && input.observed_revision == first.observed_revision
                    })
                    && self.view.reasons.iter().any(
                        |reason| matches!(reason, InputStale { asset } if asset == &first.asset),
                    )
                    && match &path.reason {
                        InputChanged { asset } | InputMissing { asset } => {
                            path.inputs.len() > 1
                                && path.inputs.last().is_some_and(|hop| &hop.asset == asset)
                        }
                        DeterminantChanged { .. } | OutputDiverged | VerificationFailed => true,
                        _ => false,
                    }
                })
        })
    }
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
    // A read may describe an earlier saved revision in this generation.
    // A readback that confirms a write must instead match the exact head.
    let saved_project_revision = subject != project.id
        || match report.subject_revision.as_deref() {
            Some(value) => value.parse::<u64>().is_ok_and(|revision| {
                revision <= project.revision && revision.to_string() == value
            }),
            None => report.view.asset.knowledge.freshness != graph::Freshness::Current,
        };
    if response.graph_schema != graph::SCHEMA_VERSION
        || !exact_generation
        || !saved_project_revision
        || report.schema != "semwright.native-graph-provenance/1"
        || !exact_locator
        || pins.len() != report.inputs.len()
        || !report.dependency_paths_match()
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
    query_native_provenance(client, project, subject).await
}

/// A completed master selected from durable receipts in the owner's saved project.
pub struct SavedMasterGraphTarget {
    pub(crate) project_id: uuid::Uuid,
    pub(crate) generation: uuid::Uuid,
    pub(crate) head_revision: u64,
    pub(crate) source_revision: u64,
    pub(crate) connection: String,
    pub(crate) receipt_id: uuid::Uuid,
    pub(crate) sha256: graph::composition::Digest,
}

/// Query Graph for the exact retained master. A locator alone cannot establish
/// the identity of an observed native output.
pub async fn read_saved_master_provenance(
    client: &crate::production::ProductionClient,
    project: &Project,
    target: SavedMasterGraphTarget,
) -> NativeResult<(graph::ProjectId, CanonicalNativeProvenance)> {
    check_saved_master_scope(client, project, &target)?;
    let (id, result) = query_native_provenance(client, project, target.receipt_id).await?;
    if result.subject_revision.as_deref() != Some(target.source_revision.to_string().as_str())
        || result.subject_sha256.as_ref() != Some(&target.sha256)
        || result.view.producer.is_none()
    {
        return Err(graph_protocol(
            "Graph evidence does not match the original master revision and digest",
        ));
    }
    Ok((id, result))
}

fn check_saved_master_scope(
    client: &crate::production::ProductionClient,
    project: &Project,
    target: &SavedMasterGraphTarget,
) -> NativeResult<()> {
    if client.connection().resource != project.resource_key()
        || client.connection().identity()? != target.connection
        || project.id != target.project_id
        || project.generation != target.generation
        || project.revision != target.head_revision
    {
        return Err(Error::new(
            ErrorCode::StaleReference,
            "Saved master Graph scope changed",
        ));
    }
    Ok(())
}

async fn query_native_provenance(
    client: &crate::production::ProductionClient,
    project: &Project,
    subject: uuid::Uuid,
) -> NativeResult<(graph::ProjectId, CanonicalNativeProvenance)> {
    let resource = project.resource_key();
    let stable_id = subject.to_string();
    let mut request = json!({
        "root": ROOT,
        "native": {"provider": PROVIDER, "resource": resource, "stable_id": stable_id},
        "limit": 64
    });
    let decode = |response: crate::production::BrokerResult| {
        let data = response
            .value
            .get("data")
            .cloned()
            .ok_or_else(|| graph_protocol("Canonical provenance data is absent"))?;
        decode_native_provenance(data, project, subject)
    };
    let original = decode(
        client
            .execute(PROVENANCE_COMMAND, request.clone(), false)
            .await?,
    )?;
    if original.1.dependency_causes.is_some()
        || !original
            .1
            .view
            .reasons
            .iter()
            .any(|reason| matches!(reason, graph::ProvenanceReason::InputStale { .. }))
    {
        return Ok(original);
    }

    // Older Brokers reject the optional field. Their first response still supplies
    // the original direct evidence for this exact native selection.
    request["native"]["dependency_causes"] = json!(true);
    match client.execute(PROVENANCE_COMMAND, request, false).await {
        Ok(response) => {
            let extended = decode(response)?;
            if extended.0 != original.0 {
                return Err(graph_protocol(
                    "Graph project changed while reading dependency causes",
                ));
            }
            Ok(extended)
        }
        Err(error) if error.code == ErrorCode::InvalidArgument => Ok(original),
        Err(error) => Err(error),
    }
}

/// A short-lived, Broker-issued binding for an exact saved project version.
pub struct NativeProjectGraphMount {
    binding: String,
    connection: String,
    version: ResourceVersion,
}

fn graph_protocol(message: &'static str) -> Error {
    Error::new(ErrorCode::ProtocolMismatch, message)
}

/// Observe the protected project mount before the desktop admits a Graph write.
pub async fn observe_project_graph_mount(
    client: &crate::production::ProductionClient,
    project: &Project,
) -> NativeResult<NativeProjectGraphMount> {
    let version = project_version(project)?;
    if client.connection().resource != version.resource {
        return Err(Error::new(
            ErrorCode::PolicyDenied,
            "Graph mount is outside the selected project",
        ));
    }
    let response = client
        .execute(
            OBSERVE_GRAPH_MOUNT,
            json!({"provider":PROVIDER,"root":ROOT}),
            false,
        )
        .await?;
    let mount = &response.value["data"];
    let binding = mount["binding_ref"]
        .as_str()
        .filter(|value| {
            !value.is_empty() && value.len() <= 512 && !value.chars().any(char::is_control)
        })
        .ok_or_else(|| graph_protocol("The Graph mount binding is missing"))?;
    if mount["provider"].as_str() != Some(PROVIDER)
        || mount["mount"]["root"].as_str() != Some(ROOT)
        || mount["mount"]["read"].as_bool() != Some(true)
        || mount["provider_generation"].as_u64().is_none()
        || !mount["admission_ttl_ms"]
            .as_u64()
            .is_some_and(|ttl| ttl > 0)
    {
        return Err(graph_protocol(
            "The selected Graph mount could not be verified",
        ));
    }
    Ok(NativeProjectGraphMount {
        binding: binding.to_owned(),
        connection: client.connection().identity()?,
        version,
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GraphWriteResponse {
    project: graph::ProjectId,
    graph_schema: u32,
    result: graph::AssetView,
}

/// Record a retained master under the selected owner mount and verify its Graph readback.
pub async fn record_saved_master_provenance(
    client: &crate::production::ProductionClient,
    project: &Project,
    target: SavedMasterGraphTarget,
    mount: NativeProjectGraphMount,
) -> NativeResult<(graph::ProjectId, CanonicalNativeProvenance)> {
    check_saved_master_scope(client, project, &target)?;
    if mount.connection != target.connection || project_version(project)? != mount.version {
        return Err(Error::new(
            ErrorCode::StaleReference,
            "Saved master Graph mount changed",
        ));
    }
    let response = client.execute(
        RECORD_MASTER,
        json!({
            "root":ROOT, "binding_ref":mount.binding, "resource":project.resource_key(),
            "generation":project.generation, "revision":project.revision, "receipt_id":target.receipt_id,
        }),
        true,
    ).await?;
    let original = checked_graph_write(response.value["data"].clone())?;
    let (graph_project, provenance) = read_saved_master_provenance(client, project, target)
        .await
        .map_err(|error| error.uncertain())?;
    check_written_revision(&original, &graph_project, &provenance)?;
    Ok((graph_project, provenance))
}

fn checked_graph_write(data: Value) -> NativeResult<GraphWriteResponse> {
    let original: GraphWriteResponse = serde_json::from_value(data)
        .map_err(|_| graph_protocol("The Graph acknowledgement was malformed").uncertain())?;
    if original.graph_schema != graph::SCHEMA_VERSION
        || original.result.tombstoned
        || original.result.latest_revision.is_none()
    {
        return Err(graph_protocol("The Graph acknowledgement was incomplete").uncertain());
    }
    Ok(original)
}

fn check_written_revision(
    original: &GraphWriteResponse,
    graph_project: &graph::ProjectId,
    provenance: &CanonicalNativeProvenance,
) -> NativeResult<()> {
    if graph_project != &original.project
        || provenance.view.asset.asset != original.result.asset
        || provenance.view.asset.latest_revision != original.result.latest_revision
    {
        return Err(
            graph_protocol("Graph readback differs from the recorded revision").uncertain(),
        );
    }
    Ok(())
}

/// Record only the exact version for which the owner obtained the mount binding.
/// Confirm the acknowledgement with a separate, strictly read-only Graph query.
pub async fn reconcile_native_project(
    client: &crate::production::ProductionClient,
    project: &Project,
    mount: NativeProjectGraphMount,
) -> NativeResult<(graph::ProjectId, CanonicalNativeProvenance)> {
    let resource = project.resource_key();
    if client.connection().resource != resource
        || client.connection().identity()? != mount.connection
        || project_version(project)? != mount.version
    {
        return Err(Error::new(
            ErrorCode::StaleReference,
            "Graph reconciliation scope changed after mount observation",
        ));
    }
    let response = client
        .execute(
            RECONCILE_PROJECT,
            json!({
                "root": ROOT, "binding_ref": mount.binding, "resource": resource,
                "generation": project.generation, "revision": project.revision,
            }),
            true,
        )
        .await?;
    let original = checked_graph_write(response.value["data"].clone())?;
    let (graph_project, provenance) = read_native_provenance(client, project, project.id)
        .await
        .map_err(|error| error.uncertain())?;
    check_written_revision(&original, &graph_project, &provenance)?;
    if provenance.view.asset.knowledge.freshness != graph::Freshness::Current
        || provenance.subject_revision.as_deref() != Some(project.revision.to_string().as_str())
    {
        return Err(
            graph_protocol("Graph readback differs from the recorded revision").uncertain(),
        );
    }
    Ok((graph_project, provenance))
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
        let mut project = Project::new("Retained Graph project").unwrap();
        project.revision = 2;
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
        current["result"]["subject_revision"] = json!("01");
        assert!(decode_native_provenance(current.clone(), &project, project.id).is_err());
        current["result"]["subject_revision"] = json!(project.revision.to_string());
        assert!(decode_native_provenance(current.clone(), &project, project.id).is_ok());
        current["result"]["subject_revision"] = json!("1");
        let (_, earlier) = decode_native_provenance(current, &project, project.id).unwrap();
        assert_eq!(earlier.subject_revision.as_deref(), Some("1"));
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
        let mut detached = proven.clone();
        detached["result"]["dependency_causes"] = json!({"incomplete":false,"paths":[{
            "inputs":[{"asset":graph::LogicalAssetId::new(),"label":"Unrelated",
                "used_revision":graph::AssetRevision::new(),"observed_revision":null}],
            "reason":{"kind":"output_diverged"}
        }]});
        assert!(decode_native_provenance(detached, &project, project.id).is_err());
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
