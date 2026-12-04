//! Snapshot-bound exports and inspected portable bundle admission.
use super::*;
use motionwright_domain::RendererKind;
use std::collections::BTreeMap;

#[cfg(any(target_os = "linux", target_os = "macos"))]
#[path = "bundle_export_unix.rs"]
mod bundle_export;
#[cfg(windows)]
#[path = "bundle_export_windows.rs"]
mod bundle_export;

const MAX_PROJECT_ARCHIVE_BYTES: u64 = 32 * 1024 * 1024;

const BUNDLE_FINGERPRINT_DOMAIN: &[u8] = b"motionwright.bundle-inspection.v1\0";

/// Identifies the exact manifest bytes that were inspected. This is an input
/// precondition, not an authorization token or permission to retry an operation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct BundleFingerprint(String);

impl BundleFingerprint {
    pub fn from_sha256(value: impl Into<String>) -> Result<Self> {
        let value = value.into();
        validate_digest(&value).map_err(|_| {
            StorageError::InvalidBackup("bundle fingerprint must be a lowercase SHA-256".into())
        })?;
        Ok(Self(value))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    fn of_manifest_bytes(bytes: &[u8]) -> Self {
        Self(hex::encode(
            Sha256::new()
                .chain_update(BUNDLE_FINGERPRINT_DOMAIN)
                .chain_update(bytes)
                .finalize(),
        ))
    }
}

impl TryFrom<String> for BundleFingerprint {
    type Error = StorageError;

    fn try_from(value: String) -> Result<Self> {
        Self::from_sha256(value)
    }
}

impl From<BundleFingerprint> for String {
    fn from(value: BundleFingerprint) -> Self {
        value.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InspectedProjectBundle {
    pub plan: BundleImportPlan,
    pub fingerprint: BundleFingerprint,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub migration_notes: Vec<String>,
    /// Renderer intent from the inspected source, including saved branches.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub required_renderers: Vec<RendererKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_materials: Option<PortableExternalMaterials>,
}

/// Display labels for declared requirements outside the bundle. The counts
/// keep larger projects inspectable without including source paths in the reply.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PortableExternalMaterials {
    pub fonts: Vec<String>,
    pub native_editors: Vec<String>,
    pub omitted_fonts: usize,
    pub omitted_editors: usize,
}

fn material_label(value: &str) -> Option<String> {
    let label = value
        .split(|character: char| {
            character.is_whitespace() || character.is_control() || character == '\u{feff}'
        })
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (!label.is_empty()).then_some(label)
}

fn external_materials(project: &Project) -> Option<PortableExternalMaterials> {
    const DISPLAY_LIMIT: usize = 16;
    let bundled_assets: BTreeSet<_> = project
        .assets
        .iter()
        .filter(|asset| asset.content_sha256.is_some())
        .map(|asset| format!("asset:{}", asset.id))
        .collect();
    let states = project.branch_workspaces.iter().flat_map(|branch| {
        [&branch.base_state, &branch.current_state]
            .into_iter()
            .map(|state| (&state.visual_language, &state.production_design))
    });
    let mut fonts = BTreeSet::new();
    let mut editors = BTreeSet::new();
    for (language, design) in
        std::iter::once((&project.visual_language, &project.production_design)).chain(states)
    {
        fonts.extend(language.fonts.iter().filter_map(|font| {
            if bundled_assets.contains(&font.source) {
                return None;
            }
            material_label(&font.family)
        }));
        editors.extend(
            design
                .capsules
                .iter()
                .filter_map(|capsule| material_label(&capsule.native_editor_hint)),
        );
    }
    if fonts.is_empty() && editors.is_empty() {
        return None;
    }
    Some(PortableExternalMaterials {
        omitted_fonts: fonts.len().saturating_sub(DISPLAY_LIMIT),
        omitted_editors: editors.len().saturating_sub(DISPLAY_LIMIT),
        fonts: fonts.into_iter().take(DISPLAY_LIMIT).collect(),
        native_editors: editors.into_iter().take(DISPLAY_LIMIT).collect(),
    })
}

fn required_renderers(project: &Project) -> Vec<RendererKind> {
    let branch_scenes = project.branch_workspaces.iter().flat_map(|branch| {
        branch
            .base_state
            .scenes
            .iter()
            .chain(&branch.current_state.scenes)
    });
    let mut renderers = Vec::new();
    for scene in project.scenes.iter().chain(branch_scenes) {
        if !renderers.contains(&scene.renderer) {
            renderers.push(scene.renderer.clone());
        }
    }
    renderers
}

/// A read-only lookup of the exact inspected manifest in this Store.
/// It does not retain a source path, replay an import or authorize any effect.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BundleImportRecoveryRequest {
    pub project_id: Uuid,
    pub fingerprint: BundleFingerprint,
}

/// Existing SQLite/CAS commit identity. The current document is read separately,
/// so recovering an import cannot replace edits saved after that commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BundleImportCommit {
    pub operation_id: Uuid,
    pub project_id: Uuid,
    pub generation: Uuid,
    pub fingerprint: BundleFingerprint,
}

/// Product content admission over the exact bytes that storage has hashed.
/// The prefix is bounded, immutable, and from that same complete credential
/// scan. Every asset alias comes from the captured manifest. Implementations
/// must use actual_size to distinguish a bounded prefix from a complete file.
/// This is an input policy, never an authorization grant or retry permission.
pub trait BundleAssetAdmission {
    fn prefix_limit(&self) -> usize;

    /// A separate bounded original is needed only after font classification.
    /// The ordinary prefix, including SVG admission, keeps its existing limit.
    fn font_export_prefix_limit(&self) -> usize {
        self.prefix_limit()
    }

    fn validate(
        &self,
        prefix: &[u8],
        actual_size: u64,
        aliases: &[&motionwright_domain::Asset],
    ) -> Result<()>;

    /// Product inspection for a font selected by storage from the same captured
    /// descriptor and Project. Storage first enforces copy/source declarations.
    /// A plain structural admission can never certify original font contents.
    fn validate_font_export(
        &self,
        _project: &Project,
        _prefix: &[u8],
        _descriptor: &BlobDescriptor,
        _aliases: &[&motionwright_domain::Asset],
    ) -> Result<()> {
        Err(StorageError::InvalidBackup(
            "portable font export requires original font content inspection".into(),
        ))
    }
}

// The legacy Store APIs enforce storage structure, digests and credentials.
// Product entry points must explicitly supply their content admission policy.
pub(super) struct StructuralBundleAdmission;

impl BundleAssetAdmission for StructuralBundleAdmission {
    fn prefix_limit(&self) -> usize {
        0
    }

    fn validate(
        &self,
        _prefix: &[u8],
        _actual_size: u64,
        _aliases: &[&motionwright_domain::Asset],
    ) -> Result<()> {
        Ok(())
    }
}

// Classification selects the existing font inspector; it does not parse or
// admit a font. A declaration or alias may tighten the classification.
fn portable_font_export_required(
    project: &Project,
    prefix: &[u8],
    descriptor: &BlobDescriptor,
    aliases: &[&motionwright_domain::Asset],
) -> bool {
    let font_header = [
        b"\0\x01\0\0".as_slice(),
        b"OTTO",
        b"ttcf",
        b"wOFF",
        b"wOF2",
        b"true",
        b"typ1",
    ]
    .iter()
    .any(|signature| prefix.starts_with(signature));
    font_header
        || aliases.iter().any(|asset| {
            let media_type = asset.media_type.to_ascii_lowercase();
            media_type.starts_with("font/")
                || matches!(
                    media_type.as_str(),
                    "application/font-sfnt"
                        | "application/font-woff"
                        | "application/x-font-ttf"
                        | "application/x-font-opentype"
                        | "application/x-font-woff"
                        | "application/vnd.ms-opentype"
                        | "application/vnd.ms-fontobject"
                )
                || project
                    .visual_language
                    .fonts
                    .iter()
                    .any(|right| right.source == format!("asset:{}", asset.id.hyphenated()))
        })
        || project
            .production_design
            .font_portable_copies
            .iter()
            .any(|declaration| declaration.content_sha256 == descriptor.sha256)
}

/// Storage always enforces the recorded source conditions before calling a
/// product inspector. Supplying a permissive inspector cannot skip this check.
fn validate_recorded_portable_font_copy(
    project: &Project,
    descriptor: &BlobDescriptor,
    aliases: &[&motionwright_domain::Asset],
) -> Result<()> {
    use motionwright_domain::{FontPortableCopyPermission, RightsStatus};
    if aliases.is_empty()
        || aliases
            .iter()
            .any(|asset| asset.content_sha256.as_deref() != Some(descriptor.sha256.as_str()))
    {
        return Err(StorageError::InvalidBackup(
            "portable font has no exact captured asset alias".into(),
        ));
    }
    let declarations: Vec<_> = project
        .production_design
        .font_portable_copies
        .iter()
        .filter(|declaration| declaration.content_sha256 == descriptor.sha256)
        .collect();
    if declarations
        .iter()
        .any(|declaration| declaration.permission == FontPortableCopyPermission::Prohibited)
    {
        return Err(StorageError::InvalidBackup(
            "portable copy of these original font bytes is recorded as prohibited".into(),
        ));
    }
    // The declaration covers these exact bytes through one current source, not
    // an alias spelling. A prohibition remains effective after an asset is
    // detached or a second alias is attached. An old Allow for a detached asset
    // does not authorize a newly attached alias. A descriptive alias without a
    // FontRight neither supplies a permission nor cancels an existing one.
    let current: Vec<_> = declarations
        .into_iter()
        .filter(|declaration| aliases.iter().any(|asset| asset.id == declaration.asset_id))
        .collect();
    if current.is_empty() {
        return Err(StorageError::InvalidBackup(
            "portable font requires an explicit source-bound copy declaration".into(),
        ));
    }
    for alias in aliases {
        let source = format!("asset:{}", alias.id.hyphenated());
        if project
            .visual_language
            .fonts
            .iter()
            .any(|right| right.source == source && right.rights_status != RightsStatus::Cleared)
        {
            return Err(StorageError::InvalidBackup(
                "a captured font alias has restricted or unknown use rights".into(),
            ));
        }
    }
    for declaration in current {
        declaration.validate()?;
        if declaration.permission != FontPortableCopyPermission::Allowed {
            return Err(StorageError::InvalidBackup(
                "portable font has no recorded permission to copy".into(),
            ));
        }
        let source = format!("asset:{}", declaration.asset_id.hyphenated());
        if !project
            .visual_language
            .fonts
            .iter()
            .any(|right| right.source == source && right.rights_status == RightsStatus::Cleared)
        {
            return Err(StorageError::InvalidBackup(
                "portable font copy declaration has no cleared current FontRight source".into(),
            ));
        }
    }
    Ok(())
}

/// The Store identity needed to prepare a portable import outside SQLite.
pub struct ProjectBundleImportTarget {
    blob_root: PathBuf,
    store_id: Uuid,
    database_id: String,
}

/// Validated, private captures for one import into the originating Store.
pub struct PreparedProjectBundleImport {
    target: ProjectBundleImportTarget,
    backup: ProjectBackup,
    staged: Vec<StagedFileImport>,
    fingerprint: BundleFingerprint,
}

impl ProjectBundleImportTarget {
    pub fn prepare_bundle(
        self,
        source: &Path,
        expected: Option<&BundleFingerprint>,
        admission: &impl BundleAssetAdmission,
        check_target: impl FnOnce(Uuid) -> Result<()>,
    ) -> Result<PreparedProjectBundleImport> {
        let bytes = read_bundle_manifest_bytes(source)?;
        let fingerprint = BundleFingerprint::of_manifest_bytes(&bytes);
        if expected.is_some_and(|expected| expected != &fingerprint) {
            return Err(StorageError::InvalidBackup(
                "bundle manifest changed after inspection".into(),
            ));
        }
        // Fingerprinting and parsing consume the same capture.
        let manifest: ProjectBundleManifest = serde_json::from_slice(&bytes)?;
        Store::validate_bundle_with_target(source, &manifest, admission, check_target)?;
        let staged = self.capture_bundle_blobs(source, &manifest, admission)?;
        Ok(PreparedProjectBundleImport {
            target: self,
            backup: manifest.backup,
            staged,
            fingerprint,
        })
    }

    pub fn prepare_migrated_archive(
        self,
        project: Project,
        originals: &BTreeMap<String, Vec<u8>>,
        fingerprint: &BundleFingerprint,
        admission: &impl BundleAssetAdmission,
        check_target: impl FnOnce(Uuid) -> Result<()>,
    ) -> Result<PreparedProjectBundleImport> {
        let (backup, _) = Store::validate_migrated_archive(
            project,
            originals,
            fingerprint,
            admission,
            check_target,
        )?;
        let mut staged = Vec::with_capacity(originals.len());
        for (digest, bytes) in originals {
            let capture = file_import::stage_reader_from_root(
                &self.blob_root,
                self.store_id,
                bytes.as_slice(),
                bytes.len() as u64,
                cas_retention::CapturePurpose::BundleImport,
                None,
            )?;
            if capture.descriptor().sha256 != *digest
                || capture.descriptor().size_bytes != bytes.len() as u64
            {
                return Err(StorageError::InvalidBlobDigest);
            }
            staged.push(capture);
        }
        Ok(PreparedProjectBundleImport {
            target: self,
            backup,
            staged,
            fingerprint: fingerprint.clone(),
        })
    }

    fn capture_bundle_blobs(
        &self,
        source: &Path,
        manifest: &ProjectBundleManifest,
        admission: &impl BundleAssetAdmission,
    ) -> Result<Vec<StagedFileImport>> {
        let mut staged = Vec::with_capacity(manifest.blobs.len());
        for blob in &manifest.blobs {
            let path = bundle_member_path(source, &blob.relative_path, "portable bundle blob")
                .map_err(|error| portable_media_read_error(error, &blob.sha256))?;
            let input = file_import::open_regular_import_source(&path, blob.size_bytes)
                .map_err(|error| portable_media_read_error(error, &blob.sha256))?;
            let captured = file_import::stage_reader_from_root(
                &self.blob_root,
                self.store_id,
                input,
                blob.size_bytes,
                cas_retention::CapturePurpose::BundleImport,
                Some(&path),
            )?;
            if captured.descriptor().sha256 != blob.sha256
                || captured.descriptor().size_bytes != blob.size_bytes
            {
                return Err(StorageError::InvalidBackup(
                    "captured blob differs from bundle manifest".into(),
                ));
            }
            // Rehash and inspect the same retained stream from this private
            // capture. A prior source-path inspection cannot authorize it.
            let (descriptor, prefix) = inspect_portable_file_with_prefix(
                captured.path(),
                "captured portable asset",
                blob.size_bytes,
                admission.prefix_limit(),
            )?;
            if descriptor != *captured.descriptor() {
                return Err(StorageError::InvalidBackup(
                    "captured blob changed during content admission".into(),
                ));
            }
            admit_bundle_blob(admission, &prefix, &descriptor, &manifest.backup.project)?;
            staged.push(captured);
        }
        Ok(staged)
    }
}

/// A portable export's captured document, history and CAS location.
/// Copying the admitted snapshot needs no live SQLite connection or transaction.
pub struct PreparedProjectBundleExport {
    backup: ProjectBackup,
    blob_root: PathBuf,
}

impl ProjectBackup {
    /// Preferences removed from the current document remain in the original
    /// journal and need the same disclosure consent as live preferences.
    fn includes_private_creative_state(&self) -> bool {
        self.project.includes_private_creative_state()
            || self.events.iter().any(|event| {
                matches!(
                    &event.change,
                    Change::SetTasteProfile { profile: Some(_) }
                        | Change::RecordCreativeDecision { .. }
                        | Change::SelectStoryOrderWithReason { .. }
                        | Change::SelectCanvasLayoutWithReason { .. }
                        | Change::ApplyBrandCampaign { .. }
                )
            })
    }
}

impl PreparedProjectBundleExport {
    pub fn publish_with_admission(
        self,
        destination: &Path,
        admission: &impl BundleAssetAdmission,
    ) -> Result<ProjectBundleManifest> {
        self.publish_with_admission_checked(destination, admission, || Ok(()))
    }

    /// Acquire the caller's publication permit after the snapshot and staged
    /// bytes are verified. The permit lives through the exclusive rename.
    pub fn publish_with_admission_checked<P>(
        self,
        destination: &Path,
        admission: &impl BundleAssetAdmission,
        admit_publication: impl FnOnce() -> std::io::Result<P>,
    ) -> Result<ProjectBundleManifest> {
        self.publish_with_consent_checked(destination, admission, || false, admit_publication)
    }

    /// A trusted product caller may confirm private disclosure on the same
    /// captured backup before any destination staging.
    pub fn publish_with_consent_checked<P>(
        self,
        destination: &Path,
        admission: &impl BundleAssetAdmission,
        approve_private: impl FnOnce() -> bool,
        admit_publication: impl FnOnce() -> std::io::Result<P>,
    ) -> Result<ProjectBundleManifest> {
        PreparedProjectBundleExport::publish_snapshot(
            &self.blob_root,
            self.backup,
            destination,
            admission,
            approve_private,
            |_| admit_publication(),
        )
    }

    /// Verify an existing bundle against the captured project and journal.
    pub fn verify_existing_with_admission(
        self,
        source: &Path,
        admission: &impl BundleAssetAdmission,
    ) -> Result<VerifiedProjectBundle> {
        Store::verify_existing_project_bundle(source, admission, |_| Ok(self.backup))
    }
}

impl Store {
    /// Read a bounded manifest first, then compare it to an owner-bound Store
    /// snapshot. The caller's capture lock need not cover member verification.
    pub fn verify_existing_project_bundle(
        source: &Path,
        admission: &impl BundleAssetAdmission,
        capture: impl FnOnce(&RevisionStamp) -> Result<ProjectBackup>,
    ) -> Result<VerifiedProjectBundle> {
        let bytes = read_bundle_manifest_bytes(source)?;
        let manifest: ProjectBundleManifest = serde_json::from_slice(&bytes)?;
        Store::validate_bundle_header(&manifest)?;
        validate_backup(&manifest.backup)?;
        let original = capture(&manifest.backup.project.stamp())?;
        if manifest.backup.project != original.project || manifest.backup.events != original.events
        {
            return Err(StorageError::InvalidBackup(
                "existing bundle does not match the saved project and journal".into(),
            ));
        }
        let total_blob_bytes = Store::verify_bundle_blob_bytes(source, &manifest, admission)?;
        if read_bundle_manifest_bytes(source)? != bytes {
            return Err(StorageError::InvalidBackup(
                "bundle manifest changed during verification".into(),
            ));
        }
        Ok(VerifiedProjectBundle {
            project_id: manifest.backup.project.id,
            generation: manifest.backup.project.generation,
            revision: manifest.backup.project.revision,
            event_count: manifest.backup.events.len(),
            blob_count: manifest.blobs.len(),
            total_blob_bytes,
        })
    }

    /// Capture a bundle at an optional exact revision before releasing the Store.
    pub fn prepare_project_bundle_export(
        &mut self,
        id: Uuid,
        expected: Option<&RevisionStamp>,
    ) -> Result<PreparedProjectBundleExport> {
        Ok(PreparedProjectBundleExport {
            backup: self.export_project_snapshot(id, expected)?,
            blob_root: self.blob_root.clone(),
        })
    }

    /// Read the authorized document and its journal in one SQLite snapshot.
    pub fn export_project_at(
        &mut self,
        id: Uuid,
        expected: &RevisionStamp,
    ) -> Result<ProjectBackup> {
        self.export_project_snapshot(id, Some(expected))
    }

    /// Export precisely the checked snapshot, even if another connection edits
    /// the project while its immutable source bytes are being copied.
    pub fn export_project_bundle_at(
        &mut self,
        id: Uuid,
        expected: &RevisionStamp,
        destination: impl AsRef<Path>,
    ) -> Result<ProjectBundleManifest> {
        let backup = self.export_project_snapshot(id, Some(expected))?;
        self.export_captured_bundle(backup, destination.as_ref())
    }

    /// Export the single captured snapshot with product content admission.
    /// This does not add an operation grant or replace the ordinary source stamp.
    pub fn export_project_bundle_with_admission(
        &mut self,
        id: Uuid,
        destination: impl AsRef<Path>,
        admission: &impl BundleAssetAdmission,
    ) -> Result<ProjectBundleManifest> {
        let destination = destination.as_ref();
        check_bundle_destination(destination)?;
        self.prepare_project_bundle_export(id, None)?
            .publish_with_admission(destination, admission)
    }

    pub fn export_project_bundle_at_with_admission(
        &mut self,
        id: Uuid,
        expected: &RevisionStamp,
        destination: impl AsRef<Path>,
        admission: &impl BundleAssetAdmission,
    ) -> Result<ProjectBundleManifest> {
        self.prepare_project_bundle_export(id, Some(expected))?
            .publish_with_admission(destination.as_ref(), admission)
    }

    /// Recheck an existing export against the saved project and its journal.
    /// This reads the selected folder without publishing or importing it.
    pub fn verify_project_bundle_export_at_with_admission(
        &mut self,
        id: Uuid,
        expected: &RevisionStamp,
        source: &Path,
        admission: &impl BundleAssetAdmission,
    ) -> Result<VerifiedProjectBundle> {
        Self::verify_existing_project_bundle(source, admission, |source| {
            self.capture_bundle_verification_snapshot(id, expected, source)
        })
    }

    /// The source stamp came from the selected manifest. Only the current
    /// generation can authorize an earlier saved project and journal prefix.
    pub fn capture_bundle_verification_snapshot(
        &mut self,
        id: Uuid,
        head: &RevisionStamp,
        source: &RevisionStamp,
    ) -> Result<ProjectBackup> {
        if source.resource != head.resource || source.generation != head.generation {
            return Err(StorageError::GenerationConflict);
        }
        if source.revision > head.revision {
            return Err(StorageError::InvalidBackup(
                "existing bundle is newer than the saved project".into(),
            ));
        }
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Deferred)?;
        let backup = Self::bundle_backup_in_snapshot(&tx, id, Some(head), Some(source.revision))?;
        tx.commit()?;
        Ok(backup)
    }

    pub fn inspect_project_bundle_with_fingerprint(
        &self,
        source: impl AsRef<Path>,
    ) -> Result<InspectedProjectBundle> {
        self.inspect_project_bundle_with_fingerprint_and_admission(
            source,
            &StructuralBundleAdmission,
        )
    }

    /// Inspect without staging files, applying content policy to each member.
    pub fn inspect_project_bundle_with_admission(
        &self,
        source: impl AsRef<Path>,
        admission: &impl BundleAssetAdmission,
    ) -> Result<BundleImportPlan> {
        self.inspect_project_bundle_with_fingerprint_and_admission(source, admission)
            .map(|inspected| inspected.plan)
    }

    pub fn inspect_project_bundle_with_fingerprint_and_admission(
        &self,
        source: impl AsRef<Path>,
        admission: &impl BundleAssetAdmission,
    ) -> Result<InspectedProjectBundle> {
        Self::inspect_bundle_source(source.as_ref(), admission, |id| {
            self.check_import_destination(id)
        })
    }

    /// Capture and inspect a portable source without holding the caller's
    /// Store lock. The destination is checked before and after media readback.
    pub fn inspect_bundle_source(
        source: &Path,
        admission: &impl BundleAssetAdmission,
        check_target: impl Fn(Uuid) -> Result<()>,
    ) -> Result<InspectedProjectBundle> {
        let bytes = read_bundle_manifest_bytes(source)?;
        let fingerprint = BundleFingerprint::of_manifest_bytes(&bytes);
        let manifest: ProjectBundleManifest = serde_json::from_slice(&bytes)?;
        let plan = Self::validate_bundle_with_target(source, &manifest, admission, &check_target)?;
        check_target(plan.project.project_id)?;
        if read_bundle_manifest_bytes(source)? != bytes {
            return Err(StorageError::InvalidBackup(
                "bundle manifest changed during inspection".into(),
            ));
        }
        Ok(InspectedProjectBundle {
            plan,
            fingerprint,
            migration_notes: vec![],
            required_renderers: required_renderers(&manifest.backup.project),
            external_materials: external_materials(&manifest.backup.project),
        })
    }

    /// Read one bounded, credential-checked original through the same
    /// retained-file admission used for portable members. No Store is mutated.
    pub fn read_project_archive_source(source: &Path) -> Result<Vec<u8>> {
        let mut bytes = Vec::new();
        let input =
            checked_portable_source(source, "legacy project archive", MAX_PROJECT_ARCHIVE_BYTES)?;
        transfer_portable_bytes_with_credential_check(
            input,
            &mut bytes,
            MAX_PROJECT_ARCHIVE_BYTES,
            Some("legacy project archive"),
        )?;
        Ok(bytes)
    }

    /// Inspect a locally converted snapshot and its exact original byte set.
    pub fn inspect_migrated_project_archive(
        &self,
        project: Project,
        originals: &BTreeMap<String, Vec<u8>>,
        fingerprint: BundleFingerprint,
        migration_notes: Vec<String>,
        admission: &impl BundleAssetAdmission,
    ) -> Result<InspectedProjectBundle> {
        Self::inspect_migrated_archive_source(
            project,
            originals,
            fingerprint,
            migration_notes,
            admission,
            |id| self.check_import_destination(id),
        )
    }

    pub fn inspect_migrated_archive_source(
        project: Project,
        originals: &BTreeMap<String, Vec<u8>>,
        fingerprint: BundleFingerprint,
        migration_notes: Vec<String>,
        admission: &impl BundleAssetAdmission,
        check_target: impl Fn(Uuid) -> Result<()>,
    ) -> Result<InspectedProjectBundle> {
        let (backup, plan) = Self::validate_migrated_archive(
            project,
            originals,
            &fingerprint,
            admission,
            &check_target,
        )?;
        check_target(plan.project.project_id)?;
        Ok(InspectedProjectBundle {
            plan,
            fingerprint,
            migration_notes,
            required_renderers: required_renderers(&backup.project),
            external_materials: external_materials(&backup.project),
        })
    }

    /// Publish captures through the existing managed import operation and its
    /// recoverable SQLite marker. The fingerprint must name the original archive.
    pub fn import_migrated_project_archive(
        &mut self,
        project: Project,
        originals: &BTreeMap<String, Vec<u8>>,
        fingerprint: &BundleFingerprint,
        admission: &impl BundleAssetAdmission,
    ) -> Result<Project> {
        let prepared = self
            .project_bundle_import_target()
            .prepare_migrated_archive(project, originals, fingerprint, admission, |id| {
                self.check_import_destination(id)
            })?;
        self.commit_prepared_bundle_import(prepared, || Ok(()))
    }

    /// Capture the identity needed for preparation without lending out SQLite.
    pub fn project_bundle_import_target(&self) -> ProjectBundleImportTarget {
        ProjectBundleImportTarget {
            blob_root: self.blob_root.clone(),
            store_id: self.cas_store_id,
            database_id: self.cas_database_id.clone(),
        }
    }

    /// Recheck target and caller authority before starting CAS publication.
    pub fn commit_prepared_bundle_import<P>(
        &mut self,
        prepared: PreparedProjectBundleImport,
        admit_publication: impl FnOnce() -> std::io::Result<P>,
    ) -> Result<Project> {
        let target = &prepared.target;
        if target.blob_root != self.blob_root
            || target.store_id != self.cas_store_id
            || target.database_id != self.cas_database_id
        {
            return Err(StorageError::UnsafeSourcePath(
                "prepared portable import belongs to a different Store".into(),
            ));
        }
        self.check_import_destination(prepared.backup.project.id)?;
        let _permit = admit_publication()?;
        self.publish_bundle_captures(
            &prepared.backup,
            &prepared.staged,
            prepared.fingerprint.as_str(),
            || {},
        )
    }

    fn validate_migrated_archive(
        project: Project,
        originals: &BTreeMap<String, Vec<u8>>,
        fingerprint: &BundleFingerprint,
        admission: &impl BundleAssetAdmission,
        check_target: impl FnOnce(Uuid) -> Result<()>,
    ) -> Result<(ProjectBackup, BundleImportPlan)> {
        if originals.is_empty()
            || originals.len() > MAX_BUNDLE_BLOBS
            || !originals.contains_key(fingerprint.as_str())
            || admission.prefix_limit() as u64 > MAX_BUNDLE_MANIFEST_BYTES
            || project.revision != 0
        {
            return Err(StorageError::InvalidBackup(
                "invalid migrated archive inputs".into(),
            ));
        }
        let total_blob_bytes = originals
            .values()
            .try_fold(0_u64, |total, bytes| total.checked_add(bytes.len() as u64))
            .ok_or_else(|| {
                StorageError::InvalidBackup("legacy archive byte total overflowed".into())
            })?;
        if total_blob_bytes > MAX_PROJECT_ARCHIVE_BYTES * 2 {
            return Err(StorageError::BlobTooLarge {
                size: total_blob_bytes,
                limit: MAX_PROJECT_ARCHIVE_BYTES * 2,
            });
        }
        let expected = project
            .assets
            .iter()
            .map(|asset| {
                asset
                    .content_sha256
                    .as_deref()
                    .ok_or(StorageError::InvalidBlobDigest)
            })
            .collect::<Result<BTreeSet<_>>>()?;
        if !expected
            .into_iter()
            .eq(originals.keys().map(String::as_str))
        {
            return Err(StorageError::InvalidBackup(
                "legacy archive asset set is incomplete".into(),
            ));
        }
        let payload_sha256 = backup_digest(
            PROJECT_BACKUP_FORMAT_VERSION,
            STORAGE_SCHEMA_VERSION,
            &project,
            &[],
        )?;
        let exported_at = project.updated_at.to_rfc3339();
        let backup = ProjectBackup {
            format_version: PROJECT_BACKUP_FORMAT_VERSION,
            source_storage_schema: STORAGE_SCHEMA_VERSION,
            exported_at,
            project,
            events: vec![],
            payload_sha256,
        };
        ensure_backup_secret_free(&backup, Some(MAX_BUNDLE_MANIFEST_BYTES))?;
        let project = backup_import_plan(&backup, check_target)?;
        for (digest, bytes) in originals {
            // Revalidate metadata, the complete owned byte set and each admitted
            // prefix before a capture or import intent can exist.
            validate_digest(digest)?;
            ensure_secret_free_bytes(bytes, "legacy archived source asset")?;
            let sha256 = hex::encode(Sha256::digest(bytes));
            if sha256 != *digest {
                return Err(StorageError::InvalidBlobDigest);
            }
            let size_bytes = bytes.len() as u64;
            let descriptor = BlobDescriptor { sha256, size_bytes };
            let prefix = &bytes[..bytes.len().min(admission.prefix_limit())];
            admit_bundle_blob(admission, prefix, &descriptor, &backup.project)?;
        }
        Ok((
            backup,
            BundleImportPlan {
                project,
                blob_count: originals.len(),
                total_blob_bytes,
            },
        ))
    }

    /// Revalidate all private captures before publishing any member.
    pub fn import_project_bundle_with_admission(
        &mut self,
        source: impl AsRef<Path>,
        admission: &impl BundleAssetAdmission,
    ) -> Result<Project> {
        self.import_bundle_capture_with_admission(source.as_ref(), None, admission)
    }

    pub fn import_project_bundle_inspected_with_admission(
        &mut self,
        source: impl AsRef<Path>,
        expected: &BundleFingerprint,
        admission: &impl BundleAssetAdmission,
    ) -> Result<Project> {
        self.import_bundle_capture_with_admission(source.as_ref(), Some(expected), admission)
    }

    /// Compare the original inspection before staging or publishing any bytes.
    /// A missing result from an earlier call never authorizes a retry here.
    pub fn import_project_bundle_inspected(
        &mut self,
        source: impl AsRef<Path>,
        expected: &BundleFingerprint,
    ) -> Result<Project> {
        self.import_bundle_capture(source.as_ref(), Some(expected))
    }

    pub(super) fn import_bundle_capture(
        &mut self,
        source: &Path,
        expected: Option<&BundleFingerprint>,
    ) -> Result<Project> {
        self.import_bundle_capture_with_admission(source, expected, &StructuralBundleAdmission)
    }

    fn import_bundle_capture_with_admission(
        &mut self,
        source: &Path,
        expected: Option<&BundleFingerprint>,
        admission: &impl BundleAssetAdmission,
    ) -> Result<Project> {
        let prepared = self.project_bundle_import_target().prepare_bundle(
            source,
            expected,
            admission,
            |id| self.check_import_destination(id),
        )?;
        self.commit_prepared_bundle_import(prepared, || Ok(()))
    }

    #[cfg(test)]
    fn import_validated_bundle(
        &mut self,
        source: &Path,
        manifest: &ProjectBundleManifest,
        admission: &impl BundleAssetAdmission,
    ) -> Result<Project> {
        self.import_validated_bundle_after_check(source, manifest, admission, || {})
    }

    // Private test seams bind the exact manifest object supplied by the test.
    // Product callers above bind the original single manifest-byte capture.
    #[cfg(test)]
    fn import_validated_bundle_after_check(
        &mut self,
        source: &Path,
        manifest: &ProjectBundleManifest,
        admission: &impl BundleAssetAdmission,
        after_check: impl FnOnce(),
    ) -> Result<Project> {
        let fingerprint = BundleFingerprint::of_manifest_bytes(&serde_json::to_vec(manifest)?);
        self.import_validated_bundle_bound(
            source,
            manifest,
            admission,
            fingerprint.as_str(),
            after_check,
        )
    }

    #[cfg(test)]
    fn import_validated_bundle_bound(
        &mut self,
        source: &Path,
        manifest: &ProjectBundleManifest,
        admission: &impl BundleAssetAdmission,
        source_fingerprint: &str,
        after_check: impl FnOnce(),
    ) -> Result<Project> {
        // Validate every private capture before any publication. Recovery is
        // product maintenance, never a side effect of read-only inspection.
        let staged = self.capture_bundle_blobs(source, manifest, admission)?;
        self.publish_bundle_captures(&manifest.backup, &staged, source_fingerprint, after_check)
    }

    fn publish_bundle_captures(
        &mut self,
        backup: &ProjectBackup,
        staged: &[StagedFileImport],
        source_fingerprint: &str,
        after_check: impl FnOnce(),
    ) -> Result<Project> {
        self.preflight_bundle_blob_destinations(staged)?;
        let _ = self.recover_cas(CasRetentionPolicy::default());
        let intent = self.begin_bundle_import(backup, staged, source_fingerprint)?;
        let result = self.import_project_with_publication(backup, intent.as_ref(), |blob_root| {
            after_check();
            for captured in staged {
                if let Some(intent) = &intent {
                    intent.publish(captured)?;
                } else {
                    file_import::publish_file_import_under_root(blob_root, captured)?;
                }
                #[cfg(test)]
                crate::apply_crash_tests::bundle_checkpoint(
                    backup.project.id,
                    "after_member_publication",
                );
            }
            #[cfg(test)]
            if intent.is_some() {
                crate::cas_retention_process_tests::checkpoint(
                    blob_root,
                    "import_after_publication",
                );
            }
            Ok(())
        });
        if result.is_ok()
            && let Some(intent) = intent
        {
            // Commit is authoritative even if control finalization fails.
            let _ = intent.finish_committed();
        }
        result
    }

    fn preflight_bundle_blob_destinations(&self, staged: &[StagedFileImport]) -> Result<()> {
        for captured in staged {
            let expected = captured.descriptor();
            match self.checked_existing_blob_path(&expected.sha256) {
                Ok(path) => {
                    if hash_portable_file(&path, expected.size_bytes)? != *expected {
                        return Err(StorageError::InvalidBlobDigest);
                    }
                }
                Err(StorageError::BlobMissing { .. }) => {}
                Err(error) => return Err(error),
            }
        }
        Ok(())
    }

    #[cfg(test)]
    fn capture_bundle_blobs(
        &self,
        source: &Path,
        manifest: &ProjectBundleManifest,
        admission: &impl BundleAssetAdmission,
    ) -> Result<Vec<StagedFileImport>> {
        self.project_bundle_import_target()
            .capture_bundle_blobs(source, manifest, admission)
    }

    pub(super) fn export_project_snapshot(
        &mut self,
        id: Uuid,
        expected: Option<&RevisionStamp>,
    ) -> Result<ProjectBackup> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let backup = Self::bundle_backup_in_snapshot(&tx, id, expected, None)?;
        tx.commit()?;
        Ok(backup)
    }

    fn bundle_backup_in_snapshot(
        tx: &Connection,
        id: Uuid,
        expected: Option<&RevisionStamp>,
        source_revision: Option<u64>,
    ) -> Result<ProjectBackup> {
        let (generation, revision, title, json): (String, i64, String, String) = tx
            .query_row(
                "SELECT generation,revision,title,document_json FROM projects WHERE id=?1",
                [id.to_string()],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .optional()?
            .ok_or(StorageError::NotFound)?;
        let project: Project = serde_json::from_str(&json)?;
        project.validate()?;
        if project.id != id
            || project.generation.is_nil()
            || project.generation.to_string() != generation
            || i64::try_from(project.revision).ok() != Some(revision)
            || project.title != title
        {
            return Err(StorageError::InvalidBackup(
                "stored project authority columns differ from the document".into(),
            ));
        }
        if let Some(expected) = expected {
            if project.resource_key() != expected.resource
                || project.generation != expected.generation
            {
                return Err(StorageError::GenerationConflict);
            }
            if project.revision != expected.revision {
                return Err(StorageError::Conflict {
                    expected: expected.revision,
                    actual: project.revision,
                });
            }
        }

        let through = source_revision.filter(|source| *source < project.revision);
        let project = if let Some(source) = through {
            super::apply_receipt_binding::historical_project_in_snapshot(tx, &project, source)?
                .ok_or_else(|| {
                    StorageError::InvalidBackup(
                        "the original saved revision is unavailable for bundle verification".into(),
                    )
                })?
        } else {
            project
        };
        let through = through.map(|revision| revision as i64);
        let events = {
            let mut stmt = tx.prepare(
                "SELECT revision,kind,payload_json,created_at FROM events
                 WHERE project_id=?1 AND (?2 IS NULL OR revision<=?2)
                 ORDER BY revision ASC",
            )?;
            let mapped = stmt.query_map(params![id.to_string(), through], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })?;
            let mut events = Vec::new();
            for row in mapped {
                let (revision, kind, payload, created_at) = row?;
                if kind != "change" {
                    return Err(StorageError::InvalidBackup(
                        "export source contains an original event with non-change kind".into(),
                    ));
                }
                events.push(ProjectEvent {
                    revision: u64::try_from(revision).map_err(|_| {
                        StorageError::InvalidBackup("event revision is negative".into())
                    })?,
                    change: serde_json::from_str(&payload)?,
                    created_at,
                });
            }
            events
        };

        let payload_sha256 = backup_digest(
            PROJECT_BACKUP_FORMAT_VERSION,
            STORAGE_SCHEMA_VERSION,
            &project,
            &events,
        )?;
        let backup = ProjectBackup {
            format_version: PROJECT_BACKUP_FORMAT_VERSION,
            source_storage_schema: STORAGE_SCHEMA_VERSION,
            exported_at: UtcTimestamp::now().to_rfc3339(),
            project,
            events,
            payload_sha256,
        };
        validate_backup(&backup)?;
        Ok(backup)
    }

    pub(super) fn export_captured_bundle(
        &self,
        backup: ProjectBackup,
        destination: &Path,
    ) -> Result<ProjectBundleManifest> {
        self.export_captured_bundle_before_publication(backup, destination, |_| {})
    }

    // Interleave an independent destination creator after all content is staged.
    // The public API supplies a no-op; the actual publication operation is shared.
    fn export_captured_bundle_before_publication(
        &self,
        backup: ProjectBackup,
        destination: &Path,
        before_publication: impl FnOnce(&Path),
    ) -> Result<ProjectBundleManifest> {
        PreparedProjectBundleExport::publish_snapshot(
            &self.blob_root,
            backup,
            destination,
            &StructuralBundleAdmission,
            || false,
            |staging| {
                before_publication(staging);
                Ok(())
            },
        )
    }
}

impl PreparedProjectBundleExport {
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    fn publish_snapshot<P>(
        _: &Path,
        _: ProjectBackup,
        _: &Path,
        _: &impl BundleAssetAdmission,
        _: impl FnOnce() -> bool,
        _: impl FnOnce(&Path) -> std::io::Result<P>,
    ) -> Result<ProjectBundleManifest> {
        Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "exclusive bundle directory publication is unsupported on this platform",
        )
        .into())
    }

    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    fn publish_snapshot<P>(
        blob_root: &Path,
        backup: ProjectBackup,
        destination: &Path,
        admission: &impl BundleAssetAdmission,
        approve_private: impl FnOnce() -> bool,
        admit_publication: impl FnOnce(&Path) -> std::io::Result<P>,
    ) -> Result<ProjectBundleManifest> {
        use std::io::Seek;

        let (parent, destination_name) = check_bundle_destination(destination)?;
        validate_backup(&backup)?;
        if backup.includes_private_creative_state() && !approve_private() {
            return Err(StorageError::PrivateCreativeExportRequiresConsent);
        }
        ensure_backup_secret_free(&backup, Some(MAX_BUNDLE_MANIFEST_BYTES))?;
        let mut digests = BTreeSet::new();
        for asset in &backup.project.assets {
            let digest = asset.content_sha256.as_deref().ok_or_else(|| {
                StorageError::InvalidBackup(format!("asset {} has no content digest", asset.id))
            })?;
            validate_digest(digest)?;
            digests.insert(digest.to_owned());
        }

        if digests.len() > MAX_BUNDLE_BLOBS {
            return Err(StorageError::InvalidBackup(
                "portable bundle contains too many blobs".into(),
            ));
        }
        // The bundle transfers these bytes alongside every saved branch.
        // Only the saved branch heads participate in the current copy decision.
        let project = &backup.project;
        let inactive_heads = || {
            project
                .branch_workspaces
                .iter()
                .filter(|workspace| workspace.branch_id != project.active_branch)
                .map(|workspace| &workspace.current_state)
        };
        let prohibited_in_branch = inactive_heads()
            .flat_map(|state| &state.production_design.font_portable_copies)
            .any(|declaration| {
                declaration.permission
                    == motionwright_domain::FontPortableCopyPermission::Prohibited
                    && digests.contains(&declaration.content_sha256)
            });
        if prohibited_in_branch {
            return Err(StorageError::InvalidBackup(
                "portable copy of original font bytes is recorded as prohibited in another saved branch".into(),
            ));
        }
        let restricted_font_sources: BTreeSet<_> = inactive_heads()
            .flat_map(|state| &state.visual_language.fonts)
            .filter(|right| right.rights_status != motionwright_domain::RightsStatus::Cleared)
            .map(|right| right.source.as_str())
            .collect();
        if !restricted_font_sources.is_empty()
            && project.assets.iter().any(|asset| {
                restricted_font_sources
                    .contains(format!("asset:{}", asset.id.hyphenated()).as_str())
            })
        {
            return Err(StorageError::InvalidBackup(
                "a captured font alias has restricted or unknown use rights in another saved branch"
                    .into(),
            ));
        }
        // Four bytes select the existing font inspector, without enlarging
        // the ordinary content-policy prefix. In particular SVG import keeps
        // its original prefix and size contract.
        let ordinary_prefix_limit = admission.prefix_limit();
        let prefix_limit = ordinary_prefix_limit.max(4);
        if prefix_limit as u64 > MAX_BUNDLE_MANIFEST_BYTES {
            return Err(StorageError::InvalidBackup(
                "portable content admission prefix exceeds its memory budget".into(),
            ));
        }
        let mut blobs = Vec::with_capacity(digests.len());
        let mut total_blob_bytes = 0_u64;
        for digest in digests {
            let source = checked_existing_blob_path_from_root(blob_root, &digest)?;
            let (descriptor, prefix) = inspect_portable_file_with_prefix(
                &source,
                "portable asset",
                MAX_BUNDLE_TOTAL_BYTES - total_blob_bytes,
                prefix_limit,
            )?;
            if descriptor.sha256 != digest {
                return Err(StorageError::InvalidBackup(
                    "stored blob digest differs from its content-addressed path".into(),
                ));
            }
            let aliases: Vec<_> = backup
                .project
                .assets
                .iter()
                .filter(|asset| asset.content_sha256.as_deref() == Some(descriptor.sha256.as_str()))
                .collect();
            if portable_font_export_required(&backup.project, &prefix, &descriptor, &aliases) {
                validate_recorded_portable_font_copy(&backup.project, &descriptor, &aliases)?;
                let font_prefix_limit = admission.font_export_prefix_limit();
                if font_prefix_limit as u64 > MAX_BUNDLE_MANIFEST_BYTES {
                    return Err(StorageError::InvalidBackup(
                        "portable font admission prefix exceeds its memory budget".into(),
                    ));
                }
                if descriptor.size_bytes > font_prefix_limit as u64 {
                    return Err(StorageError::BlobTooLarge {
                        size: descriptor.size_bytes,
                        limit: font_prefix_limit as u64,
                    });
                }
                // Reuse a complete first capture, otherwise inspect the whole
                // font through the same existing bounded reader. A second read
                // is admitted only if both SHA and size still match the first;
                // it never refreshes the source pin or the captured Project.
                let (font_descriptor, font_bytes) = if prefix.len() as u64 == descriptor.size_bytes
                {
                    (descriptor.clone(), prefix)
                } else {
                    let captured = inspect_portable_file_with_prefix(
                        &source,
                        "complete portable font original",
                        descriptor.size_bytes,
                        font_prefix_limit,
                    )?;
                    if captured.0 != descriptor {
                        return Err(StorageError::InvalidBackup(
                            "portable font changed between classification and complete inspection"
                                .into(),
                        ));
                    }
                    captured
                };
                // The callback receives the descriptor and retained bytes of
                // this verified capture; the parser never reopens a pathname.
                admission.validate_font_export(
                    &backup.project,
                    &font_bytes,
                    &font_descriptor,
                    &aliases,
                )?;
            } else {
                let ordinary_prefix = &prefix[..prefix.len().min(ordinary_prefix_limit)];
                admission.validate(ordinary_prefix, descriptor.size_bytes, &aliases)?;
            }
            total_blob_bytes += descriptor.size_bytes;
            blobs.push(PortableBlob {
                relative_path: blob_relative_path(&digest)?,
                sha256: digest,
                size_bytes: descriptor.size_bytes,
            });
        }

        let manifest = ProjectBundleManifest {
            format_version: PROJECT_BUNDLE_FORMAT_VERSION,
            created_at: UtcTimestamp::now().to_rfc3339(),
            backup,
            blobs,
        };

        let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
        if manifest_bytes.len() as u64 > MAX_BUNDLE_MANIFEST_BYTES {
            return Err(StorageError::BlobTooLarge {
                size: manifest_bytes.len() as u64,
                limit: MAX_BUNDLE_MANIFEST_BYTES,
            });
        }
        ensure_secret_free_bytes(&manifest_bytes, "portable bundle metadata")?;
        let mut staging = bundle_export::BundleExportStage::new(parent)?;

        for blob in &manifest.blobs {
            let source = checked_existing_blob_path_from_root(blob_root, &blob.sha256)?;
            let input =
                checked_portable_source(&source, "copied portable source", blob.size_bytes)?;
            let mut output = staging.create(Path::new(&blob.relative_path))?;
            let captured = copy_portable_contents(input, &mut output, blob.size_bytes)?;
            if captured.sha256 != blob.sha256 || captured.size_bytes != blob.size_bytes {
                return Err(StorageError::InvalidBackup(
                    "export source changed after blob validation".into(),
                ));
            }
            output.rewind()?;
            let copied = transfer_portable_bytes(&mut output, std::io::sink(), blob.size_bytes)?;
            if copied != captured {
                return Err(StorageError::InvalidBackup(
                    "exported blob failed readback verification".into(),
                ));
            }
        }

        let mut manifest_file = staging.create(Path::new("manifest.json"))?;
        manifest_file.write_all(&manifest_bytes)?;
        manifest_file.flush()?;
        manifest_file.sync_all()?;
        manifest_file.rewind()?;
        let saved = transfer_portable_bytes(
            &mut manifest_file,
            std::io::sink(),
            manifest_bytes.len() as u64,
        )?;
        if saved.size_bytes != manifest_bytes.len() as u64
            || saved.sha256 != hex::encode(Sha256::digest(&manifest_bytes))
        {
            return Err(StorageError::InvalidBackup(
                "exported manifest failed readback verification".into(),
            ));
        }
        drop(manifest_file);
        let _permit = admit_publication(staging.path())?;
        match staging.publish(destination_name) {
            Ok(()) => Ok(manifest),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                Err(StorageError::DestinationExists)
            }
            Err(error) => Err(error.into()),
        }
    }
}

pub(super) fn check_bundle_destination(destination: &Path) -> Result<(&Path, &std::ffi::OsStr)> {
    let destination_name = destination.file_name().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "bundle destination must name a new directory",
        )
    })?;
    let parent = destination
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));

    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    match bundle_export::check_destination_available(parent, destination_name) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err(StorageError::DestinationExists);
        }
        Err(error) => return Err(error.into()),
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    match fs::symlink_metadata(destination) {
        Ok(_) => return Err(StorageError::DestinationExists),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    Ok((parent, destination_name))
}

/// Publish the complete sibling directory only if its destination is still free.
/// Unsupported filesystem operations are errors; there is no replacing fallback.
pub fn publish_bundle_directory(staging: &Path, destination: &Path) -> Result<()> {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    let result = {
        use rustix::fs::{CWD, RenameFlags, renameat_with};
        renameat_with(CWD, staging, CWD, destination, RenameFlags::NOREPLACE)
            .map_err(std::io::Error::from)
    };
    #[cfg(windows)]
    let result = {
        use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
        let source = bundle_windows_path(staging)?;
        let target = bundle_windows_path(destination)?;
        // SAFETY: both checked buffers have no interior NUL and own their final
        // terminator. They remain alive for the synchronous call. Flags zero
        // prohibit replacement, deferred moves and cross-volume copy fallback.
        let moved = unsafe { MoveFileExW(source.as_ptr(), target.as_ptr(), 0) };
        if moved == 0 {
            Err(std::io::Error::last_os_error())
        } else {
            Ok(())
        }
    };
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    let result = {
        let _ = (staging, destination);
        Err(std::io::Error::new(
            std::io::ErrorKind::Unsupported,
            "exclusive bundle directory publication is unsupported on this platform",
        ))
    };
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(StorageError::DestinationExists)
        }
        Err(error) => Err(error.into()),
    }
}

#[cfg(windows)]
fn bundle_windows_path(path: &Path) -> std::io::Result<Vec<u16>> {
    use std::os::windows::ffi::OsStrExt;
    let mut encoded: Vec<_> = path.as_os_str().encode_wide().collect();
    if encoded.contains(&0) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "bundle publication path contains an interior NUL",
        ));
    }
    encoded.push(0);
    Ok(encoded)
}

/// The byte budget constrains the actual read, including growth after stat.
fn transfer_portable_bytes(
    input: impl Read,
    output: impl Write,
    limit: u64,
) -> Result<BlobDescriptor> {
    transfer_portable_bytes_with_credential_check(input, output, limit, None)
}

fn transfer_portable_bytes_with_credential_check(
    input: impl Read,
    mut output: impl Write,
    limit: u64,
    credential_context: Option<&str>,
) -> Result<BlobDescriptor> {
    let mut input = input.take(limit.saturating_add(1));
    let mut hasher = Sha256::new();
    let mut size_bytes = 0_u64;
    let mut buffer = [0_u8; 128 * 1024];
    let mut credentials = CredentialScan::default();
    loop {
        let read = input.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        size_bytes = size_bytes.checked_add(read as u64).ok_or_else(|| {
            StorageError::InvalidBackup("portable source byte count overflowed".into())
        })?;
        if size_bytes > limit {
            return Err(StorageError::BlobTooLarge {
                size: size_bytes,
                limit,
            });
        }
        if let Some(context) = credential_context {
            credentials.check(&buffer[..read], context)?;
        }
        output.write_all(&buffer[..read])?;
        hasher.update(&buffer[..read]);
    }
    Ok(BlobDescriptor {
        sha256: hex::encode(hasher.finalize()),
        size_bytes,
    })
}

// Retain only the content-policy prefix while acknowledging every write.
// The complete stream still establishes the digest, byte budget and secrets.
struct PortablePrefix {
    bytes: Vec<u8>,
    limit: usize,
}

impl Write for PortablePrefix {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        let retained = bytes.len().min(self.limit.saturating_sub(self.bytes.len()));
        self.bytes.extend_from_slice(&bytes[..retained]);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

pub(super) fn inspect_portable_file_with_prefix(
    path: &Path,
    context: &str,
    limit: u64,
    prefix_limit: usize,
) -> Result<(BlobDescriptor, Vec<u8>)> {
    if prefix_limit as u64 > MAX_BUNDLE_MANIFEST_BYTES {
        return Err(StorageError::InvalidBackup(
            "portable content admission prefix exceeds its memory budget".into(),
        ));
    }
    // Retain a regular non-reparse handle; do not follow a replacement leaf.
    let input = file_import::open_regular_import_source(path, limit)?;
    let mut prefix = PortablePrefix {
        bytes: Vec::with_capacity(limit.min(prefix_limit as u64) as usize),
        limit: prefix_limit,
    };
    let descriptor =
        transfer_portable_bytes_with_credential_check(input, &mut prefix, limit, Some(context))?;
    Ok((descriptor, prefix.bytes))
}

pub(super) fn admit_bundle_blob(
    admission: &impl BundleAssetAdmission,
    prefix: &[u8],
    descriptor: &BlobDescriptor,
    project: &Project,
) -> Result<()> {
    let aliases: Vec<_> = project
        .assets
        .iter()
        .filter(|asset| asset.content_sha256.as_deref() == Some(descriptor.sha256.as_str()))
        .collect();
    admission.validate(prefix, descriptor.size_bytes, &aliases)
}

fn checked_portable_source(path: &Path, context: &str, limit: u64) -> Result<File> {
    let size = ensure_regular_file(path, context)?.len();
    if size > limit {
        return Err(StorageError::BlobTooLarge { size, limit });
    }
    // Preserve the context-specific pathname refusal, then let the existing
    // importer validate the opened leaf. Each copy/readback is an independent
    // retained-file read and still verifies its own digest and byte count.
    file_import::open_regular_import_source(path, limit)
}

pub(super) fn hash_portable_file(path: &Path, limit: u64) -> Result<BlobDescriptor> {
    let input = checked_portable_source(path, "hashed portable source", limit)?;
    transfer_portable_bytes(input, std::io::sink(), limit)
}

#[cfg(test)]
pub(super) fn inspect_portable_file(
    path: &Path,
    context: &str,
    limit: u64,
) -> Result<BlobDescriptor> {
    let input = checked_portable_source(path, context, limit)?;
    transfer_portable_bytes_with_credential_check(input, std::io::sink(), limit, Some(context))
}

#[cfg(test)]
fn copy_portable_file(source: &Path, target: &Path, limit: u64) -> Result<BlobDescriptor> {
    let input = checked_portable_source(source, "copied portable source", limit)?;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options.open(target)?;
    copy_portable_contents(input, &mut output, limit)
}

fn copy_portable_contents(input: File, output: &mut File, limit: u64) -> Result<BlobDescriptor> {
    let descriptor = transfer_portable_bytes_with_credential_check(
        input,
        &mut *output,
        limit,
        Some("copied portable asset"),
    )?;
    output.flush()?;
    output.sync_all()?;
    Ok(descriptor)
}

pub(super) fn read_bundle_manifest_bytes(source: &Path) -> Result<Vec<u8>> {
    let path = bundle_member_path(source, "manifest.json", "portable bundle manifest")?;
    let size = ensure_regular_file(&path, "portable bundle manifest")?.len();
    if size > MAX_BUNDLE_MANIFEST_BYTES {
        return Err(StorageError::BlobTooLarge {
            size,
            limit: MAX_BUNDLE_MANIFEST_BYTES,
        });
    }
    // The file can grow after metadata inspection. Never perform an unbounded
    // read and never parse a truncated prefix as a complete manifest.
    let mut bytes = Vec::with_capacity(size as usize);
    checked_portable_source(&path, "portable bundle manifest", MAX_BUNDLE_MANIFEST_BYTES)?
        .take(MAX_BUNDLE_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_BUNDLE_MANIFEST_BYTES {
        return Err(StorageError::BlobTooLarge {
            size: bytes.len() as u64,
            limit: MAX_BUNDLE_MANIFEST_BYTES,
        });
    }
    ensure_secret_free_bytes(&bytes, "portable bundle metadata")?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::Asset;
    use rusqlite::types::Value;

    #[test]
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    fn a_private_story_choice_in_the_journal_alone_blocks_publication() {
        let change = Change::SelectStoryOrderWithReason {
            proposal_set_id: Uuid::now_v7(),
            proposal_id: Uuid::now_v7(),
            decision_id: Uuid::now_v7(),
            author: "Fixture editor".into(),
            rationale: "An original private reason retained only in the journal.".into(),
            rejected: vec![],
        };
        assert_private_choice_journal_blocks_publication(change);
    }

    #[test]
    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    fn a_private_visual_choice_in_the_journal_alone_blocks_publication() {
        assert_private_choice_journal_blocks_publication(Change::SelectCanvasLayoutWithReason {
            proposal_set_id: Uuid::now_v7(),
            proposal_id: Uuid::now_v7(),
            decision_id: Uuid::now_v7(),
            author: "Fixture editor".into(),
            rationale: "An original private visual reason retained only in the journal.".into(),
            rejected: vec![],
        });
    }

    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    fn assert_private_choice_journal_blocks_publication(change: Change) {
        let mut project = Project::new("Project with an older decision").unwrap();
        project.commit_revision(1, &change).unwrap();
        assert!(!project.includes_private_creative_state());
        let events = vec![ProjectEvent {
            revision: 1,
            change,
            created_at: "2026-01-01T00:00:00Z".into(),
        }];
        let payload_sha256 = backup_digest(
            PROJECT_BACKUP_FORMAT_VERSION,
            STORAGE_SCHEMA_VERSION,
            &project,
            &events,
        )
        .unwrap();
        let backup = ProjectBackup {
            format_version: PROJECT_BACKUP_FORMAT_VERSION,
            source_storage_schema: STORAGE_SCHEMA_VERSION,
            exported_at: events[0].created_at.clone(),
            project,
            events,
            payload_sha256,
        };
        let directory = tempfile::tempdir().unwrap();
        let destination = directory.path().join("public-story");
        let export = PreparedProjectBundleExport {
            backup,
            blob_root: directory.path().to_path_buf(),
        };
        assert!(matches!(
            export.publish_with_admission(&destination, &StructuralBundleAdmission),
            Err(StorageError::PrivateCreativeExportRequiresConsent)
        ));
        assert!(!destination.exists());
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 0);
    }

    #[test]
    fn portable_prefix_does_not_truncate_hash_or_byte_count() {
        let directory = tempfile::tempdir().unwrap();
        let input = directory.path().join("source.bin");
        fs::write(&input, b"abc").unwrap();
        let (descriptor, prefix) =
            inspect_portable_file_with_prefix(&input, "prefix test", 3, 1).unwrap();
        assert_eq!(prefix, b"a");
        assert_eq!(descriptor.size_bytes, 3);
        assert_eq!(descriptor.sha256, hex::encode(Sha256::digest(b"abc")));
        let mut split = PortablePrefix {
            bytes: Vec::new(),
            limit: 1,
        };
        assert_eq!(split.write(b"a").unwrap(), 1);
        assert_eq!(split.write(b"bc").unwrap(), 2);
        assert_eq!(split.bytes, b"a");
    }

    #[test]
    fn portable_prefix_still_rejects_credentials_beyond_retained_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let input = directory.path().join("source.bin");
        let mut bytes = vec![0xff; 128 * 1024 - 2];
        bytes.extend_from_slice(PRIVATE_KEY_MARKER);
        fs::write(&input, &bytes).unwrap();
        assert!(matches!(
            inspect_portable_file_with_prefix(&input, "prefix test", bytes.len() as u64, 1),
            Err(StorageError::InvalidBackup(_))
        ));
    }

    #[test]
    fn final_private_capture_policy_refusal_publishes_no_bundle_member() {
        struct RefuseFourth(std::cell::Cell<usize>);
        impl BundleAssetAdmission for RefuseFourth {
            fn prefix_limit(&self) -> usize {
                64
            }
            fn validate(&self, prefix: &[u8], size: u64, aliases: &[&Asset]) -> Result<()> {
                assert_eq!(prefix.len() as u64, size);
                assert_eq!(aliases.len(), 1);
                let next = self.0.get() + 1;
                self.0.set(next);
                if next == 4 {
                    Err(StorageError::InvalidBackup(
                        "private capture policy refusal".into(),
                    ))
                } else {
                    Ok(())
                }
            }
        }
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        target.create_named_project("Existing sentinel").unwrap();
        let before = snapshot(&target);
        let admission = RefuseFourth(std::cell::Cell::new(0));
        assert!(matches!(
            target.import_project_bundle_with_admission(&bundle, &admission),
            Err(StorageError::InvalidBackup(message)) if message == "private capture policy refusal"
        ));
        assert_eq!(
            admission.0.get(),
            4,
            "source and every private capture must be checked"
        );
        assert_eq!(snapshot(&target), before);
        for blob in &manifest.blobs {
            assert!(matches!(
                target.read_blob(&blob.sha256, 4096),
                Err(StorageError::BlobMissing { .. })
            ));
        }
        assert!(
            fs::read_dir(target.blob_root().join(".staging"))
                .unwrap()
                .next()
                .is_none()
        );
    }

    #[test]
    fn bundle_policy_and_publication_use_capture_after_original_replacement() {
        struct ReplaceAfterCapture {
            calls: std::cell::Cell<usize>,
            bundle: PathBuf,
        }
        impl BundleAssetAdmission for ReplaceAfterCapture {
            fn prefix_limit(&self) -> usize {
                64
            }
            fn validate(&self, prefix: &[u8], size: u64, aliases: &[&Asset]) -> Result<()> {
                assert_eq!(prefix.len() as u64, size);
                let digest = aliases[0].content_sha256.as_ref().unwrap();
                assert_eq!(&hex::encode(Sha256::digest(prefix)), digest);
                let next = self.calls.get() + 1;
                self.calls.set(next);
                if next == 3 {
                    fs::write(
                        self.bundle.join(blob_relative_path(digest)?),
                        b"changed original",
                    )?;
                }
                Ok(())
            }
        }
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        let expected: Vec<_> = manifest
            .blobs
            .iter()
            .map(|blob| {
                (
                    blob.sha256.clone(),
                    fs::read(bundle.join(&blob.relative_path)).unwrap(),
                )
            })
            .collect();
        let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        let admission = ReplaceAfterCapture {
            calls: std::cell::Cell::new(0),
            bundle: bundle.clone(),
        };
        let imported = target
            .import_project_bundle_with_admission(&bundle, &admission)
            .unwrap();
        assert_eq!(admission.calls.get(), 4);
        assert_eq!(imported.assets, manifest.backup.project.assets);
        for (digest, bytes) in expected {
            assert_eq!(target.read_blob(&digest, 4096).unwrap(), bytes);
        }
        assert_eq!(
            fs::read(bundle.join(&manifest.blobs[0].relative_path)).unwrap(),
            b"changed original"
        );
        assert!(
            fs::read_dir(target.blob_root().join(".staging"))
                .unwrap()
                .next()
                .is_none()
        );
    }

    fn snapshot(store: &Store) -> Vec<Vec<Vec<Value>>> {
        [
            "SELECT * FROM projects ORDER BY id",
            "SELECT * FROM events ORDER BY project_id,revision",
            "SELECT * FROM receipts ORDER BY project_id,request_id",
        ]
        .into_iter()
        .map(|sql| {
            let mut statement = store.conn.prepare(sql).unwrap();
            let columns = statement.column_count();
            statement
                .query_map([], |row| {
                    (0..columns)
                        .map(|column| row.get::<_, Value>(column))
                        .collect()
                })
                .unwrap()
                .map(|row| row.unwrap())
                .collect()
        })
        .collect()
    }

    fn bundle_fixture(root: &Path) -> (PathBuf, ProjectBundleManifest) {
        let mut source = Store::open(root.join("source/state.sqlite3")).unwrap();
        let mut project = source.create_named_project("Captured bundle").unwrap();
        for (index, bytes) in [b"alpha immutable bytes".as_slice(), b"beta immutable bytes"]
            .into_iter()
            .enumerate()
        {
            let input = root.join(format!("input-{index}.bin"));
            fs::write(&input, bytes).unwrap();
            let descriptor = source.ingest_blob_file(&input).unwrap();
            let asset = Asset {
                id: Uuid::now_v7(),
                name: format!("original-{index}.bin"),
                media_type: "application/octet-stream".into(),
                content_sha256: Some(descriptor.sha256),
                source_revision: Some("local-import".into()),
            };
            project = source
                .apply(
                    project.id,
                    &project.stamp(),
                    &format!("asset-{index}"),
                    &Change::AddAsset { asset },
                )
                .unwrap()
                .project;
        }
        let bundle = root.join("portable");
        let manifest = source
            .export_project_bundle_at(project.id, &project.stamp(), &bundle)
            .unwrap();
        (bundle, manifest)
    }

    #[test]
    fn unknown_document_fields_refuse_every_bundle_entry_before_sql_or_cas_changes() {
        for pointer in [
            "",
            "/backup",
            "/backup/project",
            "/backup/project/branches/0",
            "/backup/project/deliverables/0",
            "/backup/events/0",
            "/blobs/0",
        ] {
            let directory = tempfile::tempdir().unwrap();
            let (bundle, manifest) = bundle_fixture(directory.path());
            let mut document = serde_json::to_value(&manifest).unwrap();
            document
                .pointer_mut(pointer)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .insert(
                    "future_editable_source".into(),
                    serde_json::json!({"keep_original": "unrecognized editing data"}),
                );
            let original = serde_json::to_vec(&document).unwrap();
            fs::write(bundle.join("manifest.json"), &original).unwrap();
            let fingerprint = BundleFingerprint::of_manifest_bytes(&original);
            let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
            let active = target
                .create_named_project("Keep this active project")
                .unwrap();
            let sql_before = snapshot(&target);
            let cas_before = cas_control_bytes(&target);
            let changes_before = target.conn.total_changes();
            let errors = [
                target.inspect_project_bundle(&bundle).unwrap_err(),
                target
                    .inspect_project_bundle_with_fingerprint(&bundle)
                    .unwrap_err(),
                target.import_project_bundle(&bundle).unwrap_err(),
                target
                    .import_project_bundle_inspected(&bundle, &fingerprint)
                    .unwrap_err(),
            ];
            for error in errors {
                assert!(
                    error.to_string().contains("unknown field"),
                    "{pointer}: {error}"
                );
            }
            assert_eq!(target.conn.total_changes(), changes_before, "{pointer}");
            assert_eq!(snapshot(&target), sql_before, "{pointer}");
            assert_eq!(cas_control_bytes(&target), cas_before, "{pointer}");
            assert_eq!(target.load_project(active.id).unwrap(), active);
            assert_eq!(fs::read(bundle.join("manifest.json")).unwrap(), original);
        }
    }

    #[test]
    fn unknown_stored_project_fields_block_read_edit_and_export_without_losing_original() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("state.sqlite3");
        let mut store = Store::open(&database).unwrap();
        let project = store
            .create_named_project("Keep unsupported editing data")
            .unwrap();
        let mut document = serde_json::to_value(&project).unwrap();
        document.as_object_mut().unwrap().insert(
            "future_editable_source".into(),
            serde_json::json!({"original": [1, 2, 3]}),
        );
        let original = serde_json::to_string(&document).unwrap();
        store
            .conn
            .execute(
                "UPDATE projects SET document_json=?1 WHERE id=?2",
                rusqlite::params![&original, project.id.to_string()],
            )
            .unwrap();
        let sql_before = snapshot(&store);
        let cas_before = cas_control_bytes(&store);
        let changes_before = store.conn.total_changes();
        assert!(store.load_project(project.id).is_err());
        assert!(store.list_projects(10).is_err());
        assert!(
            store
                .export_project_at(project.id, &project.stamp())
                .is_err()
        );
        assert!(
            store
                .apply(
                    project.id,
                    &project.stamp(),
                    "must-not-discard-unknown",
                    &Change::AddScene {
                        name: "Refused edit".into(),
                        objective: "Preserve original".into(),
                        duration_seconds: 2,
                    }
                )
                .is_err()
        );
        assert_eq!(store.conn.total_changes(), changes_before);
        assert_eq!(snapshot(&store), sql_before);
        assert_eq!(cas_control_bytes(&store), cas_before);
        drop(store);
        let reopened = Store::open(&database).unwrap();
        assert!(reopened.load_project(project.id).is_err());
        let retained: String = reopened
            .conn
            .query_row(
                "SELECT document_json FROM projects WHERE id=?1",
                [project.id.to_string()],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(retained, original);
        assert_eq!(snapshot(&reopened), sql_before);
    }

    #[test]
    fn closed_document_contracts_keep_valid_portable_media_and_rotate_only_import_authority() {
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        let original = fs::read(bundle.join("manifest.json")).unwrap();
        let database = directory.path().join("target/state.sqlite3");
        let mut target = Store::open(&database).unwrap();
        let inspected = target
            .inspect_project_bundle_with_fingerprint(&bundle)
            .unwrap();
        let imported = target
            .import_project_bundle_inspected(&bundle, &inspected.fingerprint)
            .unwrap();
        assert_eq!(imported.id, manifest.backup.project.id);
        assert_ne!(imported.generation, manifest.backup.project.generation);
        assert_eq!(imported.revision, manifest.backup.project.revision);
        assert_eq!(imported.branches, manifest.backup.project.branches);
        assert_eq!(imported.deliverables, manifest.backup.project.deliverables);
        assert_eq!(imported.assets, manifest.backup.project.assets);
        for blob in &manifest.blobs {
            assert_eq!(
                target.read_blob(&blob.sha256, 4096).unwrap(),
                fs::read(bundle.join(&blob.relative_path)).unwrap()
            );
        }
        drop(target);
        let reopened = Store::open(&database).unwrap();
        assert_eq!(reopened.load_project(imported.id).unwrap(), imported);
        assert_eq!(fs::read(bundle.join("manifest.json")).unwrap(), original);
    }

    fn bundle_export_source(root: &Path) -> (Store, ProjectBackup, Vec<(String, Vec<u8>)>) {
        let (bundle, manifest) = bundle_fixture(root);
        let bytes = manifest
            .blobs
            .iter()
            .map(|blob| {
                (
                    blob.sha256.clone(),
                    fs::read(bundle.join(&blob.relative_path)).unwrap(),
                )
            })
            .collect();
        let mut store = Store::open(root.join("source/state.sqlite3")).unwrap();
        let project = &manifest.backup.project;
        let backup = store
            .export_project_at(project.id, &project.stamp())
            .unwrap();
        (store, backup, bytes)
    }

    #[test]
    fn bundle_export_rejects_empty_destination_created_at_publication() {
        let directory = tempfile::tempdir().unwrap();
        let (store, backup, sources) = bundle_export_source(directory.path());
        let before = snapshot(&store);
        let output_parent = directory.path().join("outputs");
        fs::create_dir(&output_parent).unwrap();
        let foreign_stage = output_parent.join(".motionwright-export-other-owner");
        fs::create_dir(&foreign_stage).unwrap();
        fs::write(foreign_stage.join("sentinel"), b"other export").unwrap();
        let destination = output_parent.join("backup");
        let mut peer_metadata = None;
        let mut own_staging = None;
        let result =
            store.export_captured_bundle_before_publication(backup, &destination, |staging| {
                assert!(staging.join("manifest.json").is_file());
                assert!(!destination.exists());
                own_staging = Some(staging.to_path_buf());
                let peer_destination = destination.clone();
                peer_metadata = Some(
                    std::thread::spawn(move || {
                        fs::create_dir(&peer_destination).unwrap();
                        fs::symlink_metadata(&peer_destination).unwrap()
                    })
                    .join()
                    .unwrap(),
                );
            });
        let peer_metadata = peer_metadata.expect("publication boundary did not run");
        assert!(peer_metadata.is_dir());
        assert!(
            result.is_err(),
            "export replaced the peer's empty directory; manifest_published={}",
            destination.join("manifest.json").exists()
        );
        assert!(fs::read_dir(&destination).unwrap().next().is_none());
        let retained = fs::symlink_metadata(&destination).unwrap();
        assert!(retained.is_dir());
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            assert_eq!(
                (retained.dev(), retained.ino()),
                (peer_metadata.dev(), peer_metadata.ino()),
                "the destination must be the peer's original directory"
            );
        }
        assert!(!own_staging.unwrap().exists());
        assert_eq!(
            fs::read(foreign_stage.join("sentinel")).unwrap(),
            b"other export"
        );
        assert_eq!(snapshot(&store), before);
        for (digest, bytes) in sources {
            assert_eq!(store.read_blob(&digest, bytes.len() as u64).unwrap(), bytes);
        }
    }

    #[test]
    fn bundle_export_rejects_file_created_at_publication() {
        let directory = tempfile::tempdir().unwrap();
        let (store, backup, _) = bundle_export_source(directory.path());
        let before = snapshot(&store);
        let destination = directory.path().join("peer-file");
        let mut own_staging = None;
        let result =
            store.export_captured_bundle_before_publication(backup, &destination, |staging| {
                own_staging = Some(staging.to_path_buf());
                let peer_destination = destination.clone();
                std::thread::spawn(move || {
                    let mut file = OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(peer_destination)
                        .unwrap();
                    file.write_all(b"foreign destination bytes").unwrap();
                    file.sync_all().unwrap();
                })
                .join()
                .unwrap();
            });
        assert!(result.is_err(), "a peer file must never be replaced");
        assert_eq!(
            fs::read(&destination).unwrap(),
            b"foreign destination bytes"
        );
        assert!(!own_staging.unwrap().exists());
        assert_eq!(snapshot(&store), before);
    }

    #[test]
    fn bundle_export_preserves_preexisting_destinations() {
        let directory = tempfile::tempdir().unwrap();
        let (mut store, backup, _) = bundle_export_source(directory.path());
        let before = snapshot(&store);
        for kind in ["empty-directory", "populated-directory", "regular-file"] {
            let destination = directory.path().join(kind);
            if kind == "regular-file" {
                fs::write(&destination, b"preexisting file").unwrap();
            } else {
                fs::create_dir(&destination).unwrap();
                if kind == "populated-directory" {
                    fs::write(destination.join("sentinel"), b"preexisting directory").unwrap();
                }
            }
            let result = store.export_project_bundle_at(
                backup.project.id,
                &backup.project.stamp(),
                &destination,
            );
            assert!(matches!(result, Err(StorageError::DestinationExists)));
            match kind {
                "regular-file" => {
                    assert_eq!(fs::read(&destination).unwrap(), b"preexisting file");
                }
                "populated-directory" => {
                    assert_eq!(
                        fs::read(destination.join("sentinel")).unwrap(),
                        b"preexisting directory"
                    );
                }
                _ => assert!(fs::read_dir(&destination).unwrap().next().is_none()),
            }
        }
        assert_eq!(snapshot(&store), before);
        assert!(!fs::read_dir(directory.path()).unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".motionwright-export-")
        }));
    }

    #[test]
    fn bundle_export_unclaimed_destination_restores_complete_original_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let (mut store, backup, sources) = bundle_export_source(directory.path());
        let before = snapshot(&store);
        let destination = directory.path().join("new/parent/unclaimed-backup");
        let manifest = store
            .export_project_bundle_at(backup.project.id, &backup.project.stamp(), &destination)
            .unwrap();
        assert_eq!(manifest.backup.project, backup.project);
        assert_eq!(manifest.backup.events, backup.events);
        assert_eq!(snapshot(&store), before);
        let database = directory.path().join("restored/state.sqlite3");
        let mut target = Store::open(&database).unwrap();
        let inspected = target
            .inspect_project_bundle_with_fingerprint(&destination)
            .unwrap();
        let imported = target
            .import_project_bundle_inspected(&destination, &inspected.fingerprint)
            .unwrap();
        let mut expected = backup.project;
        assert_ne!(expected.generation, imported.generation);
        expected.generation = imported.generation;
        expected.updated_at = imported.updated_at;
        assert_eq!(imported, expected);
        drop(target);
        let mut reopened = Store::open(&database).unwrap();
        assert_eq!(reopened.load_project(imported.id).unwrap(), imported);
        assert_eq!(
            reopened
                .export_project_at(imported.id, &imported.stamp())
                .unwrap()
                .events,
            backup.events
        );
        for (digest, bytes) in sources {
            assert_eq!(
                reopened.read_blob(&digest, bytes.len() as u64).unwrap(),
                bytes
            );
            assert_eq!(store.read_blob(&digest, bytes.len() as u64).unwrap(), bytes);
        }
        assert!(!fs::read_dir(directory.path()).unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".motionwright-export-")
        }));
    }

    #[cfg(unix)]
    #[test]
    fn bundle_export_preserves_dangling_symlink_created_at_publication() {
        use std::os::unix::fs::{MetadataExt, symlink};
        let directory = tempfile::tempdir().unwrap();
        let (store, backup, _) = bundle_export_source(directory.path());
        let destination = directory.path().join("peer-link");
        let missing = directory.path().join("never-created");
        let mut peer_identity = None;
        let result = store.export_captured_bundle_before_publication(backup, &destination, |_| {
            symlink(&missing, &destination).unwrap();
            let metadata = fs::symlink_metadata(&destination).unwrap();
            peer_identity = Some((metadata.dev(), metadata.ino()));
        });
        assert!(result.is_err());
        assert_eq!(fs::read_link(&destination).unwrap(), missing);
        let retained = fs::symlink_metadata(&destination).unwrap();
        assert!(retained.file_type().is_symlink());
        assert_eq!(Some((retained.dev(), retained.ino())), peer_identity);
        assert!(!missing.exists());
    }

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    #[test]
    fn bundle_export_unix_refuses_unadmitted_parent_before_creating_missing_dirs() {
        use std::os::unix::fs::{PermissionsExt, symlink};

        let directory = tempfile::tempdir().unwrap();
        let (mut store, backup, _) = bundle_export_source(directory.path());
        let redirected = directory.path().join("redirected");
        let original = directory.path().join("original");
        let writable = directory.path().join("writable");
        fs::create_dir(&original).unwrap();
        fs::create_dir(&writable).unwrap();
        fs::set_permissions(&writable, fs::Permissions::from_mode(0o777)).unwrap();
        symlink(&original, &redirected).unwrap();

        for parent in [&redirected, &writable] {
            let destination = parent.join("absent/second/backup");
            let result = store.export_project_bundle_at(
                backup.project.id,
                &backup.project.stamp(),
                destination,
            );
            assert!(matches!(result, Err(StorageError::Io(_))));
        }

        assert_eq!(fs::read_dir(&original).unwrap().count(), 0);
        assert_eq!(fs::read_dir(&writable).unwrap().count(), 0);
        assert_eq!(fs::read_link(&redirected).unwrap(), original);
    }

    #[cfg(any(target_os = "linux", target_os = "macos", windows))]
    #[test]
    fn bundle_export_keeps_destination_and_cleanup_bound_to_owned_directories() {
        let dir = tempfile::tempdir().unwrap();
        let (store, backup, sources) = bundle_export_source(dir.path());
        let root = fs::canonicalize(dir.path()).unwrap();

        for replace_parent in [true, false] {
            let parent = root.join(if replace_parent { "parent" } else { "stage" });
            fs::create_dir(&parent).unwrap();
            let destination = parent.join("backup");
            let moved = root.join(if replace_parent {
                "held-parent"
            } else {
                "held-stage"
            });
            #[cfg(unix)]
            let mut foreign = PathBuf::new();
            let result = store.export_captured_bundle_before_publication(
                backup.clone(),
                &destination,
                |staging| {
                    let entry = if replace_parent {
                        parent.as_path()
                    } else {
                        staging
                    };
                    assert!(staging.join("manifest.json").is_file());
                    #[cfg(unix)]
                    {
                        fs::rename(entry, &moved).unwrap();
                        fs::create_dir(entry).unwrap();
                        foreign = entry.join("sentinel");
                        fs::write(&foreign, b"unrelated entry").unwrap();
                    }
                    #[cfg(windows)]
                    {
                        let error = fs::rename(entry, &moved).unwrap_err();
                        assert!(matches!(error.raw_os_error(), Some(5 | 32)));
                        assert!(!moved.exists());
                    }
                },
            );
            #[cfg(unix)]
            {
                assert!(matches!(result, Err(StorageError::Io(_))));
                assert!(!destination.exists());
                assert!(!moved.join("backup").exists());
                assert_eq!(fs::read(&foreign).unwrap(), b"unrelated entry");
                assert_eq!(fs::read_dir(&moved).unwrap().count(), 0);
            }
            #[cfg(windows)]
            {
                let manifest = result.unwrap();
                assert_eq!(manifest.backup.project, backup.project);
                assert!(destination.join("manifest.json").is_file());
                assert_eq!(fs::read_dir(&parent).unwrap().count(), 1);
            }
        }

        for (digest, bytes) in sources {
            assert_eq!(store.read_blob(&digest, bytes.len() as u64).unwrap(), bytes);
        }
    }

    #[cfg(windows)]
    #[test]
    fn bundle_export_windows_long_unicode_destination_remains_operational() {
        use std::os::windows::ffi::OsStrExt;
        let directory = tempfile::tempdir().unwrap();
        let (mut store, backup, sources) = bundle_export_source(directory.path());
        let ordinary_root = directory
            .path()
            .to_str()
            .expect("test temporary path must be Unicode")
            .strip_prefix(r"\\?\")
            .unwrap_or_else(|| directory.path().to_str().unwrap());
        let mut parent = PathBuf::from(ordinary_root).join("respaldo con espacios");
        while parent.as_os_str().encode_wide().count() < 300 {
            parent.push("carpeta para proyecto \u{65e5}\u{672c}\u{8a9e}");
        }
        let destination = parent.join("exportaci\u{f3}n completa");
        assert!(!destination.to_string_lossy().starts_with(r"\\?\"));
        assert!(destination.as_os_str().encode_wide().count() > 260);
        let exported = store
            .export_project_bundle_at(backup.project.id, &backup.project.stamp(), &destination)
            .unwrap();
        assert_eq!(exported.backup.project, backup.project);
        let database = directory.path().join("long-path-restored/state.sqlite3");
        let mut target = Store::open(&database).unwrap();
        let inspected = target
            .inspect_project_bundle_with_fingerprint(&destination)
            .unwrap();
        let restored = target
            .import_project_bundle_inspected(&destination, &inspected.fingerprint)
            .unwrap();
        drop(target);
        let reopened = Store::open(&database).unwrap();
        assert_eq!(reopened.load_project(restored.id).unwrap(), restored);
        assert_eq!(restored.assets, backup.project.assets);
        for (digest, bytes) in sources {
            assert_eq!(
                reopened.read_blob(&digest, bytes.len() as u64).unwrap(),
                bytes
            );
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires a Windows runner that can create an NTFS directory symlink"]
    fn bundle_export_windows_refuses_reparse_parent_before_creating_missing_dirs() {
        use std::os::windows::fs::{MetadataExt, symlink_dir};
        let root = tempfile::tempdir().unwrap();
        let (mut store, backup, _) = bundle_export_source(root.path());
        let foreign = root.path().join("foreign-owner");
        let alias = root.path().join("redirected-export");
        fs::create_dir(&foreign).unwrap();
        fs::write(foreign.join("sentinel"), b"original owner bytes").unwrap();
        symlink_dir(&foreign, &alias).unwrap();
        let tag = windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        assert_ne!(
            fs::symlink_metadata(&alias).unwrap().file_attributes() & tag,
            0
        );
        let result = store.export_project_bundle_at(
            backup.project.id,
            &backup.project.stamp(),
            alias.join("missing-parent").join("backup"),
        );
        assert!(matches!(result, Err(StorageError::Io(_))));
        assert!(!foreign.join("missing-parent").exists());
        assert_eq!(
            fs::read(foreign.join("sentinel")).unwrap(),
            b"original owner bytes"
        );
        assert_eq!(fs::read_dir(&foreign).unwrap().count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn bundle_export_windows_nul_paths_fail_before_publication() {
        let directory = tempfile::tempdir().unwrap();
        let staging = directory.path().join("original-stage");
        fs::create_dir(&staging).unwrap();
        fs::write(staging.join("sentinel"), b"owned original bytes").unwrap();
        let destination = directory.path().join("must-not-be-created");
        for invalid_source in [true, false] {
            let invalid = PathBuf::from(format!(
                "{}\0suffix",
                if invalid_source {
                    &staging
                } else {
                    &destination
                }
                .display()
            ));
            let (source, target) = if invalid_source {
                (invalid.as_path(), destination.as_path())
            } else {
                (staging.as_path(), invalid.as_path())
            };
            assert!(matches!(
                publish_bundle_directory(source, target),
                Err(StorageError::Io(error))
                    if error.kind() == std::io::ErrorKind::InvalidInput
            ));
            assert_eq!(
                fs::read(staging.join("sentinel")).unwrap(),
                b"owned original bytes"
            );
            assert!(!destination.exists());
        }
    }

    #[test]
    fn fingerprint_deserialization_requires_canonical_sha256() {
        let valid = "ab".repeat(32);
        assert_eq!(
            BundleFingerprint::from_sha256(&valid).unwrap().as_str(),
            valid
        );
        for invalid in [
            String::new(),
            "A".repeat(64),
            "g".repeat(64),
            "0".repeat(63),
            "0".repeat(65),
            format!("{}\n", "0".repeat(64)),
        ] {
            assert!(BundleFingerprint::from_sha256(&invalid).is_err());
            assert!(
                serde_json::from_str::<BundleFingerprint>(
                    &serde_json::to_string(&invalid).unwrap()
                )
                .is_err()
            );
        }
    }

    fn cas_control_bytes(store: &Store) -> Vec<(PathBuf, Option<Vec<u8>>)> {
        fn visit(path: &Path, relative: PathBuf, result: &mut Vec<(PathBuf, Option<Vec<u8>>)>) {
            let metadata = fs::symlink_metadata(path).unwrap();
            assert!(!metadata.file_type().is_symlink());
            if metadata.is_dir() {
                result.push((relative.clone(), None));
                let mut entries = fs::read_dir(path)
                    .unwrap()
                    .map(|entry| entry.unwrap())
                    .collect::<Vec<_>>();
                entries.sort_by_key(|entry| entry.file_name());
                for entry in entries {
                    visit(&entry.path(), relative.join(entry.file_name()), result);
                }
            } else {
                assert!(metadata.is_file());
                result.push((relative, Some(fs::read(path).unwrap())));
            }
        }
        let mut result = Vec::new();
        visit(store.blob_root(), PathBuf::from("cas"), &mut result);
        let control = crate::cas_retention::test_metadata_root(store.blob_root()).unwrap();
        visit(&control, PathBuf::from("control"), &mut result);
        result
    }

    #[test]
    fn bundle_inspection_is_readonly_and_hashes_the_same_manifest_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let (_, original) = bundle_fixture(directory.path());
        let mut source = Store::open(directory.path().join("source/state.sqlite3")).unwrap();
        let mut project = original.backup.project;
        let main = project.active_branch;
        let mut apply = |project: &mut Project, key, change| {
            *project = source
                .apply(project.id, &project.stamp(), key, &change)
                .unwrap()
                .project;
        };
        apply(
            &mut project,
            "add-renderer-scene",
            Change::AddScene {
                name: "Opening".into(),
                objective: "Portable title".into(),
                duration_seconds: 3,
            },
        );
        let scene_id = project.scenes.last().unwrap().id;
        apply(
            &mut project,
            "create-renderer-branch",
            Change::CreateBranch {
                name: "Alternate renderer".into(),
            },
        );
        let alternate = project.branches.last().unwrap().id;
        apply(
            &mut project,
            "checkout-renderer-branch",
            Change::CheckoutBranch {
                branch_id: alternate,
            },
        );
        apply(
            &mut project,
            "set-alternate-renderer",
            Change::SetSceneRenderer {
                scene_id,
                renderer: RendererKind::ManimCommunity,
            },
        );
        let mut visual_language = project.visual_language.clone();
        visual_language.fonts.push(motionwright_domain::FontRight {
            family: "Alternate Text".into(),
            source: "system font".into(),
            rights_status: motionwright_domain::RightsStatus::Unknown,
        });
        apply(
            &mut project,
            "set-alternate-font",
            Change::SetVisualLanguage { visual_language },
        );
        let asset = &project.assets[0];
        let capsule = motionwright_domain::NativeCapsule {
            id: Uuid::now_v7(),
            scene_id,
            source_asset_id: asset.id,
            source_sha256: asset.content_sha256.clone().unwrap(),
            label: "Original composition".into(),
            fidelity: motionwright_domain::FidelityReport {
                renderer: "manim-community".into(),
                renderer_version: "fixture".into(),
                visual: motionwright_domain::Fidelity::Native,
                temporal: motionwright_domain::Fidelity::Native,
                structural: motionwright_domain::Fidelity::Native,
                editable: motionwright_domain::Fidelity::Native,
                losses: vec![],
                evidence_sha256: None,
            },
            editable_parameters: vec![],
            native_editor_hint: "Alternate native editor".into(),
            property_fidelity: vec![],
        };
        apply(
            &mut project,
            "set-alternate-source",
            Change::UpsertNativeCapsule { capsule },
        );
        apply(
            &mut project,
            "return-to-main",
            Change::CheckoutBranch { branch_id: main },
        );
        assert!(
            project
                .scenes
                .iter()
                .all(|scene| scene.renderer != RendererKind::ManimCommunity)
        );
        let bundle = directory.path().join("portable-branch");
        let manifest = source
            .export_project_bundle_at(project.id, &project.stamp(), &bundle)
            .unwrap();
        let target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        let cas_before = cas_control_bytes(&target);
        let before = snapshot(&target);
        let changes = target.conn.total_changes();
        target.conn.execute_batch("PRAGMA query_only=ON").unwrap();
        let bytes = fs::read(bundle.join("manifest.json")).unwrap();
        let inspected = target
            .inspect_project_bundle_with_fingerprint(&bundle)
            .unwrap();
        assert_eq!(
            inspected.plan.project.project_id,
            manifest.backup.project.id
        );
        assert_eq!(inspected.plan.blob_count, 2);
        assert_eq!(
            serde_json::to_value(&inspected).unwrap()["required_renderers"],
            serde_json::json!(["motion-canvas", "manim-community"])
        );
        assert_eq!(
            serde_json::to_value(&inspected).unwrap()["external_materials"],
            serde_json::json!({
                "fonts": ["Alternate Text"], "native_editors": ["Alternate native editor"],
                "omitted_fonts": 0, "omitted_editors": 0
            })
        );
        let independently_hashed = hex::encode(
            Sha256::new()
                .chain_update(b"motionwright.bundle-inspection.v1\0")
                .chain_update(&bytes)
                .finalize(),
        );
        assert_eq!(inspected.fingerprint.as_str(), independently_hashed);
        assert_eq!(
            target.inspect_project_bundle(&bundle).unwrap(),
            inspected.plan
        );
        assert_eq!(snapshot(&target), before);
        assert_eq!(target.conn.total_changes(), changes);
        assert_eq!(fs::read(bundle.join("manifest.json")).unwrap(), bytes);
        assert_eq!(cas_control_bytes(&target), cas_before);

        let checks = std::cell::Cell::new(0);
        let changed_bytes = [&bytes[..], b" "].concat();
        let inspected = Store::inspect_bundle_source(&bundle, &StructuralBundleAdmission, |id| {
            target.check_import_destination(id)?;
            if checks.replace(checks.get() + 1) == 1 {
                fs::write(bundle.join("manifest.json"), &changed_bytes)?;
            }
            Ok(())
        });
        assert!(matches!(
            inspected,
            Err(StorageError::InvalidBackup(message))
                if message == "bundle manifest changed during inspection"
        ));
        assert_eq!(checks.get(), 2);
        assert_eq!(snapshot(&target), before);
        assert_eq!(target.conn.total_changes(), changes);
        assert_eq!(
            fs::read(bundle.join("manifest.json")).unwrap(),
            changed_bytes
        );
        assert_eq!(cas_control_bytes(&target), cas_before);
    }

    #[test]
    fn export_rejects_foreign_event_kind_before_publishing_backup() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = Store::open(directory.path().join("source.sqlite3")).unwrap();
        let original = store.create_named_project("Typed original").unwrap();
        let project = store
            .apply(
                original.id,
                &original.stamp(),
                "typed-original-event",
                &Change::RenameProject {
                    title: "Valid Change bytes".into(),
                },
            )
            .unwrap()
            .project;
        // External SQLite may change a discriminator without changing the
        // valid JSON Change payload, revision, timestamp or project columns.
        store
            .conn
            .execute(
                "UPDATE events SET kind='foreign_effect'
                 WHERE project_id=?1 AND revision=1",
                [project.id.to_string()],
            )
            .unwrap();
        let observed: String = store
            .conn
            .query_row(
                "SELECT kind FROM events WHERE project_id=?1 AND revision=1",
                [project.id.to_string()],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(observed, "foreign_effect");
        let destination = directory.path().join("should-not-publish");
        for result in [
            store.export_project_at(project.id, &project.stamp()),
            store.export_project(project.id),
        ] {
            assert!(
                matches!(result, Err(StorageError::InvalidBackup(_))),
                "foreign event kind must not become an apparently valid backup: {result:?}"
            );
        }
        assert!(matches!(
            store.export_project_bundle_at(project.id, &project.stamp(), &destination),
            Err(StorageError::InvalidBackup(_))
        ));
        assert!(!destination.exists());
    }

    #[test]
    fn export_rejects_corrupt_authority_columns_without_publication() {
        for corruption in [
            "generation",
            "revision",
            "title",
            "document_id",
            "nil_generation",
        ] {
            let directory = tempfile::tempdir().unwrap();
            let mut store = Store::open(directory.path().join("state.sqlite3")).unwrap();
            let original = store.create_named_project("Authority columns").unwrap();
            match corruption {
                "generation" => {
                    store
                        .conn
                        .execute(
                            "UPDATE projects SET generation=?1",
                            [Uuid::now_v7().to_string()],
                        )
                        .unwrap();
                }
                "revision" => {
                    store
                        .conn
                        .execute("UPDATE projects SET revision=1", [])
                        .unwrap();
                }
                "title" => {
                    store
                        .conn
                        .execute("UPDATE projects SET title='Other title'", [])
                        .unwrap();
                }
                "document_id" => {
                    let mut different = original.clone();
                    different.id = Uuid::now_v7();
                    store
                        .conn
                        .execute(
                            "UPDATE projects SET document_json=?1",
                            [serde_json::to_string(&different).unwrap()],
                        )
                        .unwrap();
                }
                "nil_generation" => {
                    let mut different = original.clone();
                    different.generation = Uuid::nil();
                    store
                        .conn
                        .execute(
                            "UPDATE projects SET generation=?1,document_json=?2",
                            params![
                                different.generation.to_string(),
                                serde_json::to_string(&different).unwrap()
                            ],
                        )
                        .unwrap();
                }
                _ => unreachable!(),
            }
            let before = snapshot(&store);
            let destination = directory.path().join("rejected");
            assert!(
                matches!(
                    store.export_project_at(original.id, &original.stamp()),
                    Err(StorageError::InvalidBackup(_))
                ),
                "{corruption}"
            );
            assert!(
                matches!(
                    store.export_project(original.id),
                    Err(StorageError::InvalidBackup(_))
                ),
                "{corruption}"
            );
            assert!(
                matches!(
                    store.export_project_bundle_at(original.id, &original.stamp(), &destination),
                    Err(StorageError::InvalidBackup(_))
                ),
                "{corruption}"
            );
            assert!(!destination.exists());
            assert_eq!(snapshot(&store), before);
        }
    }

    #[test]
    fn captured_export_keeps_authorized_revision_after_peer_advances() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("source/state.sqlite3");
        let mut source = Store::open(&database).unwrap();
        let original = source.create_named_project("Authorized snapshot").unwrap();
        let captured = source
            .export_project_at(original.id, &original.stamp())
            .unwrap();
        let mut peer = Store::open(&database).unwrap();
        let advanced = peer
            .apply(
                original.id,
                &original.stamp(),
                "peer-edit",
                &Change::RenameProject {
                    title: "Later snapshot".into(),
                },
            )
            .unwrap()
            .project;
        let destination = directory.path().join("captured");
        let exported = source
            .export_captured_bundle(captured.clone(), &destination)
            .unwrap();
        assert_eq!(exported.backup, captured);
        assert_eq!(exported.backup.project, original);
        assert_eq!(source.load_project(original.id).unwrap(), advanced);
        let actual = load_bundle_manifest(&destination).unwrap();
        assert_eq!(actual, exported);
    }

    #[test]
    fn newly_visible_existing_project_id_must_not_publish_any_bundle_blobs() {
        // Reproduce the time window between an accepted initial bundle
        // inspection and the later media capture. A second SQLite connection
        // legitimately creates another project using the bundle's ID.
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        assert_eq!(manifest.blobs.len(), 2);
        let database = directory.path().join("target/state.sqlite3");
        let mut target = Store::open(&database).unwrap();
        let initial = target
            .inspect_project_bundle_with_fingerprint(&bundle)
            .unwrap();
        assert_eq!(initial.plan.blob_count, 2);
        for blob in &manifest.blobs {
            assert!(
                target.verify_blob(&blob.sha256).is_err(),
                "target unexpectedly already contains a source CAS member"
            );
        }

        let mut peer = Store::open(&database).unwrap();
        let mut current = Project::new("Independent local project").unwrap();
        current.id = manifest.backup.project.id;
        peer.create_project(&current).unwrap();
        drop(peer);

        let before = snapshot(&target);
        let rejected =
            target.import_validated_bundle(&bundle, &manifest, &StructuralBundleAdmission);
        assert!(
            matches!(rejected, Err(StorageError::ProjectExists)),
            "second connection's valid project ID collision was not rejected"
        );
        assert_eq!(
            snapshot(&target),
            before,
            "journal, project or receipts changed"
        );
        assert_eq!(target.load_project(current.id).unwrap(), current);
        for blob in &manifest.blobs {
            assert!(
                target.verify_blob(&blob.sha256).is_err(),
                "a bundle CAS member was published after an already-visible
                 project collision rejected its import"
            );
        }
        let stage = target.blob_root().join(".staging");
        assert!(
            fs::read_dir(stage).unwrap().next().is_none(),
            "rejected bundle left private captured import bytes"
        );
        for blob in &manifest.blobs {
            assert!(bundle.join(&blob.relative_path).is_file());
        }
    }

    #[test]
    fn late_sqlite_writer_cannot_claim_project_during_portable_publication() {
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        assert_eq!(manifest.blobs.len(), 2);
        let database = directory.path().join("target/state.sqlite3");
        let mut target = Store::open(&database).unwrap();
        let mut peer = Store::open(&database).unwrap();
        peer.conn.busy_timeout(Duration::from_millis(150)).unwrap();

        let inspected = target
            .inspect_project_bundle_with_fingerprint(&bundle)
            .unwrap();
        assert_eq!(inspected.plan.blob_count, 2);
        let mut competitor = Project::new("Second client destination").unwrap();
        competitor.id = manifest.backup.project.id;

        let stage = target.blob_root().join(".staging");
        fs::create_dir_all(&stage).unwrap();
        let foreign_capture = stage.join("untouched-other-capture.part");
        fs::write(&foreign_capture, b"foreign capture must remain untouched").unwrap();

        // Inject the other writer at the exact boundary between the final
        // project-ID check and the first CAS publication. Merely rechecking
        // the ID in a SELECT cannot protect this interval.
        let mut other_writer = None;
        let result = target.import_validated_bundle_after_check(
            &bundle,
            &manifest,
            &StructuralBundleAdmission,
            || {
                other_writer = Some(peer.create_project(&competitor));
            },
        );
        let other_writer = other_writer.expect("boundary hook did not execute");
        assert!(
            matches!(
                &other_writer,
                Err(StorageError::Sql(rusqlite::Error::SqliteFailure(error, _)))
                    if matches!(
                        error.code,
                        rusqlite::ErrorCode::DatabaseBusy
                            | rusqlite::ErrorCode::DatabaseLocked
                    )
            ),
            "second writer claimed the ID while portable CAS publication was admitted: {other_writer:?}"
        );
        let imported = result.expect("admitted source should commit after peer writer is blocked");
        assert_eq!(target.load_project(imported.id).unwrap(), imported);
        assert!(
            peer.create_project(&competitor).is_err(),
            "competing project overwrote the already committed import"
        );
        for blob in &manifest.blobs {
            assert_eq!(
                target.read_blob(&blob.sha256, blob.size_bytes).unwrap(),
                fs::read(bundle.join(&blob.relative_path)).unwrap()
            );
        }
        let staged_files: Vec<_> = fs::read_dir(&stage)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(staged_files, vec![foreign_capture.clone()]);
        assert_eq!(
            fs::read(foreign_capture).unwrap(),
            b"foreign capture must remain untouched"
        );
    }

    #[test]
    fn rejected_sqlite_project_or_event_write_does_not_publish_captured_cas() {
        for rejected_table in ["projects", "events"] {
            let directory = tempfile::tempdir().unwrap();
            let (bundle, manifest) = bundle_fixture(directory.path());
            assert_eq!(manifest.backup.events.len(), 2);
            let database = directory.path().join("target/state.sqlite3");
            let mut target = Store::open(&database).unwrap();
            let inspected = target
                .inspect_project_bundle_with_fingerprint(&bundle)
                .unwrap();

            // A real SQLite trigger rejects a late row/event write after the
            // bytes and manifest were valid, not an artificially bad bundle.
            target
                .conn
                .execute_batch(&format!(
                    "CREATE TRIGGER reject_import BEFORE INSERT ON {rejected_table}
                     BEGIN SELECT RAISE(ABORT, 'fixture-sqlite-insert-rejected'); END;"
                ))
                .unwrap();
            let before = snapshot(&target);
            let staging = target.blob_root().join(".staging");
            fs::create_dir_all(&staging).unwrap();
            let foreign = staging.join("separate-staging-operation.part");
            fs::write(&foreign, b"foreign staging bytes").unwrap();

            assert!(
                matches!(
                    target.import_project_bundle_inspected(&bundle, &inspected.fingerprint),
                    Err(StorageError::Sql(_))
                ),
                "SQLite {rejected_table} trigger did not reject import"
            );
            assert_eq!(snapshot(&target), before);
            for blob in &manifest.blobs {
                assert!(
                    target.verify_blob(&blob.sha256).is_err(),
                    "SQLite {rejected_table} rejection orphaned a captured CAS member"
                );
            }
            let retained: Vec<_> = fs::read_dir(&staging)
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .collect();
            assert_eq!(retained, vec![foreign.clone()]);
            assert_eq!(fs::read(foreign).unwrap(), b"foreign staging bytes");
            drop(target);
            let reopened = Store::open(&database).unwrap();
            assert_eq!(snapshot(&reopened), before);
            assert!(reopened.list_projects(10).unwrap().is_empty());
        }
    }

    #[test]
    fn existing_later_cas_conflict_must_not_publish_unreferenced_first_member() {
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        assert_eq!(manifest.blobs.len(), 2);
        let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        let inspected = target
            .inspect_project_bundle_with_fingerprint(&bundle)
            .unwrap();
        let before = snapshot(&target);
        let first = &manifest.blobs[0];
        let last = &manifest.blobs[1];
        let foreign_path = target
            .blob_root()
            .join("sha256")
            .join(&last.sha256[..2])
            .join(&last.sha256);
        fs::create_dir_all(foreign_path.parent().unwrap()).unwrap();
        let foreign_original = b"foreign pre-existing CAS leaf; preserve";
        fs::write(&foreign_path, foreign_original).unwrap();

        let outcome = target.import_project_bundle_inspected(&bundle, &inspected.fingerprint);
        assert!(
            outcome.is_err(),
            "conflicting destination CAS must fail closed"
        );
        assert_eq!(
            snapshot(&target),
            before,
            "project/journal/receipts changed"
        );
        assert!(target.list_projects(10).unwrap().is_empty());
        assert_eq!(fs::read(&foreign_path).unwrap(), foreign_original);
        assert!(
            target.verify_blob(&first.sha256).is_err(),
            "an earlier blob was published although the entire project import failed"
        );
        let stage = target.blob_root().join(".staging");
        assert!(
            fs::read_dir(stage).unwrap().next().is_none(),
            "private captures leaked after failed import"
        );
    }

    #[test]
    fn verified_matching_existing_cas_still_allows_complete_bundle_import() {
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        let first = &manifest.blobs[0];
        let prior = fs::read(bundle.join(&first.relative_path)).unwrap();
        let descriptor = target
            .ingest_blob_file(bundle.join(&first.relative_path))
            .unwrap();
        assert_eq!(descriptor.sha256, first.sha256);
        let inspected = target
            .inspect_project_bundle_with_fingerprint(&bundle)
            .unwrap();
        let imported = target
            .import_project_bundle_inspected(&bundle, &inspected.fingerprint)
            .unwrap();
        assert_eq!(imported.id, manifest.backup.project.id);
        assert_ne!(imported.generation, manifest.backup.project.generation);
        assert_eq!(target.read_blob(&first.sha256, 4096).unwrap(), prior);
        for blob in &manifest.blobs {
            assert_eq!(
                target.read_blob(&blob.sha256, 4096).unwrap(),
                fs::read(bundle.join(&blob.relative_path)).unwrap()
            );
        }
    }

    #[test]
    fn late_member_change_discards_all_private_captures_without_publishing() {
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        target.validate_bundle(&bundle, &manifest).unwrap();
        let before = snapshot(&target);
        let stage_root = target.blob_root().join(".staging");
        fs::create_dir(&stage_root).unwrap();
        let foreign = stage_root.join("another-operation.part");
        fs::write(&foreign, b"preserve other operation").unwrap();
        let last = manifest.blobs.last().unwrap();
        let changed = vec![b'Z'; last.size_bytes as usize];
        let changed_digest = hex::encode(Sha256::digest(&changed));
        assert_ne!(changed_digest, last.sha256);
        fs::write(bundle.join(&last.relative_path), changed).unwrap();
        assert!(matches!(
            target.import_validated_bundle(&bundle, &manifest, &StructuralBundleAdmission),
            Err(StorageError::InvalidBackup(_))
        ));
        assert_eq!(snapshot(&target), before);
        for blob in &manifest.blobs {
            assert!(target.read_blob(&blob.sha256, 4096).is_err());
        }
        assert!(target.read_blob(&changed_digest, 4096).is_err());
        let remaining: Vec<_> = fs::read_dir(&stage_root)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(remaining, vec![foreign.clone()]);
        assert_eq!(fs::read(foreign).unwrap(), b"preserve other operation");
    }

    #[test]
    fn validated_private_captures_do_not_reload_removed_bundle_members() {
        let directory = tempfile::tempdir().unwrap();
        let (bundle, manifest) = bundle_fixture(directory.path());
        let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        target.validate_bundle(&bundle, &manifest).unwrap();
        let expected: Vec<_> = manifest
            .blobs
            .iter()
            .map(|blob| {
                (
                    blob.sha256.clone(),
                    fs::read(bundle.join(&blob.relative_path)).unwrap(),
                )
            })
            .collect();
        let captures = target
            .capture_bundle_blobs(&bundle, &manifest, &StructuralBundleAdmission)
            .unwrap();
        fs::remove_dir_all(&bundle).unwrap();
        for capture in &captures {
            target.publish_file_import(capture).unwrap();
        }
        drop(captures);
        let imported = target.import_project(&manifest.backup).unwrap();
        assert_eq!(imported.assets, manifest.backup.project.assets);
        assert_ne!(imported.generation, manifest.backup.project.generation);
        for (digest, bytes) in expected {
            assert_eq!(target.read_blob(&digest, 4096).unwrap(), bytes);
        }
        assert!(
            fs::read_dir(target.blob_root().join(".staging"))
                .unwrap()
                .next()
                .is_none()
        );
    }

    #[test]
    fn oversized_manifest_is_rejected_before_parsing_or_publication() {
        let directory = tempfile::tempdir().unwrap();
        let bundle = directory.path().join("oversized");
        fs::create_dir(&bundle).unwrap();
        File::create(bundle.join("manifest.json"))
            .unwrap()
            .set_len(MAX_BUNDLE_MANIFEST_BYTES + 1)
            .unwrap();
        let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        let cas_before = cas_control_bytes(&target);
        let expected = BundleFingerprint::from_sha256("0".repeat(64)).unwrap();
        assert!(matches!(
            target.inspect_project_bundle_with_fingerprint(&bundle),
            Err(StorageError::BlobTooLarge { .. })
        ));
        assert!(matches!(
            target.import_project_bundle_inspected(&bundle, &expected),
            Err(StorageError::BlobTooLarge { .. })
        ));
        assert!(target.list_projects(10).unwrap().is_empty());
        assert_eq!(cas_control_bytes(&target), cas_before);
    }

    #[test]
    fn bounded_capture_handles_exact_empty_and_excess_sources_without_publication() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        let stage_root = store.blob_root().join(".staging");
        fs::create_dir(&stage_root).unwrap();
        let foreign = stage_root.join("another-operation.part");
        fs::write(&foreign, b"other operation remains").unwrap();
        let source = directory.path().join("source.bin");
        fs::write(&source, b"12345").unwrap();
        assert!(matches!(
            store.stage_file_import_with_limit(&source, 4),
            Err(StorageError::BlobTooLarge { size: 5, limit: 4 }),
        ));
        let unrestricted = store.stage_file_import(&source).unwrap();
        assert_eq!(unrestricted.descriptor().size_bytes, 5);
        assert_eq!(fs::read(unrestricted.path()).unwrap(), b"12345");
        drop(unrestricted);
        fs::write(&source, b"1234").unwrap();
        let exact = store.stage_file_import_with_limit(&source, 4).unwrap();
        let digest = exact.descriptor().sha256.clone();
        assert_eq!(exact.descriptor().size_bytes, 4);
        assert_eq!(fs::read(exact.path()).unwrap(), b"1234");
        assert!(store.read_blob(&digest, 16).is_err());
        drop(exact);
        fs::write(&source, b"").unwrap();
        let empty = store.stage_file_import_with_limit(&source, 0).unwrap();
        assert_eq!(empty.descriptor().size_bytes, 0);
        assert_eq!(empty.descriptor().sha256, hex::encode(Sha256::digest(b"")));
        drop(empty);
        let remaining: Vec<_> = fs::read_dir(&stage_root)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(remaining, vec![foreign.clone()]);
        assert_eq!(fs::read(foreign).unwrap(), b"other operation remains");
        assert!(store.list_projects(10).unwrap().is_empty());
    }

    #[test]
    fn late_short_and_growing_members_fail_before_any_cas_publication() {
        for growing in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            let (bundle, manifest) = bundle_fixture(directory.path());
            let mut target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
            target.validate_bundle(&bundle, &manifest).unwrap();
            let before = snapshot(&target);
            let member = manifest.blobs.last().unwrap();
            let changed_len = if growing {
                member.size_bytes + 1
            } else {
                member.size_bytes - 1
            };
            let changed = vec![b'X'; changed_len as usize];
            let changed_digest = hex::encode(Sha256::digest(&changed));
            fs::write(bundle.join(&member.relative_path), changed).unwrap();
            let result =
                target.import_validated_bundle(&bundle, &manifest, &StructuralBundleAdmission);
            if growing {
                assert!(matches!(
                    result, Err(StorageError::BlobTooLarge { size, limit })
                    if size == changed_len && limit == member.size_bytes
                ));
            } else {
                assert!(matches!(result, Err(StorageError::InvalidBackup(_))));
            }
            assert_eq!(snapshot(&target), before);
            for blob in &manifest.blobs {
                assert!(target.read_blob(&blob.sha256, 4096).is_err());
            }
            assert!(target.read_blob(&changed_digest, 4096).is_err());
            let staging = target.blob_root().join(".staging");
            assert!(!staging.exists() || fs::read_dir(staging).unwrap().next().is_none());
        }
    }

    #[test]
    fn portable_transfer_limits_growth_during_the_actual_file_read() {
        struct GrowingFile {
            input: File,
            append: File,
            grown: bool,
            bytes_read: usize,
        }
        impl Read for GrowingFile {
            fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
                if !self.grown {
                    self.append.write_all(&[b'X'; 4096])?;
                    self.append.flush()?;
                    self.grown = true;
                }
                let count = self.input.read(buffer)?;
                self.bytes_read += count;
                Ok(count)
            }
        }
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("growing.bin");
        fs::write(&path, [b'A'; 64]).unwrap();
        let limit = fs::metadata(&path).unwrap().len();
        let mut source = GrowingFile {
            input: File::open(&path).unwrap(),
            append: OpenOptions::new().append(true).open(&path).unwrap(),
            grown: false,
            bytes_read: 0,
        };
        let mut captured = Vec::new();
        let result = transfer_portable_bytes(&mut source, &mut captured, limit);
        assert!(matches!(
            result,
            Err(StorageError::BlobTooLarge {
                size: 65,
                limit: 64
            })
        ));
        assert!(source.grown);
        assert_eq!(fs::metadata(&path).unwrap().len(), 4160);
        assert_eq!(source.bytes_read, 65);
        assert!(captured.len() as u64 <= limit);
    }

    #[test]
    fn publication_rechecks_private_and_existing_cas_with_the_captured_size_limit() {
        for changed_existing in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            let store = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
            let input = directory.path().join("input.bin");
            let original: &[u8] = b"original immutable bytes";
            fs::write(&input, original).unwrap();

            let first_capture = store.stage_file_import(&input).unwrap();
            let descriptor = first_capture.descriptor().clone();
            let first_stage_path = first_capture.path().to_path_buf();
            let destination = store.blob_path(&descriptor.sha256).unwrap();
            assert_eq!(descriptor.size_bytes, original.len() as u64);
            assert_eq!(fs::read(&first_stage_path).unwrap(), original);

            let captured = if changed_existing {
                store.publish_file_import(&first_capture).unwrap();
                assert_eq!(fs::read(&destination).unwrap(), original);

                // The first publication may hard-link staging into CAS. Capture
                // the unchanged input independently before changing the CAS file.
                let second_capture = store.stage_file_import(&input).unwrap();
                assert_ne!(second_capture.path(), first_stage_path.as_path());
                assert_eq!(&second_capture.descriptor().sha256, &descriptor.sha256);
                assert_eq!(
                    second_capture.descriptor().size_bytes,
                    descriptor.size_bytes
                );
                assert_eq!(fs::read(second_capture.path()).unwrap(), original);
                drop(first_capture);
                assert!(!first_stage_path.exists());
                second_capture
            } else {
                first_capture
            };

            let stage_path = captured.path().to_path_buf();
            assert_ne!(stage_path, destination);
            assert_eq!(&captured.descriptor().sha256, &descriptor.sha256);
            assert_eq!(captured.descriptor().size_bytes, descriptor.size_bytes);
            assert_eq!(fs::read(&stage_path).unwrap(), original);
            assert_eq!(fs::read(&input).unwrap(), original);

            let mut changed = original.to_vec();
            changed.extend_from_slice(b" appended after capture");
            let changed_path = if changed_existing {
                &destination
            } else {
                &stage_path
            };
            fs::write(changed_path, &changed).unwrap();
            assert_eq!(fs::read(changed_path).unwrap(), changed);
            assert!(fs::metadata(changed_path).unwrap().len() > descriptor.size_bytes);
            if changed_existing {
                // Prove the next call can pass its private-capture check and
                // reaches validation of the distinct, changed existing CAS file.
                assert_eq!(fs::read(&stage_path).unwrap(), original);
                assert_eq!(
                    fs::metadata(&stage_path).unwrap().len(),
                    descriptor.size_bytes
                );
            } else {
                assert!(!destination.exists());
            }

            let result = store.publish_file_import(&captured);
            assert!(matches!(
                result,
                Err(StorageError::BlobTooLarge { limit, .. })
                    if limit == descriptor.size_bytes
            ));
            assert_eq!(&captured.descriptor().sha256, &descriptor.sha256);
            assert_eq!(captured.descriptor().size_bytes, descriptor.size_bytes);
            assert_eq!(fs::read(&input).unwrap(), original);
            if changed_existing {
                assert_eq!(fs::read(&stage_path).unwrap(), original);
                assert_eq!(
                    fs::metadata(&stage_path).unwrap().len(),
                    descriptor.size_bytes
                );
                assert_eq!(fs::read(&destination).unwrap(), changed);
            } else {
                assert_eq!(fs::read(&stage_path).unwrap(), changed);
                assert!(!destination.exists());
            }

            drop(captured);
            assert!(!stage_path.exists());
            assert!(!first_stage_path.exists());
            if changed_existing {
                // The rejected attempt cannot remove or repair a shared object.
                assert_eq!(fs::read(&destination).unwrap(), changed);
            } else {
                assert!(!destination.exists());
            }
            assert!(store.list_projects(10).unwrap().is_empty());
        }
    }

    // The same regression bodies now call the bounded product helpers.
    fn reviewed_hash_source(path: &Path, limit: u64) -> Result<BlobDescriptor> {
        hash_portable_file(path, limit)
    }

    fn reviewed_text_source(path: &Path, limit: u64) -> Result<()> {
        inspect_portable_file(path, "portable text-like asset", limit).map(|_| ())
    }

    fn reviewed_copy_source(source: &Path, target: &Path, limit: u64) -> Result<()> {
        copy_portable_file(source, target, limit).map(|_| ())
    }

    fn corrupt_journal_export_case(corruption: &str) {
        let directory = tempfile::tempdir().unwrap();
        let mut source = Store::open(directory.path().join("source/state.sqlite3")).unwrap();
        let target = Store::open(directory.path().join("target/state.sqlite3")).unwrap();
        let mut project = source.create_named_project("Journal integrity").unwrap();
        for index in 0..2 {
            project = source
                .apply(
                    project.id,
                    &project.stamp(),
                    &format!("rename-{index}"),
                    &Change::RenameProject {
                        title: format!("Journal revision {}", index + 1),
                    },
                )
                .unwrap()
                .project;
        }
        let valid = source
            .export_project_at(project.id, &project.stamp())
            .unwrap();
        target.inspect_import(&valid).unwrap();
        match corruption {
            "missing" => {
                source
                    .conn
                    .execute("DELETE FROM events WHERE revision=1", [])
                    .unwrap();
            }
            "gap" => {
                source
                    .conn
                    .execute("UPDATE events SET revision=99 WHERE revision=1", [])
                    .unwrap();
            }
            "timestamp" => {
                source
                    .conn
                    .execute("UPDATE events SET created_at='' WHERE revision=1", [])
                    .unwrap();
            }
            _ => unreachable!(),
        }
        let before = snapshot(&source);
        let destination = directory.path().join("stamped-bundle");
        let legacy_destination = directory.path().join("legacy-bundle");
        let raw = source.export_project_at(project.id, &project.stamp());
        let legacy_raw = source.export_project(project.id);
        let bundle = source.export_project_bundle_at(project.id, &project.stamp(), &destination);
        let legacy_bundle = source.export_project_bundle(project.id, &legacy_destination);
        for backup in [&raw, &legacy_raw]
            .into_iter()
            .filter_map(|result| result.as_ref().ok())
        {
            assert!(matches!(
                target.inspect_import(backup),
                Err(StorageError::InvalidBackup(_))
            ));
            eprintln!("PORTABILITY_OBSERVED_UNIMPORTABLE_BACKUP corruption={corruption}");
        }
        for manifest in [&bundle, &legacy_bundle]
            .into_iter()
            .filter_map(|result| result.as_ref().ok())
        {
            assert!(matches!(
                target.inspect_import(&manifest.backup),
                Err(StorageError::InvalidBackup(_))
            ));
            eprintln!("PORTABILITY_OBSERVED_UNIMPORTABLE_BUNDLE corruption={corruption}");
        }
        assert_eq!(snapshot(&source), before);
        assert!(target.list_projects(10).unwrap().is_empty());
        assert!(
            matches!(raw, Err(StorageError::InvalidBackup(_)))
                && matches!(legacy_raw, Err(StorageError::InvalidBackup(_)))
                && matches!(bundle, Err(StorageError::InvalidBackup(_)))
                && matches!(legacy_bundle, Err(StorageError::InvalidBackup(_))),
            "exports must reject a journal that their own import validator rejects: {corruption}"
        );
        assert!(!destination.exists() && !legacy_destination.exists());
    }

    #[test]
    fn export_rejects_missing_journal_entry() {
        corrupt_journal_export_case("missing");
    }

    #[test]
    fn export_rejects_noncontiguous_journal() {
        corrupt_journal_export_case("gap");
    }

    #[test]
    fn export_rejects_untimestamped_journal() {
        corrupt_journal_export_case("timestamp");
    }

    fn append_after_size_review(path: &Path) -> u64 {
        fs::write(path, b"ordinary portable source").unwrap();
        let reviewed_size = fs::metadata(path).unwrap().len();
        let mut writer = OpenOptions::new().append(true).open(path).unwrap();
        writer
            .write_all(b" bytes appended after size review")
            .unwrap();
        writer.sync_all().unwrap();
        reviewed_size
    }

    #[test]
    fn portable_hash_rejects_source_growth_past_reviewed_budget() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.bin");
        fs::write(&source, b"control").unwrap();
        let control = reviewed_hash_source(&source, 7).unwrap();
        assert_eq!(control.size_bytes, 7);
        assert_eq!(control.sha256, hex::encode(Sha256::digest(b"control")));
        let limit = append_after_size_review(&source);
        let result = reviewed_hash_source(&source, limit);
        if let Ok(observed) = &result {
            eprintln!(
                "PORTABILITY_OBSERVED_UNBOUNDED_HASH reviewed={limit} read={}",
                observed.size_bytes
            );
            assert!(observed.size_bytes > limit);
        }
        assert!(
            matches!(result, Err(StorageError::BlobTooLarge { limit: actual, .. }) if actual == limit)
        );
    }

    #[test]
    fn portable_text_scan_rejects_source_growth_past_reviewed_budget() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.txt");
        fs::write(&source, b"control").unwrap();
        reviewed_text_source(&source, 7).unwrap();
        let limit = append_after_size_review(&source);
        let result = reviewed_text_source(&source, limit);
        if result.is_ok() {
            eprintln!(
                "PORTABILITY_OBSERVED_UNBOUNDED_TEXT_SCAN reviewed={limit} accepted={}",
                fs::metadata(&source).unwrap().len()
            );
        }
        assert!(
            matches!(result, Err(StorageError::BlobTooLarge { limit: actual, .. }) if actual == limit)
        );
    }

    #[test]
    fn portable_copy_rejects_source_growth_past_reviewed_budget() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("source.bin");
        let control = directory.path().join("control.bin");
        fs::write(&source, b"control").unwrap();
        reviewed_copy_source(&source, &control, 7).unwrap();
        assert_eq!(fs::read(control).unwrap(), b"control");
        let limit = append_after_size_review(&source);
        let target = directory.path().join("rejected.bin");
        let result = reviewed_copy_source(&source, &target, limit);
        if result.is_ok() {
            let copied = fs::metadata(&target).unwrap().len();
            eprintln!("PORTABILITY_OBSERVED_UNBOUNDED_COPY reviewed={limit} copied={copied}");
            assert!(copied > limit);
        }
        assert!(
            matches!(result, Err(StorageError::BlobTooLarge { limit: actual, .. }) if actual == limit)
        );
    }
}

#[cfg(test)]
mod portable_credential_stream_tests {
    use super::*;

    struct ShortReads<'a> {
        remaining: &'a [u8],
        stride: usize,
    }

    impl Read for ShortReads<'_> {
        fn read(&mut self, output: &mut [u8]) -> std::io::Result<usize> {
            let count = output.len().min(self.stride).min(self.remaining.len());
            output[..count].copy_from_slice(&self.remaining[..count]);
            self.remaining = &self.remaining[count..];
            Ok(count)
        }
    }

    #[test]
    fn existing_credential_patterns_are_rejected_under_every_short_read_width() {
        let mut markers = CREDENTIAL_PREFIXES
            .iter()
            .map(|(prefix, suffix)| {
                let mut marker = prefix.to_vec();
                marker.extend(std::iter::repeat_n(b'A', *suffix));
                marker
            })
            .collect::<Vec<_>>();
        markers.push(PRIVATE_KEY_MARKER.to_vec());
        markers.push([b"AKIA".as_slice(), &[b'A'; ACCESS_KEY_WIDTH - 4]].concat());
        for marker in markers {
            assert!(contains_credential_like_material(&marker));
            for stride in 1..=credential_pattern_width() + 1 {
                let mut bytes = vec![0xff; 17];
                bytes.extend_from_slice(&marker);
                bytes.extend_from_slice(&[0, 0x80]);
                let input = ShortReads {
                    remaining: &bytes,
                    stride,
                };
                let result = transfer_portable_bytes_with_credential_check(
                    input,
                    std::io::sink(),
                    bytes.len() as u64,
                    Some("portable asset"),
                );
                assert!(matches!(result, Err(StorageError::InvalidBackup(_))));
            }
        }
    }
}

#[cfg(test)]
mod font_portable_copy_export_tests {
    use super::*;
    use motionwright_domain::{
        Asset, FontPortableCopyDeclaration, FontPortableCopyPermission, FontRight, RightsStatus,
    };
    use std::cell::Cell;

    // Deliberately not a real font: this suite exercises storage policy and
    // same-stream binding. The Service suite uses the original SDK TTF.
    const STRUCTURAL_BYTES: &[u8] = b"\0\x01\0\0bounded structural font fixture";

    struct PermitTechnicalFixture {
        calls: Cell<usize>,
        prefix: usize,
    }
    impl PermitTechnicalFixture {
        fn new() -> Self {
            Self {
                calls: Cell::new(0),
                prefix: 128,
            }
        }
    }
    impl BundleAssetAdmission for PermitTechnicalFixture {
        fn prefix_limit(&self) -> usize {
            self.prefix
        }
        fn validate(&self, _: &[u8], _: u64, _: &[&Asset]) -> Result<()> {
            Ok(())
        }
        fn validate_font_export(
            &self,
            _: &Project,
            prefix: &[u8],
            descriptor: &BlobDescriptor,
            _: &[&Asset],
        ) -> Result<()> {
            self.calls.set(self.calls.get() + 1);
            assert_eq!(prefix, STRUCTURAL_BYTES);
            assert_eq!(descriptor.sha256, hex::encode(Sha256::digest(prefix)));
            assert_eq!(descriptor.size_bytes, prefix.len() as u64);
            Ok(())
        }
    }

    fn declaration(
        asset: &Asset,
        permission: FontPortableCopyPermission,
    ) -> FontPortableCopyDeclaration {
        FontPortableCopyDeclaration {
            version: 1,
            asset_id: asset.id,
            content_sha256: asset.content_sha256.clone().unwrap(),
            permission,
            origin: "Technical structural fixture; not a font".into(),
            license: "Fixture generated for storage tests".into(),
            note: None,
        }
    }

    fn fixture(
        root: &Path,
        permission: Option<FontPortableCopyPermission>,
        status: RightsStatus,
    ) -> (Store, Project) {
        let mut store = Store::open(root.join("original/state.sqlite3")).unwrap();
        let mut project = store.create_named_project("Portable font policy").unwrap();
        let input = root.join("original-source.bin");
        fs::write(&input, STRUCTURAL_BYTES).unwrap();
        let descriptor = store.ingest_blob_file(&input).unwrap();
        let asset = Asset {
            id: Uuid::now_v7(),
            name: "Structural fixture".into(),
            media_type: "application/octet-stream".into(),
            content_sha256: Some(descriptor.sha256),
            source_revision: Some("structural-test".into()),
        };
        project = store
            .apply(
                project.id,
                &project.stamp(),
                "font-fixture-asset",
                &Change::AddAsset {
                    asset: asset.clone(),
                },
            )
            .unwrap()
            .project;
        let mut visual_language = project.visual_language.clone();
        visual_language.fonts.push(FontRight {
            family: "Structural Test Family".into(),
            source: format!("asset:{}", asset.id.hyphenated()),
            rights_status: status,
        });
        project = store
            .apply(
                project.id,
                &project.stamp(),
                "font-fixture-use-right",
                &Change::SetVisualLanguage { visual_language },
            )
            .unwrap()
            .project;
        if let Some(permission) = permission {
            project = store
                .apply(
                    project.id,
                    &project.stamp(),
                    "font-fixture-copy",
                    &Change::UpsertFontPortableCopy {
                        declaration: declaration(&asset, permission),
                    },
                )
                .unwrap()
                .project;
        }
        (store, project)
    }

    fn no_publication(root: &Path, destination: &Path) {
        assert!(!destination.exists());
        assert!(!fs::read_dir(root).unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with(".motionwright-export-")
        }));
    }

    #[test]
    fn cleared_use_alone_cannot_bypass_export_copy_policy_with_a_permissive_inspector() {
        let root = tempfile::tempdir().unwrap();
        let (mut store, project) = fixture(root.path(), None, RightsStatus::Cleared);
        let admission = PermitTechnicalFixture::new();
        let destination = root.path().join("must-not-export");
        assert!(
            store
                .export_project_bundle_at_with_admission(
                    project.id,
                    &project.stamp(),
                    &destination,
                    &admission
                )
                .is_err()
        );
        assert_eq!(admission.calls.get(), 0);
        assert_eq!(store.load_project(project.id).unwrap(), project);
        no_publication(root.path(), &destination);
    }

    #[test]
    fn export_respects_prohibition_in_another_saved_branch() {
        let root = tempfile::tempdir().unwrap();
        let (mut store, mut project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        let main = project.active_branch;
        let asset = project.assets[0].clone();
        let branch_name = "Alternate edition";
        project = store
            .apply(
                project.id,
                &project.stamp(),
                "font-branch-create",
                &Change::CreateBranch {
                    name: branch_name.into(),
                },
            )
            .unwrap()
            .project;
        let alternate = project
            .branches
            .iter()
            .find(|branch| branch.name == branch_name)
            .unwrap()
            .id;
        for (request, change) in [
            (
                "font-branch-enter",
                Change::CheckoutBranch {
                    branch_id: alternate,
                },
            ),
            (
                "font-branch-prohibit",
                Change::UpsertFontPortableCopy {
                    declaration: declaration(&asset, FontPortableCopyPermission::Prohibited),
                },
            ),
            (
                "font-branch-exit",
                Change::CheckoutBranch { branch_id: main },
            ),
        ] {
            project = store
                .apply(project.id, &project.stamp(), request, &change)
                .unwrap()
                .project;
        }
        assert_eq!(
            project.production_design.font_portable_copies[0].permission,
            FontPortableCopyPermission::Allowed
        );

        drop(store);
        let mut store = Store::open(root.path().join("original/state.sqlite3")).unwrap();
        assert_eq!(store.load_project(project.id).unwrap(), project);
        let admission = PermitTechnicalFixture::new();
        let destination = root.path().join("must-not-export-branch-font");
        let result = store.export_project_bundle_at_with_admission(
            project.id,
            &project.stamp(),
            &destination,
            &admission,
        );
        assert!(
            matches!(result, Err(StorageError::InvalidBackup(reason)) if reason.contains("prohibited"))
        );
        assert_eq!(admission.calls.get(), 0);
        no_publication(root.path(), &destination);
        assert_eq!(store.load_project(project.id).unwrap(), project);

        for (request, change) in [
            (
                "font-branch-correction-enter",
                Change::CheckoutBranch {
                    branch_id: alternate,
                },
            ),
            (
                "font-branch-correction-allow",
                Change::UpsertFontPortableCopy {
                    declaration: declaration(&asset, FontPortableCopyPermission::Allowed),
                },
            ),
            (
                "font-branch-correction-exit",
                Change::CheckoutBranch { branch_id: main },
            ),
        ] {
            project = store
                .apply(project.id, &project.stamp(), request, &change)
                .unwrap()
                .project;
        }
        store
            .export_project_bundle_at_with_admission(
                project.id,
                &project.stamp(),
                &destination,
                &admission,
            )
            .unwrap();
        assert_eq!(admission.calls.get(), 1);
        assert_eq!(store.load_project(project.id).unwrap(), project);
    }

    #[test]
    fn portable_font_export_respects_use_rights_in_every_saved_branch() {
        let root = tempfile::tempdir().unwrap();
        let (mut store, mut project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        let main = project.active_branch;
        project = store
            .apply(
                project.id,
                &project.stamp(),
                "rights-create",
                &Change::CreateBranch {
                    name: "Alternate rights".into(),
                },
            )
            .unwrap()
            .project;
        let alternate = project
            .branches
            .iter()
            .find(|branch| branch.name == "Alternate rights")
            .unwrap()
            .id;
        let font_source = project.visual_language.fonts[0].source.clone();

        let admission = PermitTechnicalFixture::new();
        let destination = root.path().join("portable");
        for (name, status) in [
            ("restricted", RightsStatus::Restricted),
            ("unknown", RightsStatus::Unknown),
            ("cleared", RightsStatus::Cleared),
        ] {
            let mut change = |project: Project, operation: &str, change: Change| {
                store
                    .apply(
                        project.id,
                        &project.stamp(),
                        &format!("rights-{name}-{operation}"),
                        &change,
                    )
                    .unwrap()
                    .project
            };
            project = change(
                project,
                "enter",
                Change::CheckoutBranch {
                    branch_id: alternate,
                },
            );
            let mut visual_language = project.visual_language.clone();
            assert_eq!(visual_language.fonts[0].source, font_source);
            visual_language.fonts[0].rights_status = status.clone();
            project = change(
                project,
                "edit",
                Change::SetVisualLanguage { visual_language },
            );
            project = change(project, "exit", Change::CheckoutBranch { branch_id: main });
            assert_eq!(
                project.visual_language.fonts[0].rights_status,
                RightsStatus::Cleared
            );

            drop(store);
            store = Store::open(root.path().join("original/state.sqlite3")).unwrap();
            let result = store.export_project_bundle_at_with_admission(
                project.id,
                &project.stamp(),
                &destination,
                &admission,
            );
            if status == RightsStatus::Cleared {
                let manifest = result.unwrap();
                let blob = &manifest.blobs[0];
                assert_eq!(manifest.blobs.len(), 1);
                assert_eq!(
                    fs::read(destination.join(&blob.relative_path)).unwrap(),
                    STRUCTURAL_BYTES
                );
                assert_eq!(manifest.backup.project, project);
                assert_eq!(admission.calls.get(), 1);
            } else {
                assert!(
                    matches!(result, Err(StorageError::InvalidBackup(ref reason)) if reason.contains("use rights")),
                    "expected saved branch use rights to prevent the {name} source from exporting",
                );
                assert_eq!(admission.calls.get(), 0);
                no_publication(root.path(), &destination);
            }
            assert_eq!(store.load_project(project.id).unwrap(), project);
        }
    }

    #[test]
    fn structural_store_exports_cannot_skip_original_font_inspection() {
        let root = tempfile::tempdir().unwrap();
        let (mut store, project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        for at_revision in [false, true] {
            let destination = root.path().join(format!("uninspected-{at_revision}"));
            let result = if at_revision {
                store.export_project_bundle_at(project.id, &project.stamp(), &destination)
            } else {
                store.export_project_bundle(project.id, &destination)
            };
            assert!(result.is_err());
            no_publication(root.path(), &destination);
        }
        // Metadata backup preserves the editable declaration without copying fonts.
        assert_eq!(
            store
                .export_project_at(project.id, &project.stamp())
                .unwrap()
                .project,
            project
        );
    }

    #[test]
    fn prohibited_original_bytes_cannot_be_exported_through_an_allowed_alias() {
        let root = tempfile::tempdir().unwrap();
        let (mut store, mut project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Prohibited),
            RightsStatus::Cleared,
        );
        let mut alias = project.assets[0].clone();
        alias.id = Uuid::now_v7();
        alias.name = "Second alias for the same original".into();
        project = store
            .apply(
                project.id,
                &project.stamp(),
                "second-font-alias",
                &Change::AddAsset {
                    asset: alias.clone(),
                },
            )
            .unwrap()
            .project;
        let mut visual_language = project.visual_language.clone();
        visual_language.fonts.push(FontRight {
            family: "Second Structural Name".into(),
            source: format!("asset:{}", alias.id.hyphenated()),
            rights_status: RightsStatus::Cleared,
        });
        project = store
            .apply(
                project.id,
                &project.stamp(),
                "second-font-right",
                &Change::SetVisualLanguage { visual_language },
            )
            .unwrap()
            .project;
        project = store
            .apply(
                project.id,
                &project.stamp(),
                "second-font-copy",
                &Change::UpsertFontPortableCopy {
                    declaration: declaration(&alias, FontPortableCopyPermission::Allowed),
                },
            )
            .unwrap()
            .project;
        let admission = PermitTechnicalFixture::new();
        let destination = root.path().join("alias-must-not-export");
        assert!(
            store
                .export_project_bundle_with_admission(project.id, &destination, &admission)
                .is_err()
        );
        assert_eq!(admission.calls.get(), 0);
        assert_eq!(store.load_project(project.id).unwrap(), project);
        no_publication(root.path(), &destination);
    }

    #[test]
    fn allowed_copy_does_not_override_unknown_or_restricted_use_rights() {
        for status in [RightsStatus::Unknown, RightsStatus::Restricted] {
            let root = tempfile::tempdir().unwrap();
            let (mut store, mut project) = fixture(
                root.path(),
                Some(FontPortableCopyPermission::Allowed),
                RightsStatus::Cleared,
            );
            let mut alias = project.assets[0].clone();
            alias.id = Uuid::now_v7();
            alias.name = "Same bytes with a more restrictive use declaration".into();
            project = store
                .apply(
                    project.id,
                    &project.stamp(),
                    "restricted-alias",
                    &Change::AddAsset {
                        asset: alias.clone(),
                    },
                )
                .unwrap()
                .project;
            let mut visual_language = project.visual_language.clone();
            visual_language.fonts.push(FontRight {
                family: "Other Declared Family".into(),
                source: format!("asset:{}", alias.id.hyphenated()),
                rights_status: status,
            });
            project = store
                .apply(
                    project.id,
                    &project.stamp(),
                    "restricted-alias-rights",
                    &Change::SetVisualLanguage { visual_language },
                )
                .unwrap()
                .project;
            let admission = PermitTechnicalFixture::new();
            let destination = root.path().join("rights-must-not-export");
            assert!(
                store
                    .export_project_bundle_at_with_admission(
                        project.id,
                        &project.stamp(),
                        &destination,
                        &admission
                    )
                    .is_err()
            );
            assert_eq!(admission.calls.get(), 0);
            no_publication(root.path(), &destination);
        }
    }

    #[test]
    fn font_inspector_and_manifest_share_the_one_captured_project_snapshot() {
        struct ChangeCurrentAfterCapture {
            database: PathBuf,
            captured: Project,
            calls: Cell<usize>,
        }
        impl BundleAssetAdmission for ChangeCurrentAfterCapture {
            fn prefix_limit(&self) -> usize {
                128
            }
            fn validate(&self, _: &[u8], _: u64, _: &[&Asset]) -> Result<()> {
                Ok(())
            }
            fn validate_font_export(
                &self,
                project: &Project,
                prefix: &[u8],
                descriptor: &BlobDescriptor,
                aliases: &[&Asset],
            ) -> Result<()> {
                assert_eq!(project, &self.captured);
                assert_eq!(prefix, STRUCTURAL_BYTES);
                assert_eq!(descriptor.sha256, hex::encode(Sha256::digest(prefix)));
                assert_eq!(descriptor.size_bytes, prefix.len() as u64);
                assert_eq!(aliases, [&project.assets[0]]);
                self.calls.set(self.calls.get() + 1);
                let mut other = Store::open(&self.database)?;
                let mut changed = project.production_design.font_portable_copies[0].clone();
                changed.permission = FontPortableCopyPermission::Prohibited;
                other.apply(
                    project.id,
                    &project.stamp(),
                    "later-source-decision",
                    &Change::UpsertFontPortableCopy {
                        declaration: changed,
                    },
                )?;
                Ok(())
            }
        }
        let root = tempfile::tempdir().unwrap();
        let (mut store, project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        let admission = ChangeCurrentAfterCapture {
            database: root.path().join("original/state.sqlite3"),
            captured: project.clone(),
            calls: Cell::new(0),
        };
        let destination = root.path().join("captured-export");
        let manifest = store
            .export_project_bundle_at_with_admission(
                project.id,
                &project.stamp(),
                &destination,
                &admission,
            )
            .unwrap();
        assert_eq!(admission.calls.get(), 1);
        assert_eq!(manifest.backup.project, project);
        assert_eq!(
            fs::read(destination.join(&manifest.blobs[0].relative_path)).unwrap(),
            STRUCTURAL_BYTES
        );
        let current = store.load_project(project.id).unwrap();
        assert_eq!(current.revision, project.revision + 1);
        assert_eq!(
            current.production_design.font_portable_copies[0].permission,
            FontPortableCopyPermission::Prohibited
        );
    }

    #[test]
    fn font_source_replacement_after_admission_never_publishes_a_bundle() {
        struct ReplaceSource {
            path: PathBuf,
        }
        impl BundleAssetAdmission for ReplaceSource {
            fn prefix_limit(&self) -> usize {
                128
            }
            fn validate(&self, _: &[u8], _: u64, _: &[&Asset]) -> Result<()> {
                Ok(())
            }
            fn validate_font_export(
                &self,
                _: &Project,
                prefix: &[u8],
                _: &BlobDescriptor,
                _: &[&Asset],
            ) -> Result<()> {
                assert_eq!(prefix, STRUCTURAL_BYTES);
                fs::write(&self.path, vec![b'x'; prefix.len()])?;
                Ok(())
            }
        }
        let root = tempfile::tempdir().unwrap();
        let (mut store, project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        let digest = project.assets[0].content_sha256.as_ref().unwrap();
        let admission = ReplaceSource {
            path: store.checked_existing_blob_path(digest).unwrap(),
        };
        let destination = root.path().join("changed-original-export");
        assert!(
            store
                .export_project_bundle_at_with_admission(
                    project.id,
                    &project.stamp(),
                    &destination,
                    &admission
                )
                .is_err()
        );
        assert_eq!(store.load_project(project.id).unwrap(), project);
        no_publication(root.path(), &destination);
    }

    #[test]
    fn detached_prohibition_still_applies_to_the_same_registered_digest() {
        let root = tempfile::tempdir().unwrap();
        let (_, mut project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Prohibited),
            RightsStatus::Cleared,
        );
        let digest = project.assets[0].content_sha256.clone().unwrap();
        project.assets[0].id = Uuid::now_v7();
        project.validate().unwrap();
        let descriptor = BlobDescriptor {
            sha256: digest,
            size_bytes: STRUCTURAL_BYTES.len() as u64,
        };
        assert!(
            validate_recorded_portable_font_copy(&project, &descriptor, &[&project.assets[0]])
                .is_err()
        );
    }

    #[test]
    fn export_admission_cannot_request_an_unbounded_prefix() {
        let root = tempfile::tempdir().unwrap();
        let (mut store, project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        let admission = PermitTechnicalFixture {
            calls: Cell::new(0),
            prefix: usize::MAX,
        };
        let destination = root.path().join("unbounded-prefix");
        assert!(
            store
                .export_project_bundle_at_with_admission(
                    project.id,
                    &project.stamp(),
                    &destination,
                    &admission
                )
                .is_err()
        );
        assert_eq!(admission.calls.get(), 0);
        no_publication(root.path(), &destination);

        struct UnboundedFontPrefix;
        impl BundleAssetAdmission for UnboundedFontPrefix {
            fn prefix_limit(&self) -> usize {
                4
            }
            fn font_export_prefix_limit(&self) -> usize {
                usize::MAX
            }
            fn validate(&self, _: &[u8], _: u64, _: &[&Asset]) -> Result<()> {
                Ok(())
            }
            fn validate_font_export(
                &self,
                _: &Project,
                _: &[u8],
                _: &BlobDescriptor,
                _: &[&Asset],
            ) -> Result<()> {
                panic!("an unbounded font prefix must be refused before the callback");
            }
        }
        let destination = root.path().join("unbounded-font-prefix");
        let result = store.export_project_bundle_at_with_admission(
            project.id,
            &project.stamp(),
            &destination,
            &UnboundedFontPrefix,
        );
        assert!(
            matches!(result, Err(StorageError::InvalidBackup(message)) if message == "portable font admission prefix exceeds its memory budget")
        );
        no_publication(root.path(), &destination);
    }

    #[test]
    fn complete_font_prefix_is_selected_without_growing_the_ordinary_prefix() {
        struct NarrowAdmission {
            ordinary: Cell<usize>,
            fonts: Cell<usize>,
            font_limits: Cell<usize>,
        }
        impl BundleAssetAdmission for NarrowAdmission {
            fn prefix_limit(&self) -> usize {
                4
            }
            fn font_export_prefix_limit(&self) -> usize {
                self.font_limits.set(self.font_limits.get() + 1);
                128
            }
            fn validate(&self, prefix: &[u8], size: u64, _: &[&Asset]) -> Result<()> {
                assert_eq!(prefix.len() as u64, size.min(4));
                assert_eq!(prefix, b"ordi");
                self.ordinary.set(self.ordinary.get() + 1);
                Ok(())
            }
            fn validate_font_export(
                &self,
                _: &Project,
                bytes: &[u8],
                descriptor: &BlobDescriptor,
                _: &[&Asset],
            ) -> Result<()> {
                assert_eq!(bytes, STRUCTURAL_BYTES);
                assert_eq!(descriptor.size_bytes, bytes.len() as u64);
                assert_eq!(descriptor.sha256, hex::encode(Sha256::digest(bytes)));
                self.fonts.set(self.fonts.get() + 1);
                Ok(())
            }
        }
        let root = tempfile::tempdir().unwrap();
        let (mut store, project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        let source = root.path().join("ordinary-original.bin");
        fs::write(&source, b"ordinary complete opaque bytes").unwrap();
        let descriptor = store.ingest_blob_file(&source).unwrap();
        let asset = Asset {
            id: Uuid::now_v7(),
            name: "Ordinary source".into(),
            media_type: "application/octet-stream".into(),
            content_sha256: Some(descriptor.sha256),
            source_revision: Some("test-original".into()),
        };
        let project = store
            .apply(
                project.id,
                &project.stamp(),
                "add-ordinary-source",
                &Change::AddAsset { asset },
            )
            .unwrap()
            .project;
        let admission = NarrowAdmission {
            ordinary: Cell::new(0),
            fonts: Cell::new(0),
            font_limits: Cell::new(0),
        };
        let destination = root.path().join("narrow-prefix-export");
        let manifest = store
            .export_project_bundle_at_with_admission(
                project.id,
                &project.stamp(),
                &destination,
                &admission,
            )
            .unwrap();
        assert_eq!(manifest.backup.project, project);
        assert_eq!(manifest.blobs.len(), 2);
        assert_eq!(admission.ordinary.get(), 1);
        assert_eq!(admission.fonts.get(), 1);
        assert_eq!(
            admission.font_limits.get(),
            1,
            "ordinary content must never select the font budget"
        );
    }

    #[test]
    fn changed_font_between_prefix_and_complete_inspection_is_rejected_before_staging() {
        struct ReplaceBeforeCompleteInspection {
            path: PathBuf,
            calls: Cell<usize>,
            parsed: Cell<usize>,
        }
        impl BundleAssetAdmission for ReplaceBeforeCompleteInspection {
            fn prefix_limit(&self) -> usize {
                4
            }
            fn font_export_prefix_limit(&self) -> usize {
                self.calls.set(self.calls.get() + 1);
                let mut changed = STRUCTURAL_BYTES.to_vec();
                *changed.last_mut().unwrap() ^= 1;
                fs::write(&self.path, changed).unwrap();
                128
            }
            fn validate(&self, _: &[u8], _: u64, _: &[&Asset]) -> Result<()> {
                Ok(())
            }
            fn validate_font_export(
                &self,
                _: &Project,
                _: &[u8],
                _: &BlobDescriptor,
                _: &[&Asset],
            ) -> Result<()> {
                self.parsed.set(self.parsed.get() + 1);
                Ok(())
            }
        }
        let root = tempfile::tempdir().unwrap();
        let (mut store, project) = fixture(
            root.path(),
            Some(FontPortableCopyPermission::Allowed),
            RightsStatus::Cleared,
        );
        let source = store
            .checked_existing_blob_path(project.assets[0].content_sha256.as_ref().unwrap())
            .unwrap();
        let admission = ReplaceBeforeCompleteInspection {
            path: source,
            calls: Cell::new(0),
            parsed: Cell::new(0),
        };
        let destination = root.path().join("changed-before-complete-inspection");
        let result = store.export_project_bundle_at_with_admission(
            project.id,
            &project.stamp(),
            &destination,
            &admission,
        );
        assert!(
            matches!(result, Err(StorageError::InvalidBackup(message)) if message == "portable font changed between classification and complete inspection")
        );
        assert_eq!(admission.calls.get(), 1);
        assert_eq!(
            admission.parsed.get(),
            0,
            "changed original bytes must never reach the font callback"
        );
        assert_eq!(store.load_project(project.id).unwrap(), project);
        no_publication(root.path(), &destination);
    }

    #[test]
    fn portable_copy_readback_and_manifest_reject_a_leaf_changed_before_open() {
        struct ClearExistingOpenHook;
        impl Drop for ClearExistingOpenHook {
            fn drop(&mut self) {
                file_import::BEFORE_IMPORT_SOURCE_OPEN.with(|slot| {
                    slot.borrow_mut().take();
                });
            }
        }
        for operation in [
            "copy",
            "hash-readback",
            "credential-inspection",
            "manifest-read",
        ] {
            let root = tempfile::tempdir().unwrap();
            let source = root.path().join(if operation == "manifest-read" {
                "manifest.json"
            } else {
                "original.bin"
            });
            fs::write(&source, b"{}").unwrap();
            let target = root.path().join("must-not-be-created.bin");
            let observed = std::rc::Rc::new(Cell::new(false));
            let hook_observed = std::rc::Rc::clone(&observed);
            let hook_source = source.clone();
            let _clear = ClearExistingOpenHook;
            file_import::BEFORE_IMPORT_SOURCE_OPEN.with(|slot| {
                let previous = slot.borrow_mut().replace(Box::new(move |path: &Path| {
                    assert_eq!(path, hook_source.as_path());
                    hook_observed.set(true);
                    fs::remove_file(path).unwrap();
                    fs::create_dir(path).unwrap();
                }));
                assert!(previous.is_none(), "one original-open hook per test thread");
            });
            let result = match operation {
                "copy" => copy_portable_file(&source, &target, 2).map(|_| ()),
                "hash-readback" => hash_portable_file(&source, 2).map(|_| ()),
                "credential-inspection" => {
                    inspect_portable_file(&source, "original inspection", 2).map(|_| ())
                }
                "manifest-read" => read_bundle_manifest_bytes(root.path()).map(|_| ()),
                _ => unreachable!(),
            };
            assert!(
                observed.get(),
                "{operation} must use the existing retained-file opener"
            );
            assert!(
                result.is_err(),
                "{operation} accepted a directory replacing the original regular file"
            );
            assert!(
                !target.exists(),
                "the copy target must not be created before source admission"
            );
        }
    }
}
