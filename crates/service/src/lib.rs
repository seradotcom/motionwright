mod audio;
mod branch_combination;
mod brand_fonts;
mod change_preview;
mod code_experiment;
mod file_import;
mod font_portability;
mod import_limits;
mod jobs;
mod legacy_project_archive;
mod mlt_cleanup;
mod mlt_render_cancel;
mod models;
mod native_capsule_source;
mod observer;
mod portability;
mod project_creation;
mod project_projection;
mod read_only;
mod scene_boundary;
mod semantic_graph;
mod semantic_graph_admission;
mod svg_admission;
pub use audio::{
    AudioMeasurement, MAX_WAVEFORM_PAGE_SIZE, OriginalMixDecodeBudget, OriginalMixDecodedPcm,
    WAVEFORM_FRAMES_PER_PEAK, WaveformPage,
};
pub use branch_combination::BranchCombinationPreviewRequest;
pub use brand_fonts::{
    BrandFontSource, MAX_BRAND_FONT_BYTES, VerifiedBrandFont, brand_font_source,
};
pub use change_preview::ChangePreview;
pub use code_experiment::{
    CODE_FIXTURES, CODE_FUEL, CODE_MEMORY_BYTES, CODE_SOURCE_BYTES, CodeExperimentDescriptor,
    CodeExperimentFailure, CodeExperimentFixture, CodeExperimentObservation, CodeExperimentReport,
    CodeExperimentRequest, CodeExperimentSource, CodeInstallationStatus, CompletedCodeExperiment,
    InstalledCodeExperimentRequest, PreparedCodeExperiment,
};
pub use import_limits::ImportLimits;
pub use jobs::{
    ProductionJobApplicability, ProductionJobProgress, ProductionJobProjection, ProductionJobState,
    ProductionObservationState,
};
pub use mlt_cleanup::{
    MltCleanupInventory, MltCloseDisposition, MltClosureProjection, MltConfirmedClosures,
    OriginalMltTimeline, mlt_close_attempt_disposition, mlt_result_request, retained_mlt_close,
};
pub use mlt_render_cancel::{
    MLT_RENDER_CANCEL, MLT_RENDER_PROVIDER, MLT_RENDER_SOURCE, MLT_RENDER_SOURCE_SCHEMA,
    MLT_RENDER_START, MltRenderCancelSource, MltRenderCancellation, OriginalMltRender,
    original_mlt_render,
};
pub use models::{
    ModelContextDisclosure, ModelProviderKind, ModelRequestDraft, ModelRequestPreflight,
};
pub use native_capsule_source::{MAX_NATIVE_CAPSULE_INSPECT_BYTES, VerifiedNativeCapsuleSource};
pub use observer::{ObserverProjectSource, ObserverReview};
pub use project_projection::{
    AssetPage, AssetPageCursor, MAX_ASSET_PAGE_ITEMS, MAX_NODE_PAGE_ITEMS,
    MAX_PROJECTION_RESPONSE_BYTES, MAX_SCENE_PAGE_ITEMS, NodePage, NodePageCursor, ProjectionError,
    ProjectionFailure, ProjectionHead, ProjectionIdentity, ProjectionResult, ScenePage,
    ScenePageCursor, SceneRef, SceneSummary, portable_import_identity,
};
pub use read_only::StudioServiceReader;
pub use scene_boundary::{
    SceneBoundaryAuthoringContext, SceneBoundaryContextRequest, SceneBoundaryPredecessorContext,
};
pub use semantic_graph::SemanticGraphContextRequest;
pub use semantic_graph_admission::{
    SemanticGraphAdmission, SemanticGraphWriteLease, SemanticGraphWriteScope,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VoiceImportMetadata {
    pub name: String,
    pub media_type: String,
    pub label: String,
}

/// Backend-only verified measured voice input for canonical MLT mastering.
/// Never serialized to the WebView; the path is not an API credential.
pub struct VerifiedMasterVoice {
    pub path: PathBuf,
    pub sha256: String,
    pub size_bytes: u64,
}

use motionwright_domain::{Change, DomainError, Project, RenderTailInspectRequest, RevisionStamp};
pub use motionwright_storage::StorageError;
#[cfg(windows)]
pub use motionwright_storage::open_portable_source;
pub use motionwright_storage::{
    ASSET_MEDIA_RANGE_BYTES, CodeInstallationReceipt, FileImportCaptureTarget,
    PrivateDeliveryManifest, PrivateDeliveryPlan, StagedFileImport, VerifiedAssetMedia,
    publish_bundle_directory,
};
use motionwright_storage::{ApplyOutcome, Result as StorageResult, Store};
pub use motionwright_storage::{
    AssetIntegrityPage, AssetIntegrityRecord, AssetIntegrityStatus, BlobDescriptor,
    BundleFingerprint, BundleImportCommit, BundleImportPlan, BundleImportRecoveryRequest,
    DerivedCacheHit, DerivedCacheRecord, FileImportIntent, ImportPlan, InspectedProjectBundle,
    OtioBridgeOperation, PortableBlob, PortableExternalMaterials, ProductionReceipt,
    ProductionReceiptInput, ProductionReceiptWatermark, ProjectBackup, ProjectBundleManifest,
    ProjectCreationIntent, ProjectCreationOutcome, ProjectCursor, ProjectEvent, ProjectPage,
    ProjectSummary, RenderWindowCacheKey, RenderWindowEvictionDrainReport, RenderWindowPurgeReport,
    RootBudgetUnits, RootDispatchBudgetInput, RootDispatchBudgetOutcome, RootOperationBudget,
    RootOperationBudgetInput,
};
use parking_lot::Mutex;
use std::{
    fs,
    fs::File,
    io::{Read, Seek},
    path::{Path, PathBuf},
    sync::Arc,
};
use uuid::Uuid;

const MAX_SVG_IMPORT_BYTES: u64 = 8 * 1024 * 1024;
const SVG_SNIFF_BYTES: usize = 16 * 1024;

fn invalid_import(message: impl Into<String>) -> StorageError {
    DomainError::Invalid(message.into()).into()
}

// XML namespace prefixes are lexical aliases. An SVG element may be
// written <s:svg> or <s:script> even though its expanded element name is
// still SVG/script. This deliberately conservative lexical scan is not an
// XML renderer; it only identifies element local names for admission.
fn has_xml_element_local_name(text: &str, local_names: &[&str]) -> bool {
    text.split('<').skip(1).any(|after_lt| {
        let after_lt = after_lt.strip_prefix('/').unwrap_or(after_lt);
        let name = after_lt
            .split(|ch: char| ch.is_whitespace() || matches!(ch, '/' | '>'))
            .next()
            .unwrap_or("");
        let local_name = name.rsplit(':').next().unwrap_or("");
        local_names.contains(&local_name)
    })
}

fn source_looks_like_svg(
    input: &mut (impl Read + Seek),
    size: u64,
    media_type: &str,
) -> StorageResult<bool> {
    // An XML/SVG document can be encoded as UTF-16/UTF-32, including without
    // a BOM when its initial characters are ASCII XML/whitespace. Treating its
    // NUL-containing header as ordinary raster bytes would let a caller
    // mislabel active SVG as image/png and bypass the SVG admission guard.
    let mut header = [0_u8; 8];
    // A regular-file read is permitted to return fewer than eight bytes.
    // Finish the short header read before classifying BOM-less UTF-16/32;
    // otherwise an ASCII space followed by NUL may masquerade as a raster.
    let mut header_size = 0;
    while header_size < header.len() {
        let count = input.read(&mut header[header_size..])?;
        if count == 0 {
            break;
        }
        header_size += count;
    }
    let first = &header[..header_size.min(4)];
    // (code-unit bytes, little endian, BOM byte count)
    let mut encoded = if first.starts_with(&[0xff, 0xfe, 0, 0]) {
        Some((4_usize, true, 4_usize))
    } else if first.starts_with(&[0, 0, 0xfe, 0xff]) {
        Some((4, false, 4))
    } else if first.starts_with(&[0xff, 0xfe]) {
        Some((2, true, 2))
    } else if first.starts_with(&[0xfe, 0xff]) {
        Some((2, false, 2))
    } else if header_size >= 4
        && header[1..4] == [0, 0, 0]
        && (header[0] == b'<' || header[0].is_ascii_whitespace())
    {
        Some((4, true, 0))
    } else if header_size >= 4
        && header[..3] == [0, 0, 0]
        && (header[3] == b'<' || header[3].is_ascii_whitespace())
    {
        Some((4, false, 0))
    } else if header_size >= 4
        && header[1] == 0
        && header[3] == 0
        && (header[0] == b'<' || header[0].is_ascii_whitespace())
    {
        Some((2, true, 0))
    } else if header_size >= 4
        && header[0] == 0
        && header[2] == 0
        && (header[1] == b'<' || header[1].is_ascii_whitespace())
    {
        Some((2, false, 0))
    } else {
        None
    };

    // One BOM-less whitespace unit does not establish UTF-32 encoding: a
    // binary length may have the same bytes (for example, 00 00 00 20).
    // A complete next unit outside Unicode proves that inference wrong.
    // Keep explicit BOMs, XML openers and incomplete lookahead fail-closed.
    // Do not fall through to a UTF-16 reinterpretation of that binary header.
    if let Some((4, little_endian, 0)) = encoded {
        let leading = if little_endian { header[0] } else { header[3] };
        if leading.is_ascii_whitespace() && header_size == header.len() {
            let second = [header[4], header[5], header[6], header[7]];
            let scalar = if little_endian {
                u32::from_le_bytes(second)
            } else {
                u32::from_be_bytes(second)
            };
            if char::from_u32(scalar).is_none() {
                encoded = None;
            }
        }
    }

    if let Some((unit_bytes, little_endian, bom_bytes)) = encoded {
        // Multibyte XML-looking bytes cannot be admitted as a raster just
        // because the caller chose an image MIME and omitted the BOM.
        // Explicit text media still use the bounded decoder below, so
        // ordinary UTF-16 text without SVG is not rejected.
        if bom_bytes == 0 && !media_type.starts_with("text/") {
            return Err(invalid_import(
                "XML-like UTF-16/32 bytes cannot be admitted as opaque or raster media",
            ));
        }
        // Decode at most the existing SVG import budget. This deliberately
        // preserves ordinary UTF-16 text without SVG while failing closed
        // for malformed or oversized potentially executable XML.
        if size > MAX_SVG_IMPORT_BYTES {
            return Err(StorageError::BlobTooLarge {
                size,
                limit: MAX_SVG_IMPORT_BYTES,
            });
        }
        // Keep reading the same retained reader inspected above: a private
        // file handle or the prefix captured with a portable member's digest.
        input.rewind()?;
        let mut encoded_bytes = Vec::new();
        input
            .take(MAX_SVG_IMPORT_BYTES.saturating_add(1))
            .read_to_end(&mut encoded_bytes)?;
        if encoded_bytes.len() as u64 > MAX_SVG_IMPORT_BYTES {
            return Err(StorageError::BlobTooLarge {
                size: encoded_bytes.len() as u64,
                limit: MAX_SVG_IMPORT_BYTES,
            });
        }
        let body = encoded_bytes
            .get(bom_bytes..)
            .ok_or_else(|| invalid_import("encoded media has an incomplete XML prefix"))?;
        if !body.len().is_multiple_of(unit_bytes) {
            return Err(invalid_import(
                "encoded XML-like media contains a partial code unit",
            ));
        }
        let decoded = if unit_bytes == 2 {
            let mut units = Vec::with_capacity(body.len() / 2);
            for &bytes in body.as_chunks::<2>().0 {
                units.push(if little_endian {
                    u16::from_le_bytes(bytes)
                } else {
                    u16::from_be_bytes(bytes)
                });
            }
            String::from_utf16(&units)
                .map_err(|_| invalid_import("encoded XML-like media is not valid UTF-16"))?
        } else {
            let mut result = String::with_capacity(body.len() / 4);
            for &bytes in body.as_chunks::<4>().0 {
                let codepoint = if little_endian {
                    u32::from_le_bytes(bytes)
                } else {
                    u32::from_be_bytes(bytes)
                };
                let character = char::from_u32(codepoint)
                    .ok_or_else(|| invalid_import("encoded XML-like media is not valid UTF-32"))?;
                result.push(character);
            }
            result
        };
        // The root can use an XML namespace prefix (for example <s:svg>),
        // which cannot be identified by searching for the literal "<svg".
        // A detected encoded SVG is rejected by the UTF-8-only SVG
        // validation below; ordinary UTF-16 text without SVG stays valid.
        return Ok(has_xml_element_local_name(
            &decoded.to_ascii_lowercase(),
            &["svg"],
        ));
    }

    // Search the actual staged bytes, not only their first 16 KiB. A legal
    // XML document may have arbitrarily long leading whitespace/comments;
    // an active SVG following that prolog must not become a raster asset.
    // Typical binary media return immediately on their first non-whitespace
    // byte, preserving large-file fast paths without a second full scan.
    input.rewind()?;
    let mut chunk = [0_u8; SVG_SNIFF_BYTES];
    let mut first_chunk = true;
    let mut xml_like = false;
    let mut marker = 0_usize;
    let mut scanned = 0_u64;
    const SVG_MARKER: &[u8] = b"<svg";
    loop {
        let read = input.read(&mut chunk)?;
        if read == 0 {
            // A namespace-qualified SVG root may never contain the literal
            // "<svg" marker. Send any XML-like source through bounded UTF-8
            // active-markup admission rather than trusting a raster MIME.
            return Ok(xml_like);
        }
        let offset = if first_chunk && chunk[..read].starts_with(&[0xef, 0xbb, 0xbf]) {
            3 // Ignore one UTF-8 BOM only at the source beginning.
        } else {
            0
        };
        first_chunk = false;
        for byte in &chunk[offset..read] {
            if !xml_like {
                if byte.is_ascii_whitespace() {
                    continue;
                }
                if *byte != b'<' {
                    return Ok(false);
                }
                xml_like = true;
            }
            let normalized = byte.to_ascii_lowercase();
            if normalized == SVG_MARKER[marker] {
                marker += 1;
                if marker == SVG_MARKER.len() {
                    return Ok(true);
                }
            } else {
                marker = usize::from(normalized == b'<');
            }
        }
        scanned = scanned.saturating_add(read as u64);
        if scanned > MAX_SVG_IMPORT_BYTES {
            // Do not silently admit an oversized text/XML-like payload under
            // another caller-provided MIME after exhausting the SVG budget.
            return Err(invalid_import(
                "unrecognized XML-like asset exceeds the bounded SVG inspection budget",
            ));
        }
    }
}

fn has_event_handler(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut index = 0;
    while index + 3 < bytes.len() {
        let boundary = bytes[index].is_ascii_whitespace() || bytes[index] == b'<';
        if boundary && bytes[index + 1] == b'o' && bytes[index + 2] == b'n' {
            let mut cursor = index + 3;
            let name_start = cursor;
            while cursor < bytes.len()
                && (bytes[cursor].is_ascii_alphanumeric() || bytes[cursor] == b'-')
            {
                cursor += 1;
            }
            if cursor > name_start {
                while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                    cursor += 1;
                }
                if cursor < bytes.len() && bytes[cursor] == b'=' {
                    return true;
                }
            }
        }
        index += 1;
    }
    false
}

fn has_external_href(text: &str) -> bool {
    let mut cursor = text;
    while let Some(index) = cursor.find("href") {
        let after_name = &cursor[index + 4..];
        let after_name = after_name.trim_start();
        if let Some(after_equals) = after_name.strip_prefix('=') {
            let value = after_equals.trim_start();
            let value = if let Some(value) = value.strip_prefix('"') {
                value
            } else if let Some(value) = value.strip_prefix('\'') {
                value
            } else {
                value
            };
            if !value.is_empty() && !value.starts_with('#') {
                return true;
            }
        }
        cursor = &cursor[index + 4..];
    }
    false
}

fn validate_importable_asset(
    source: &Path,
    media_type: &str,
    original_svg_extension: bool,
) -> StorageResult<()> {
    let metadata = fs::symlink_metadata(source)?;
    let file_type = metadata.file_type();
    if file_type.is_symlink() || !file_type.is_file() {
        return Err(StorageError::UnsafeSourcePath(
            "asset import requires a regular non-symlink file".into(),
        ));
    }

    let input = File::open(source)?;
    let opened = input.metadata()?;
    if !opened.is_file() {
        return Err(StorageError::UnsafeSourcePath(
            "asset import requires an opened regular file".into(),
        ));
    }
    validate_importable_asset_reader(input, opened.len(), media_type, original_svg_extension)
}

fn validate_importable_asset_reader(
    mut input: impl Read + Seek,
    size: u64,
    media_type: &str,
    original_svg_extension: bool,
) -> StorageResult<()> {
    let declared_svg = media_type.eq_ignore_ascii_case("image/svg+xml") || original_svg_extension;
    if !declared_svg && !source_looks_like_svg(&mut input, size, media_type)? {
        return Ok(());
    }
    if size > MAX_SVG_IMPORT_BYTES {
        return Err(StorageError::BlobTooLarge {
            size,
            limit: MAX_SVG_IMPORT_BYTES,
        });
    }

    input.rewind()?;
    let mut bytes = Vec::new();
    input
        .take(MAX_SVG_IMPORT_BYTES.saturating_add(1))
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_SVG_IMPORT_BYTES {
        return Err(StorageError::BlobTooLarge {
            size: bytes.len() as u64,
            limit: MAX_SVG_IMPORT_BYTES,
        });
    }
    if bytes.len() as u64 != size {
        return Err(invalid_import(
            "SVG asset byte count changed during validation",
        ));
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| invalid_import("SVG assets must be valid UTF-8 XML"))?;
    let lowered = text.to_ascii_lowercase();
    let blocked = [
        "<script",
        "<foreignobject",
        "<iframe",
        "<object",
        "<embed",
        "<?xml-stylesheet",
        "<!doctype",
        "<!entity",
        "javascript:",
        "data:text/html",
        "url(",
        "@import",
    ];
    if blocked.iter().any(|marker| lowered.contains(marker))
        || has_xml_element_local_name(
            &lowered,
            &["script", "foreignobject", "iframe", "object", "embed"],
        )
        || has_event_handler(&lowered)
        || has_external_href(&lowered)
    {
        return Err(invalid_import(
            "active or externally-referencing SVG assets are not admitted",
        ));
    }
    svg_admission::check_svg_xml_css(text, MAX_SVG_IMPORT_BYTES as usize).map_err(|_| {
        invalid_import("active or externally-referencing SVG assets are not admitted")
    })?;
    Ok(())
}

#[derive(Clone)]
pub struct StudioService {
    store: Arc<Mutex<Store>>,
    file_import_capture: Arc<Mutex<()>>,
    asset_integrity_scan: Arc<Mutex<()>>,
    import_limits: ImportLimits,
}

fn original_mix_source_matches(
    project: &Project,
    expected: &RevisionStamp,
    asset_id: Uuid,
    digest: &str,
    media_type: &str,
) -> bool {
    project.resource_key() == expected.resource
        && project.generation == expected.generation
        && project.revision == expected.revision
        && project.assets.iter().any(|asset| {
            asset.id == asset_id
                && asset.content_sha256.as_deref() == Some(digest)
                && asset.media_type == media_type
        })
}

impl StudioService {
    pub fn open(path: impl AsRef<Path>) -> StorageResult<Self> {
        Self::open_with_import_limits(path, ImportLimits::default())
    }

    pub fn from_store(store: Store) -> Self {
        Self::from_store_with_import_limits(store, ImportLimits::default())
    }

    /// Native-host resource policy; request payloads cannot choose these limits.
    pub fn open_with_import_limits(
        path: impl AsRef<Path>,
        limits: ImportLimits,
    ) -> StorageResult<Self> {
        Ok(Self::from_store_with_import_limits(
            Store::open(path)?,
            limits,
        ))
    }

    pub fn from_store_with_import_limits(store: Store, limits: ImportLimits) -> Self {
        Self {
            store: Arc::new(Mutex::new(store)),
            file_import_capture: Arc::new(Mutex::new(())),
            asset_integrity_scan: Arc::new(Mutex::new(())),
            import_limits: limits,
        }
    }

    pub fn import_limits(&self) -> ImportLimits {
        self.import_limits
    }

    pub fn store(&self) -> Arc<Mutex<Store>> {
        Arc::clone(&self.store)
    }

    pub fn create_project(&self, title: &str) -> StorageResult<Project> {
        self.store.lock().create_named_project(title)
    }

    pub fn project(&self, id: Uuid) -> StorageResult<Project> {
        self.store.lock().load_project(id)
    }

    /// Compatibility entry point for the existing bounded audition.
    /// The source must already be an imported, exact project-owned WAV.
    pub fn decoded_stem_for_original_mix(
        &self,
        project_id: Uuid,
        expected_revision: u64,
        asset_id: Uuid,
    ) -> StorageResult<OriginalMixDecodedPcm> {
        self.decoded_stem_for_original_mix_checked(
            project_id,
            expected_revision,
            None,
            asset_id,
            OriginalMixDecodeBudget::Audition15Seconds,
        )
    }

    /// Decode an imported WAV under a closed native policy and a complete
    /// project identity. This does not resample or authorize an external effect.
    pub fn decoded_stem_for_original_mix_with_budget(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        asset_id: Uuid,
        budget: OriginalMixDecodeBudget,
    ) -> StorageResult<OriginalMixDecodedPcm> {
        self.decoded_stem_for_original_mix_checked(
            project_id,
            expected.revision,
            Some(expected),
            asset_id,
            budget,
        )
    }

    fn decoded_stem_for_original_mix_checked(
        &self,
        project_id: Uuid,
        expected_revision: u64,
        expected: Option<&RevisionStamp>,
        asset_id: Uuid,
        budget: OriginalMixDecodeBudget,
    ) -> StorageResult<OriginalMixDecodedPcm> {
        let source_limit = budget.source_bytes();
        let (initial_stamp, digest, media_type, source_bytes) = {
            let store = self.store.lock();
            let project = store.load_project(project_id)?;
            if project.revision != expected_revision {
                return Err(invalid_import(
                    "Original mix belongs to a stale project revision",
                ));
            }
            // Also capture the full identity for the revision-only old API.
            let initial_stamp = RevisionStamp::from(&project);
            if expected.is_some_and(|expected| {
                expected.resource != initial_stamp.resource
                    || expected.generation != initial_stamp.generation
                    || expected.revision != initial_stamp.revision
            }) {
                return Err(invalid_import(
                    "Original mix belongs to a stale project identity or revision",
                ));
            }
            let asset = project
                .assets
                .iter()
                .find(|asset| asset.id == asset_id)
                .ok_or_else(|| invalid_import("Selected original mix source asset is absent"))?;
            if !matches!(
                asset.media_type.as_str(),
                "audio/wav" | "audio/x-wav" | "audio/wave"
            ) {
                return Err(invalid_import(
                    "Audition needs a previously imported original WAV, not an executable/stream/unknown codec",
                ));
            }
            let media_type = asset.media_type.clone();
            let digest = asset
                .content_sha256
                .as_ref()
                .ok_or_else(|| invalid_import("Original mix WAV has no immutable source SHA-256"))?
                .clone();
            let source_bytes = store.read_blob(&digest, source_limit)?;

            // This mutex does not exclude another Store connection committing
            // while the bounded CAS capture is in progress.
            let after_capture = store.load_project(project_id)?;
            if !original_mix_source_matches(
                &after_capture,
                &initial_stamp,
                asset_id,
                &digest,
                &media_type,
            ) {
                return Err(invalid_import(
                    "Original audio was changed or removed during source capture",
                ));
            }
            (initial_stamp, digest, media_type, source_bytes)
        };
        let captured_len = source_bytes.len();

        #[cfg(test)]
        audio::run_original_mix_decode_hook();

        // Move the verified container into the only original-mix decoder.
        // Its input/reader drop before return, outside the Store mutex.
        let decoded = audio::decode_original_mix_pcm_bytes(source_bytes, &digest, budget)?;

        #[cfg(test)]
        audio::run_original_mix_recheck_hook();

        {
            let store = self.store.lock();
            // Recheck the current CAS with the same finite reader. This temporary
            // drops before the fresh project read; it is not the PCM authority.
            let fresh_len = store.read_blob(&digest, source_limit)?.len();
            if fresh_len != captured_len {
                return Err(invalid_import(
                    "Original audio byte length changed during source decode",
                ));
            }
            let latest = store.load_project(project_id)?;
            if !original_mix_source_matches(&latest, &initial_stamp, asset_id, &digest, &media_type)
            {
                return Err(invalid_import(
                    "Original audio was changed or removed during source decode",
                ));
            }
        }
        Ok(decoded)
    }

    /// Explicit read-only, bounded SHA-256 inspection of assets already
    /// referenced by the exact project revision. No file paths cross IPC.
    pub fn asset_integrity_page(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        offset: Option<usize>,
        limit: usize,
    ) -> StorageResult<AssetIntegrityPage> {
        // Preserve one bounded scan at a time while leaving SQLite available
        // for normal reads and saves during filesystem I/O.
        let _scan = self.asset_integrity_scan.lock();
        let inspect = self
            .store
            .lock()
            .prepare_asset_integrity_page(project_id, expected, offset, limit)?;
        #[cfg(test)]
        asset_integrity_concurrency_tests::before_hash();
        let report = inspect();
        let current = self.project(project_id)?.stamp();
        if current.resource != expected.resource || current.generation != expected.generation {
            return Err(StorageError::GenerationConflict);
        }
        if current.revision != expected.revision {
            return Err(StorageError::Conflict {
                expected: expected.revision,
                actual: current.revision,
            });
        }
        Ok(report)
    }

    pub fn projects(&self, limit: usize) -> StorageResult<Vec<Project>> {
        self.store.lock().list_projects(limit)
    }

    pub fn project_summaries(
        &self,
        cursor: Option<&ProjectCursor>,
        limit: usize,
    ) -> StorageResult<ProjectPage> {
        self.store.lock().list_project_summaries(cursor, limit)
    }

    pub fn export_project(&self, id: Uuid) -> StorageResult<ProjectBackup> {
        self.store.lock().export_project(id)
    }

    pub fn inspect_import(&self, backup: &ProjectBackup) -> StorageResult<ImportPlan> {
        self.store.lock().inspect_import(backup)
    }

    pub fn import_project(&self, backup: &ProjectBackup) -> StorageResult<Project> {
        self.store.lock().import_project(backup)
    }

    pub fn ingest_blob_file(&self, source: impl AsRef<Path>) -> StorageResult<BlobDescriptor> {
        self.store.lock().ingest_blob_file(source)
    }

    /// Owner-only verified SFX WAV source read for native PCM mixing. No
    /// filesystem paths or audio bytes are exposed through WebView/SDK args.
    /// A referenced Asset and exact project revision must own the SHA-256.
    pub fn verified_semantic_sfx_wav(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        asset_id: Uuid,
        digest: &str,
    ) -> StorageResult<Vec<u8>> {
        const MAX_SFX_WAV_BYTES: u64 = 4 * 1024 * 1024;
        let store = self.store.lock();
        let project = store.load_project(project_id)?;
        if expected.resource != project.resource_key() || expected.generation != project.generation
        {
            return Err(StorageError::GenerationConflict);
        }
        if expected.revision != project.revision {
            return Err(StorageError::Conflict {
                expected: expected.revision,
                actual: project.revision,
            });
        }
        if !project
            .audio
            .sfx_cues
            .iter()
            .any(|cue| cue.source_asset_id == asset_id && cue.source_sha256 == digest)
            || !project.assets.iter().any(|asset| {
                asset.id == asset_id
                    && ["audio/wav", "audio/x-wav", "audio/wave"]
                        .contains(&asset.media_type.as_str())
                    && asset.content_sha256.as_deref() == Some(digest)
            })
        {
            return Err(DomainError::Invalid(
                "SFX content-addressed asset is not attached to this project revision".into(),
            )
            .into());
        }
        store.read_blob(digest, MAX_SFX_WAV_BYTES)
    }

    /// Original Project media only. Hash outside the Store mutex, then recheck
    /// the original stamp before admitting a retained, bounded source reader.
    pub fn verified_asset_media(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        asset_id: Uuid,
        sha256: &str,
    ) -> StorageResult<motionwright_storage::VerifiedAssetMedia> {
        let source = self
            .store
            .lock()
            .open_asset_media_source(project_id, expected, asset_id, sha256)?;
        let verified = source.verify()?;
        let current = self.project(project_id)?;
        if current.generation != expected.generation || current.revision != expected.revision {
            return Err(DomainError::Invalid(
                "Project changed during original media preparation".into(),
            )
            .into());
        }
        Ok(verified)
    }

    pub fn registered_capture_png(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        capture_id: Uuid,
        screenshot_sha256: &str,
    ) -> StorageResult<Vec<u8>> {
        self.store.lock().registered_capture_png(
            project_id,
            expected,
            capture_id,
            screenshot_sha256,
        )
    }

    /// Owner-side, bounded image read. The current exact revision must own
    /// this PNG asset; SHA-256 CAS verification remains in Store::read_blob.
    /// This exposes no arbitrary path and conveys no Native render authority.
    pub fn verified_render_png_asset(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        asset_id: Uuid,
        digest: &str,
    ) -> StorageResult<Vec<u8>> {
        let store = self.store.lock();
        let project = store.load_project(project_id)?;
        if expected.resource != project.resource_key() || expected.generation != project.generation
        {
            return Err(StorageError::GenerationConflict);
        }
        if expected.revision != project.revision {
            return Err(StorageError::Conflict {
                expected: expected.revision,
                actual: project.revision,
            });
        }
        if !project.assets.iter().any(|asset| {
            asset.id == asset_id
                && asset.media_type == "image/png"
                && asset.content_sha256.as_deref() == Some(digest)
        }) {
            return Err(DomainError::Invalid(
                "The PNG is not owned by this saved project revision".into(),
            )
            .into());
        }
        let bytes = store.read_blob(digest, 32 * 1024 * 1024)?;
        if bytes.len() < 24 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") || &bytes[12..16] != b"IHDR"
        {
            return Err(
                DomainError::Invalid("The retained render asset is not a PNG".into()).into(),
            );
        }
        Ok(bytes)
    }

    pub fn put_derived_cache_file(
        &self,
        scope: &str,
        kind: &str,
        fingerprint_sha256: &str,
        source: impl AsRef<Path>,
        work_units: u64,
    ) -> StorageResult<DerivedCacheRecord> {
        self.store.lock().put_derived_cache_file(
            scope,
            kind,
            fingerprint_sha256,
            source,
            work_units,
        )
    }

    pub fn lookup_derived_cache(
        &self,
        scope: &str,
        kind: &str,
        fingerprint_sha256: &str,
    ) -> StorageResult<Option<DerivedCacheHit>> {
        self.store
            .lock()
            .lookup_derived_cache(scope, kind, fingerprint_sha256)
    }

    /// Source-window derived proxy admission: not a native renderer cache grant.
    pub fn put_render_window_proxy(
        &self,
        key: &RenderWindowCacheKey,
        source: impl AsRef<Path>,
        work_units: u64,
    ) -> StorageResult<DerivedCacheRecord> {
        self.store
            .lock()
            .put_render_window_proxy(key, source, work_units)
    }

    /// Verify expected bytes during the bounded capture, before proxy admission.
    pub fn put_render_window_proxy_verified(
        &self,
        key: &RenderWindowCacheKey,
        source: impl AsRef<Path>,
        expected_source: &BlobDescriptor,
        max_bytes: u64,
        work_units: u64,
    ) -> StorageResult<DerivedCacheRecord> {
        self.store.lock().put_render_window_proxy_verified(
            key,
            source,
            expected_source,
            max_bytes,
            work_units,
        )
    }

    pub fn lookup_render_window_proxy(
        &self,
        key: &RenderWindowCacheKey,
    ) -> StorageResult<Option<DerivedCacheHit>> {
        self.store.lock().lookup_render_window_proxy(key)
    }

    pub fn purge_render_window_proxies(
        &self,
        project_id: Uuid,
        request: &RenderTailInspectRequest,
    ) -> StorageResult<RenderWindowPurgeReport> {
        self.store
            .lock()
            .purge_render_window_proxies(project_id, request)
    }

    pub fn drain_render_window_evictions(
        &self,
        limit: usize,
    ) -> StorageResult<RenderWindowEvictionDrainReport> {
        self.store.lock().drain_render_window_evictions(limit)
    }

    pub fn import_asset_file(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        source: impl AsRef<Path>,
        name: String,
        media_type: String,
    ) -> StorageResult<ApplyOutcome> {
        self.import_file_with_identity(
            project_id,
            expected,
            request_id,
            source.as_ref(),
            FileImportIntent::Asset { name, media_type },
            None,
        )
    }

    /// Canonical import bound to an independently observed source descriptor.
    ///
    /// The existing capture is checked before immutable publication or apply.
    /// Voice and native-capsule admission retain their existing interpretation
    /// and guards. A known replay verifies the supplied source in one read;
    /// it does not ingest, repair CAS or remeasure a voice take. This method
    /// grants no provider operation and never retries an unknown mutation.
    pub fn import_file_verified(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        source: impl AsRef<Path>,
        expected_source: &BlobDescriptor,
        intent: FileImportIntent,
    ) -> StorageResult<ApplyOutcome> {
        self.import_file_with_identity(
            project_id,
            expected,
            request_id,
            source.as_ref(),
            intent,
            Some(expected_source),
        )
    }

    /// Adopt an independently captured byte sequence through the same import
    /// pipeline as import_file_verified, without reopening the original path.
    ///
    /// Scope/revision, bounded staging, credential and media validation, exact
    /// descriptor checks, CAS publication and idempotent receipts remain shared.
    /// The caller must own and authenticate the capture and its local adoption
    /// authority; bytes or a provider observation do not create that authority.
    /// Known replay only checks these bytes and returns the original receipt.
    pub fn import_bytes_verified(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        bytes: &[u8],
        expected_source: &BlobDescriptor,
        intent: FileImportIntent,
    ) -> StorageResult<ApplyOutcome> {
        self.import_bytes_with_identity(
            project_id,
            expected,
            request_id,
            bytes,
            intent,
            expected_source,
        )
    }

    pub fn waveform_page(
        &self,
        project_id: Uuid,
        track_id: Uuid,
        page_index: u64,
        page_size: usize,
    ) -> StorageResult<WaveformPage> {
        let start_peak = audio::waveform_page_start(page_index, page_size)?;

        let (track, verify_original, capture_original) = {
            let store = self.store.lock();
            let project = store.load_project(project_id)?;
            let track = project
                .audio
                .voice_tracks
                .iter()
                .find(|track| track.id == track_id)
                .cloned()
                .ok_or(StorageError::NotFound)?;
            let asset = project
                .assets
                .iter()
                .find(|asset| asset.id == track.asset_id)
                .ok_or(StorageError::NotFound)?;
            if asset.content_sha256.as_deref() != Some(track.source_sha256.as_str()) {
                return Err(StorageError::InvalidDerivedCache(
                    "voice track and immutable asset digests do not match".into(),
                ));
            }
            // Refuse requests beyond the saved measurement before verifying or decoding the source.
            let measured_frames = i128::from(track.measured_duration.num)
                * i128::from(track.sample_rate_hz)
                / i128::from(track.measured_duration.den);
            let first_frame = i128::from(start_peak) * i128::from(audio::WAVEFORM_FRAMES_PER_PEAK);
            if page_index != 0 && first_frame >= measured_frames {
                return Err(invalid_import(
                    "waveform page is outside the available proxy",
                ));
            }

            let verify_original = store.prepare_verified_blob_path(&track.source_sha256);
            let capture_original = store.prepare_verified_blob_file(
                &track.source_sha256,
                self.import_limits.source_bytes(),
            );
            (track, verify_original, capture_original)
        };

        let duration_matches = |frames: u64| {
            i128::from(frames) * i128::from(track.measured_duration.den)
                == i128::from(track.measured_duration.num) * i128::from(track.sample_rate_hz)
        };
        let fingerprint =
            audio::waveform_fingerprint(&track.source_sha256, audio::WAVEFORM_FRAMES_PER_PEAK)?;
        let scope = format!(
            "project:{project_id}:voice:{track_id}:source:{}",
            track.source_sha256
        );
        let kind = "waveform-proxy";

        let capture_proxy = || {
            let capture =
                self.store
                    .lock()
                    .prepare_derived_cache_capture(&scope, kind, &fingerprint)?;
            capture()
        };
        let proxy = match capture_proxy()? {
            Some(proxy) => {
                verify_original()?;
                proxy
            }
            None => {
                let source = capture_original()?;
                let temporary = std::env::temp_dir()
                    .join(format!("motionwright-waveform-{}.mwpeak", Uuid::now_v7()));
                let generated = audio::generate_waveform_proxy(
                    source,
                    &track.source_sha256,
                    &temporary,
                    audio::WAVEFORM_FRAMES_PER_PEAK,
                );
                let summary = match generated {
                    Ok(summary) => summary,
                    Err(error) => {
                        let _ = fs::remove_file(&temporary);
                        return Err(error);
                    }
                };

                if summary.sample_rate_hz != track.sample_rate_hz
                    || summary.channels != track.channels
                    || !duration_matches(summary.total_frames)
                {
                    let _ = fs::remove_file(&temporary);
                    return Err(StorageError::InvalidDerivedCache(
                        "waveform decode does not match measured voice-track evidence".into(),
                    ));
                }

                let admitted = self.put_derived_cache_file(
                    &scope,
                    kind,
                    &fingerprint,
                    &temporary,
                    summary.peak_count,
                );
                let _ = fs::remove_file(&temporary);
                admitted?;
                capture_proxy()?.ok_or_else(|| {
                    StorageError::InvalidDerivedCache(
                        "waveform proxy disappeared after cache admission".into(),
                    )
                })?
            }
        };

        let page = audio::read_waveform_page(
            proxy.into_file(),
            &track.source_sha256,
            track.sample_rate_hz,
            track.channels,
            page_index,
            page_size,
        )?;
        if !duration_matches(page.total_frames) {
            return Err(StorageError::InvalidDerivedCache(
                "waveform proxy does not match measured voice-track duration".into(),
            ));
        }
        Ok(page)
    }

    /// Return an existing immutable, SHA-256-verified WAV source bound to a
    /// measured 48 kHz stereo voice take and exact application revision.
    /// This is only called by the owner's trusted desktop mastering command.
    pub fn verified_master_voice(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        track_id: Uuid,
    ) -> StorageResult<VerifiedMasterVoice> {
        const MAX_SOURCE_BYTES: u64 = 256 * 1024 * 1024;
        let store = self.store.lock();
        let project = store.load_project(project_id)?;
        if expected.resource != project.resource_key() || expected.generation != project.generation
        {
            return Err(StorageError::GenerationConflict);
        }
        if expected.revision != project.revision {
            return Err(StorageError::Conflict {
                expected: expected.revision,
                actual: project.revision,
            });
        }
        let track = project
            .audio
            .voice_tracks
            .iter()
            .find(|track| track.id == track_id)
            .ok_or_else(|| invalid_import("Selected measured voice take is unavailable"))?;
        if track.sample_rate_hz != 48_000 || track.channels != 2 {
            return Err(invalid_import(
                "Native AV mastering requires measured 48 kHz stereo audio",
            ));
        }
        let asset = project
            .assets
            .iter()
            .find(|asset| asset.id == track.asset_id)
            .ok_or_else(|| invalid_import("Measured voice asset is missing from the project"))?;
        if asset.content_sha256.as_deref() != Some(track.source_sha256.as_str())
            || !matches!(
                asset.media_type.as_str(),
                "audio/wav" | "audio/wave" | "audio/x-wav"
            )
        {
            return Err(invalid_import(
                "Native AV mastering requires the exact SHA-256-bound imported WAV asset",
            ));
        }
        let path = store.verified_blob_path(&track.source_sha256)?;
        let size_bytes = fs::metadata(&path)?.len();
        if !(44..=MAX_SOURCE_BYTES).contains(&size_bytes) {
            return Err(invalid_import(
                "Measured WAV exceeds the bounded AV master input size",
            ));
        }
        Ok(VerifiedMasterVoice {
            path,
            sha256: track.source_sha256.clone(),
            size_bytes,
        })
    }

    pub fn import_voice_file(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        source: impl AsRef<Path>,
        metadata: VoiceImportMetadata,
    ) -> StorageResult<ApplyOutcome> {
        self.import_file_with_identity(
            project_id,
            expected,
            request_id,
            source.as_ref(),
            FileImportIntent::Voice {
                name: metadata.name,
                media_type: metadata.media_type,
                label: metadata.label,
            },
            None,
        )
    }

    pub fn export_project_bundle(
        &self,
        id: Uuid,
        destination: impl AsRef<Path>,
    ) -> StorageResult<ProjectBundleManifest> {
        let destination = destination.as_ref();
        if destination.exists() {
            return Err(motionwright_storage::StorageError::DestinationExists);
        }
        self.export_bundle_snapshot(
            id,
            None,
            destination,
            &font_portability::FontBundleExportAdmission,
        )
    }

    pub fn inspect_project_bundle(
        &self,
        source: impl AsRef<Path>,
    ) -> StorageResult<BundleImportPlan> {
        self.inspect_bundle_directory(source.as_ref(), &portability::SvgBundleAdmission)
            .map(|inspected| inspected.plan)
    }

    pub fn import_project_bundle(&self, source: impl AsRef<Path>) -> StorageResult<Project> {
        self.import_bundle_directory(
            source.as_ref(),
            None,
            &portability::SvgBundleAdmission,
            || Ok(()),
        )
    }

    /// Atomic cross-process application recovery claim, not an execution grant.
    pub fn claim_recovery_stage(
        &self,
        input: ProductionReceiptInput,
    ) -> StorageResult<ProductionReceipt> {
        self.store.lock().claim_recovery_stage(input)
    }

    /// New durable root; this does not convey a Broker permission or native grant.
    pub fn create_root_operation_budget(
        &self,
        input: RootOperationBudgetInput,
    ) -> StorageResult<RootOperationBudget> {
        self.store.lock().create_root_operation_budget(input)
    }

    pub fn root_operation_budget(
        &self,
        project_id: Uuid,
        root_id: Uuid,
    ) -> StorageResult<RootOperationBudget> {
        self.store.lock().root_operation_budget(project_id, root_id)
    }

    pub fn root_operation_budget_for_key(
        &self,
        project_id: Uuid,
        operation_key: &str,
    ) -> StorageResult<Option<RootOperationBudget>> {
        self.store
            .lock()
            .root_operation_budget_for_key(project_id, operation_key)
    }

    /// Transactionally retain debit and original dispatching intent before effect.
    pub fn root_operation_budget_for_dispatch(
        &self,
        dispatch: &ProductionReceipt,
    ) -> StorageResult<Option<RootOperationBudget>> {
        self.store
            .lock()
            .root_operation_budget_for_dispatch(dispatch)
    }

    pub fn admit_root_operation_dispatch(
        &self,
        input: RootDispatchBudgetInput,
    ) -> StorageResult<RootDispatchBudgetOutcome> {
        self.store.lock().admit_root_operation_dispatch(input)
    }

    pub fn append_production_receipt(
        &self,
        input: ProductionReceiptInput,
    ) -> StorageResult<ProductionReceipt> {
        self.store.lock().append_production_receipt(input)
    }

    pub fn unsettled_otio_bridge(
        &self,
        project_id: Uuid,
        generation: Uuid,
        operation: OtioBridgeOperation,
    ) -> StorageResult<Option<ProductionReceipt>> {
        self.store
            .lock()
            .unsettled_otio_bridge(project_id, generation, operation)
    }

    pub fn unsettled_otio_bridges_at(
        &self,
        project_id: Uuid,
        generation: Uuid,
        revision: u64,
    ) -> StorageResult<Vec<(OtioBridgeOperation, ProductionReceipt)>> {
        self.store
            .lock()
            .unsettled_otio_bridges_at(project_id, generation, revision)
    }

    pub fn original_production_receipt_pair(
        &self,
        project_id: Uuid,
        request_id: &str,
    ) -> StorageResult<Vec<ProductionReceipt>> {
        self.store
            .lock()
            .original_production_receipt_pair(project_id, request_id)
    }

    pub fn production_receipt_committed_before(
        &self,
        project_id: Uuid,
        earlier: Uuid,
        later: Uuid,
    ) -> StorageResult<bool> {
        self.store
            .lock()
            .production_receipt_committed_before(project_id, earlier, later)
    }

    pub fn latest_production_receipt(
        &self,
        project_id: Uuid,
        request_id: &str,
    ) -> StorageResult<Option<ProductionReceipt>> {
        self.store
            .lock()
            .latest_production_receipt(project_id, request_id)
    }

    pub fn production_receipts(
        &self,
        project_id: Uuid,
        limit: usize,
    ) -> StorageResult<Vec<ProductionReceipt>> {
        self.store.lock().production_receipts(project_id, limit)
    }

    pub fn model_request_preflight(
        &self,
        project_id: Uuid,
        draft: &ModelRequestDraft,
    ) -> StorageResult<ModelRequestPreflight> {
        let store = self.store.lock();
        let project = store.load_project(project_id)?;
        models::build_model_request_preflight(&store, &project, draft)
    }

    pub fn production_jobs(
        &self,
        project_id: Uuid,
        limit: usize,
    ) -> StorageResult<Vec<ProductionJobProjection>> {
        // Studio must use the same watermark-bound original receipt history
        // as the complete Native SDK enumeration, not a 256-row suffix that
        // silently turns acknowledged starts into orphans.
        let watermark = self.production_receipt_watermark(project_id)?;
        let mut jobs = self.production_jobs_snapshot(project_id, &watermark)?;
        jobs.truncate(limit.clamp(1, 64));
        Ok(jobs)
    }

    /// Snapshot the locally persisted production receipt stream independently
    /// from the creative project's generation/revision.
    pub fn production_receipt_watermark(
        &self,
        project_id: Uuid,
    ) -> StorageResult<ProductionReceiptWatermark> {
        let store = self.store.lock();
        let _project = store.load_project(project_id)?;
        store.production_receipt_watermark(project_id)
    }

    /// Read a bounded receipt keyset page and reject concurrent changes to
    /// its stream identity even if the creative project revision is unchanged.
    pub fn production_receipts_snapshot_page(
        &self,
        project_id: Uuid,
        expected: &ProductionReceiptWatermark,
        before: Option<Uuid>,
        limit: usize,
    ) -> StorageResult<Vec<ProductionReceipt>> {
        let store = self.store.lock();
        let _project = store.load_project(project_id)?;
        if store.production_receipt_watermark(project_id)? != *expected {
            return Err(StorageError::ReceiptStreamChanged);
        }
        let receipts = match expected.latest_id {
            Some(head) => store.production_receipts_before(project_id, head, before, limit)?,
            None if before.is_some() => {
                return Err(invalid_import(
                    "A receipt cursor cannot resolve in an empty snapshot",
                ));
            }
            None => Vec::new(),
        };
        if store.production_receipt_watermark(project_id)? != *expected {
            return Err(StorageError::ReceiptStreamChanged);
        }
        Ok(receipts)
    }

    /// Reconstruct the full canonical local job projection over a fixed
    /// receipt snapshot, not the old latest-256-receipts UI window. A bounded
    /// ceiling refuses oversized scans instead of claiming fake completeness.
    pub fn production_jobs_snapshot(
        &self,
        project_id: Uuid,
        expected: &ProductionReceiptWatermark,
    ) -> StorageResult<Vec<ProductionJobProjection>> {
        self.production_jobs_with_projection(project_id, expected, jobs::derive_production_jobs_all)
    }

    fn production_jobs_with_projection(
        &self,
        project_id: Uuid,
        expected: &ProductionReceiptWatermark,
        project_jobs: impl FnOnce(&[ProductionReceipt], Uuid, u64) -> Vec<ProductionJobProjection>,
    ) -> StorageResult<Vec<ProductionJobProjection>> {
        let (stamp, branch) = {
            let store = self.store.lock();
            let project = store.load_project(project_id)?;
            if store.production_receipt_watermark(project_id)? != *expected {
                return Err(StorageError::ReceiptStreamChanged);
            }
            (project.stamp(), project.active_branch)
        };
        let mut receipts = self.capture_production_receipts(
            project_id,
            expected,
            "Production job enumeration exceeds the bounded 20,000-receipt safety budget; no complete claim was made",
        )?;
        // Reverse the bounded capture to durable commit order. Project it
        // outside the Store lock, then recheck both source identities.
        receipts.reverse();
        let jobs = project_jobs(&receipts, stamp.generation, stamp.revision);
        let store = self.store.lock();
        let current = store.load_project(project_id)?;
        if current.stamp() != stamp
            || current.active_branch != branch
            || store.production_receipt_watermark(project_id)? != *expected
        {
            return Err(StorageError::ReceiptStreamChanged);
        }
        Ok(jobs)
    }

    /// Reads inside one admitted watermark. Callers verify the project and
    /// watermark after projecting the captured receipts.
    fn capture_production_receipts(
        &self,
        project_id: Uuid,
        expected: &ProductionReceiptWatermark,
        budget_error: &str,
    ) -> StorageResult<Vec<ProductionReceipt>> {
        const MAX_RECEIPTS: u64 = 20_000;
        const PAGE_SIZE: usize = 256;
        if expected.count > MAX_RECEIPTS {
            return Err(invalid_import(budget_error));
        }
        let mut receipts = Vec::with_capacity(expected.count as usize);
        if let Some(head) = expected.latest_id {
            let mut before = None;
            loop {
                // Yield the shared Store after each bounded read.
                let batch = self
                    .store
                    .lock()
                    .production_receipts_before(project_id, head, before, PAGE_SIZE)?;
                if receipts.len() + batch.len() > expected.count as usize {
                    return Err(StorageError::ReceiptStreamChanged);
                }
                before = batch.last().map(|item| item.id);
                let full_page = batch.len() == PAGE_SIZE;
                receipts.extend(batch);
                if !full_page {
                    break;
                }
            }
        }
        if receipts.len() as u64 != expected.count {
            return Err(StorageError::ReceiptStreamChanged);
        }
        Ok(receipts)
    }

    /// Exact project and receipt-watermark-bound read-only MLT lifetime
    /// inventory. Never queries Semwright or requests destructive cleanup.
    pub fn mlt_cleanup_inventory_snapshot(
        &self,
        project_id: Uuid,
        expected_generation: Uuid,
        expected_revision: u64,
    ) -> StorageResult<MltCleanupInventory> {
        let (initial, watermark) = {
            let store = self.store.lock();
            let project = store.load_project(project_id)?;
            if project.generation != expected_generation || project.revision != expected_revision {
                return Err(StorageError::GenerationConflict);
            }
            (project, store.production_receipt_watermark(project_id)?)
        };
        let mut receipts = self.capture_production_receipts(
            project_id,
            &watermark,
            "MLT cleanup inventory exceeds the bounded receipt evidence budget",
        )?;
        receipts.reverse();
        let report = mlt_cleanup::derive_mlt_cleanup_inventory(&initial, &watermark, &receipts)
            .ok_or(StorageError::ReceiptStreamChanged)?;
        let store = self.store.lock();
        let current = store.load_project(project_id)?;
        if current.stamp() != initial.stamp()
            || current.active_branch != initial.active_branch
            || store.production_receipt_watermark(project_id)? != watermark
        {
            return Err(StorageError::ReceiptStreamChanged);
        }
        Ok(report)
    }

    pub fn history_recent(
        &self,
        id: Uuid,
        through_revision: u64,
        limit: usize,
    ) -> StorageResult<Vec<ProjectEvent>> {
        self.store
            .lock()
            .event_records_through(id, through_revision, limit)
    }

    pub fn history(
        &self,
        id: Uuid,
        after_revision: u64,
        limit: usize,
    ) -> StorageResult<Vec<ProjectEvent>> {
        self.store
            .lock()
            .event_records_since(id, after_revision, limit)
    }

    pub fn apply(
        &self,
        id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        change: &Change,
    ) -> StorageResult<ApplyOutcome> {
        self.require_semantic_graph_write_admission(change)?;
        self.store.lock().apply(id, expected, request_id, change)
    }
}

#[cfg(test)]
mod asset_integrity_concurrency_tests {
    use super::*;
    use motionwright_domain::Asset;

    std::thread_local! {
        static BEFORE_HASH: std::cell::RefCell<Option<Box<dyn FnOnce()>>> =
            const { std::cell::RefCell::new(None) };
    }

    pub(super) fn before_hash() {
        if let Some(observe) = BEFORE_HASH.with(|slot| slot.borrow_mut().take()) {
            observe();
        }
    }

    #[test]
    fn asset_integrity_yields_the_store_and_rejects_a_superseded_page() {
        let directory = tempfile::tempdir().unwrap();
        let source = directory.path().join("original.txt");
        let bytes = b"Original asset for the integrity audit.";
        fs::write(&source, bytes).unwrap();
        let service = StudioService::open(directory.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("Integrity audit snapshot").unwrap();
        let blob = service.store.lock().ingest_blob_file(&source).unwrap();
        let asset_id = Uuid::new_v4();
        let project = service
            .apply(
                initial.id,
                &initial.stamp(),
                "register-original-asset",
                &Change::AddAsset {
                    asset: Asset {
                        id: asset_id,
                        name: "original.txt".into(),
                        media_type: "text/plain".into(),
                        content_sha256: Some(blob.sha256),
                        source_revision: None,
                    },
                },
            )
            .unwrap()
            .project;
        let id = project.id;
        let stamp = project.stamp();
        let during_hash = service.clone();
        let before_edit = stamp.clone();
        BEFORE_HASH.with(|slot| {
            *slot.borrow_mut() = Some(Box::new(move || {
                assert!(
                    during_hash.store.try_lock().is_some(),
                    "hashing retained the Store"
                );
                assert!(during_hash.asset_integrity_scan.try_lock().is_none());
                during_hash
                    .apply(
                        id,
                        &before_edit,
                        "edit-during-integrity-read",
                        &Change::RenameProject {
                            title: "Edited during integrity audit".into(),
                        },
                    )
                    .unwrap();
            }));
        });
        let result = service.asset_integrity_page(id, &stamp, None, 8);
        assert!(
            matches!(result, Err(StorageError::Conflict { expected, actual })
            if expected == stamp.revision && actual == stamp.revision + 1)
        );

        let current = service.project(id).unwrap();
        let report = service
            .asset_integrity_page(id, &current.stamp(), None, 8)
            .unwrap();
        assert!(report.complete);
        assert_eq!(report.checked_bytes, bytes.len() as u64);
        assert_eq!(report.items[0].asset_id, asset_id);
        assert_eq!(
            report.items[0].status,
            motionwright_storage::AssetIntegrityStatus::Verified
        );
    }
}

#[cfg(test)]
mod production_jobs_snapshot_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn job_projection_yields_the_store_and_rejects_a_changed_snapshot() {
        for append_receipt in [false, true] {
            let directory = tempfile::tempdir().unwrap();
            let service = StudioService::open(directory.path().join("jobs.sqlite3")).unwrap();
            let project = service.create_project("Original job projection").unwrap();
            let begin = ProductionReceiptInput {
                project_id: project.id,
                generation: project.generation,
                revision: project.revision,
                request_id: "original-start".into(),
                request_sha256: "a".repeat(64),
                command: "driver.motion-canvas.render.start".into(),
                stage: "dispatching".into(),
                payload: json!({}),
            };
            service.append_production_receipt(begin.clone()).unwrap();
            let watermark = service.production_receipt_watermark(project.id).unwrap();
            let result = service.production_jobs_with_projection(
                project.id,
                &watermark,
                |receipts, generation, revision| {
                    assert_eq!(receipts.len(), 1);
                    assert_eq!(
                        (generation, revision),
                        (project.generation, project.revision)
                    );
                    assert!(
                        service.store.try_lock().is_some(),
                        "job projection owns the Store"
                    );
                    if append_receipt {
                        service
                            .append_production_receipt(ProductionReceiptInput {
                                request_id: "later-start".into(),
                                ..begin
                            })
                            .unwrap();
                    } else {
                        service
                            .apply(
                                project.id,
                                &project.stamp(),
                                "advance-document",
                                &Change::RenameProject {
                                    title: "Edited during projection".into(),
                                },
                            )
                            .unwrap();
                    }
                    jobs::derive_production_jobs_all(receipts, generation, revision)
                },
            );
            assert!(matches!(result, Err(StorageError::ReceiptStreamChanged)));
        }
    }
}

#[cfg(test)]
mod native_linear_motion_service_tests {
    use super::*;
    use motionwright_domain::{
        BlendMode, CanvasNode, CoordinateSpace, MotionInterpolation, MotionProperty, NodeStyle,
    };
    use std::collections::BTreeSet;

    #[test]
    fn one_native_linear_motion_change_is_one_durable_cas_revision() {
        let folder = tempfile::tempdir().unwrap();
        let service = StudioService::open(folder.path().join("motionwright.sqlite3")).unwrap();
        let project = service.create_project("Durable native motion").unwrap();
        let project = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                "native-motion-create-scene",
                &Change::AddScene {
                    name: "Keyed native scene".into(),
                    objective: "real four-point Motion Canvas authoring".into(),
                    duration_seconds: 3,
                },
            )
            .unwrap()
            .project;
        let node = CanvasNode {
            id: Uuid::now_v7(),
            name: "Animated tile".into(),
            kind: "rectangle".into(),
            parent_id: None,
            x: 780.0,
            y: 320.0,
            width: 180.0,
            height: 100.0,
            rotation_deg: 0.0,
            opacity: 1.0,
            text: None,
            coordinate_space: CoordinateSpace::ProjectPixels,
            z_index: 1,
            style: NodeStyle {
                fill: Some("#F5F5F2".into()),
                stroke: None,
                stroke_width: 0.0,
                text_runs: Vec::new(),
                font_family: None,
                font_size: None,
                font_weight: None,
                line_height: None,
                blend_mode: BlendMode::Normal,
            },
            relations: Vec::new(),
            property_locks: BTreeSet::new(),
            keyframes: Vec::new(),
        };
        let node_id = node.id;
        let scene_id = project.scenes[0].id;
        let project = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                "native-motion-create-tile",
                &Change::AddCanvasNode { scene_id, node },
            )
            .unwrap()
            .project;
        let profile_id = project.deliverables[0].id;
        let base_revision = project.revision;
        let move_change = Change::SetCanvasLinearPositionMotion {
            scene_id,
            node_id,
            deliverable_id: profile_id,
            start_x: 600.0,
            start_y: 320.0,
            end_frame: 30,
        };
        let result = service
            .apply(
                project.id,
                &RevisionStamp::from(&project),
                "native-motion-one-transaction",
                &move_change,
            )
            .unwrap()
            .project;
        assert_eq!(result.revision, base_revision + 1);
        assert_eq!(result.scenes[0].nodes[0].keyframes.len(), 4);
        assert_eq!(result.scenes[0].nodes[0].x, 780.0);
        assert_eq!(result.scenes[0].nodes[0].keyframes[0].value, 600.0);
        assert_eq!(
            result.scenes[0].nodes[0].keyframes[3].property,
            MotionProperty::Y
        );
        assert_eq!(
            result.scenes[0].nodes[0].keyframes[3].interpolation,
            MotionInterpolation::Linear,
        );
        assert_eq!(
            service
                .history(project.id, base_revision, 10)
                .unwrap()
                .len(),
            1
        );
        assert!(
            service
                .apply(
                    project.id,
                    &RevisionStamp::from(&project),
                    "native-motion-stale-base",
                    &move_change
                )
                .is_err()
        );
        assert!(
            service
                .apply(
                    project.id,
                    &RevisionStamp::from(&result),
                    "native-motion-must-not-overwrite",
                    &move_change
                )
                .is_err()
        );
        let reopened = StudioService::open(folder.path().join("motionwright.sqlite3")).unwrap();
        let readback = reopened.project(project.id).unwrap();
        assert_eq!(readback.revision, result.revision);
        assert_eq!(
            readback.scenes[0].nodes[0].keyframes,
            result.scenes[0].nodes[0].keyframes
        );
    }
}

#[cfg(test)]
mod asset_import_security_tests {
    use super::*;

    #[test]
    fn static_svg_is_admitted_as_immutable_asset() {
        let temp = tempfile::tempdir().unwrap();
        let service = StudioService::open(temp.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("Static SVG").unwrap();
        let source = temp.path().join("mark.svg");
        fs::write(
            &source,
            br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M1 1h18v18H1z"/></svg>"#,
        )
        .unwrap();

        let outcome = service
            .import_asset_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "static-svg",
                &source,
                "mark.svg".into(),
                "image/svg+xml".into(),
            )
            .unwrap();

        assert_eq!(outcome.project.assets.len(), 1);
        let asset = &outcome.project.assets[0];
        assert_eq!(asset.media_type, "image/svg+xml");
        assert!(asset.content_sha256.is_some());
    }

    #[test]
    fn active_svg_is_rejected_even_when_mislabeled() {
        let temp = tempfile::tempdir().unwrap();
        let service = StudioService::open(temp.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("Active SVG").unwrap();
        let source = temp.path().join("poster.png");
        fs::write(
            &source,
            br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>"#,
        )
        .unwrap();

        let error = service
            .import_asset_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "active-svg",
                &source,
                "poster.png".into(),
                "image/png".into(),
            )
            .unwrap_err();

        assert!(matches!(
            error,
            StorageError::Domain(DomainError::Invalid(_))
        ));
        assert!(service.project(initial.id).unwrap().assets.is_empty());
    }

    #[test]
    fn svg_external_references_are_rejected() {
        let temp = tempfile::tempdir().unwrap();
        let service = StudioService::open(temp.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("External SVG").unwrap();
        let source = temp.path().join("external.svg");
        fs::write(
            &source,
            br#"<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.invalid/pixel.png"/></svg>"#,
        )
        .unwrap();

        let error = service
            .import_asset_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "external-svg",
                &source,
                "external.svg".into(),
                "image/svg+xml".into(),
            )
            .unwrap_err();

        assert!(matches!(
            error,
            StorageError::Domain(DomainError::Invalid(_))
        ));
        assert!(service.project(initial.id).unwrap().assets.is_empty());
    }
}

#[cfg(test)]
mod audio_import_tests {
    use super::*;
    use motionwright_domain::RationalTime;
    use std::{fs::File, io::Write};

    fn write_pcm16_wav(path: &Path, sample_rate: u32, channels: u16, frames: u32, sample: i16) {
        let data_bytes = frames * u32::from(channels) * 2;
        let mut file = File::create(path).unwrap();
        file.write_all(b"RIFF").unwrap();
        file.write_all(&(36 + data_bytes).to_le_bytes()).unwrap();
        file.write_all(b"WAVEfmt ").unwrap();
        file.write_all(&16_u32.to_le_bytes()).unwrap();
        file.write_all(&1_u16.to_le_bytes()).unwrap();
        file.write_all(&channels.to_le_bytes()).unwrap();
        file.write_all(&sample_rate.to_le_bytes()).unwrap();
        file.write_all(&(sample_rate * u32::from(channels) * 2).to_le_bytes())
            .unwrap();
        file.write_all(&(channels * 2).to_le_bytes()).unwrap();
        file.write_all(&16_u16.to_le_bytes()).unwrap();
        file.write_all(b"data").unwrap();
        file.write_all(&data_bytes.to_le_bytes()).unwrap();
        for _ in 0..frames * u32::from(channels) {
            file.write_all(&sample.to_le_bytes()).unwrap();
        }
        file.sync_all().unwrap();
    }

    #[test]
    fn invalid_waveform_pages_do_not_publish_a_proxy() {
        let temp = tempfile::tempdir().unwrap();
        let database = temp.path().join("studio.sqlite3");
        let service = StudioService::open(&database).unwrap();
        let initial = service.create_project("Paged waveform").unwrap();
        let wav = temp.path().join("voice.wav");
        write_pcm16_wav(&wav, 48_000, 2, 4_097, 17);
        let project = service
            .import_voice_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "voice-import",
                &wav,
                VoiceImportMetadata {
                    name: "voice.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Voice".into(),
                },
            )
            .unwrap()
            .project;
        let track = &project.audio.voice_tracks[0];
        let scope = format!(
            "project:{}:voice:{}:source:{}",
            project.id, track.id, track.source_sha256
        );
        let fingerprint =
            audio::waveform_fingerprint(&track.source_sha256, audio::WAVEFORM_FRAMES_PER_PEAK)
                .unwrap();

        for (index, error) in [
            (2, "waveform page is outside the available proxy"),
            (u64::MAX, "waveform page offset overflow"),
        ] {
            let result = service.waveform_page(project.id, track.id, index, 2);
            assert!(matches!(
                result,
                Err(StorageError::Domain(DomainError::Invalid(message))) if message == error
            ));
            assert!(
                service
                    .lookup_derived_cache(&scope, "waveform-proxy", &fingerprint)
                    .unwrap()
                    .is_none(),
                "a refused page published a proxy"
            );
        }

        let last = service.waveform_page(project.id, track.id, 1, 2).unwrap();
        assert_eq!(last.total_frames, 4_097);
        assert_eq!(last.start_peak, 2);
        assert_eq!(last.peaks.len(), 1);
        assert!(!last.has_next);
        drop(service);
        let reopened = StudioService::open(database).unwrap();
        assert_eq!(
            reopened.waveform_page(project.id, track.id, 1, 2).unwrap(),
            last
        );
        {
            let mut store = reopened.store.lock();
            assert!(
                store
                    .evict_derived_cache_exact(&scope, "waveform-proxy", &fingerprint)
                    .unwrap()
            );
            let report = store
                .recover_cas(motionwright_storage::CasRetentionPolicy {
                    retention: std::time::Duration::ZERO,
                    max_objects: 64,
                })
                .unwrap();
            assert!(report.root_managed && !report.truncated);
            assert_eq!(
                report.removed, 1,
                "a waveform read must allow reclamation after eviction"
            );
            assert_eq!(
                store.read_blob(&track.source_sha256, 1024 * 1024).unwrap(),
                fs::read(&wav).unwrap()
            );
        }
        assert_eq!(
            reopened.waveform_page(project.id, track.id, 1, 2).unwrap(),
            last
        );
    }

    #[test]
    fn native_master_voice_requires_exact_measured_stereo_wav_blob_and_revision() {
        let temp = tempfile::tempdir().unwrap();
        let service = StudioService::open(temp.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("Native AV voice").unwrap();

        let mono_path = temp.path().join("mono.wav");
        write_pcm16_wav(&mono_path, 48_000, 1, 1024, 0);
        let mono = service
            .import_voice_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "mono-measure",
                &mono_path,
                VoiceImportMetadata {
                    name: "mono.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Mono".into(),
                },
            )
            .unwrap()
            .project;
        let mono_track = mono.audio.voice_tracks[0].id;
        assert!(
            service
                .verified_master_voice(mono.id, &RevisionStamp::from(&mono), mono_track,)
                .is_err()
        );

        let stereo_path = temp.path().join("stereo.wav");
        write_pcm16_wav(&stereo_path, 48_000, 2, 1024, 19);
        let stereo = service
            .import_voice_file(
                mono.id,
                &RevisionStamp::from(&mono),
                "stereo-measure",
                &stereo_path,
                VoiceImportMetadata {
                    name: "stereo.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Stereo".into(),
                },
            )
            .unwrap()
            .project;
        let track = stereo.audio.voice_tracks.last().unwrap();
        let source = service
            .verified_master_voice(stereo.id, &RevisionStamp::from(&stereo), track.id)
            .unwrap();
        assert_eq!(source.sha256, track.source_sha256);
        assert_eq!(
            fs::read(&source.path).unwrap(),
            fs::read(&stereo_path).unwrap()
        );
        assert!(source.size_bytes > 44);
        assert!(
            service
                .verified_master_voice(stereo.id, &RevisionStamp::from(&mono), track.id,)
                .is_err()
        );
        assert!(
            service
                .verified_master_voice(stereo.id, &RevisionStamp::from(&stereo), Uuid::now_v7(),)
                .is_err()
        );

        fs::write(source.path, b"changed bytes").unwrap();
        assert!(
            service
                .verified_master_voice(stereo.id, &RevisionStamp::from(&stereo), track.id,)
                .is_err()
        );
    }

    #[test]
    fn measured_voice_import_preserves_prior_take_and_exact_blob_binding() {
        let temp = tempfile::tempdir().unwrap();
        let service = StudioService::open(temp.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("Audio evidence").unwrap();

        let first_path = temp.path().join("take-01.wav");
        write_pcm16_wav(&first_path, 48_000, 1, 48_000, 0);
        let first = service
            .import_voice_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "voice-take-1",
                &first_path,
                VoiceImportMetadata {
                    name: "take-01.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Narrator take 01".into(),
                },
            )
            .unwrap()
            .project;

        assert_eq!(first.audio.voice_tracks.len(), 1);
        assert_eq!(first.assets.len(), 1);
        let first_track = first.audio.voice_tracks[0].clone();
        assert_eq!(first.audio.active_voice_track_id, Some(first_track.id));
        assert_eq!(
            first_track.measured_duration,
            RationalTime::new(1, 1).unwrap()
        );
        assert_eq!(
            first.assets[0].content_sha256.as_deref(),
            Some(first_track.source_sha256.as_str())
        );
        assert!(first_track.loudness_lufs.is_none());
        assert!(first_track.true_peak_dbfs.is_none());

        let second_path = temp.path().join("take-02.wav");
        write_pcm16_wav(&second_path, 44_100, 2, 22_050, 7);
        let second = service
            .import_voice_file(
                first.id,
                &RevisionStamp::from(&first),
                "voice-take-2",
                &second_path,
                VoiceImportMetadata {
                    name: "take-02.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Narrator take 02".into(),
                },
            )
            .unwrap()
            .project;

        assert_eq!(second.audio.voice_tracks.len(), 2);
        assert_eq!(second.assets.len(), 2);
        assert!(
            second
                .audio
                .voice_tracks
                .iter()
                .any(|track| track.id == first_track.id)
        );
        let active = second
            .audio
            .voice_tracks
            .iter()
            .find(|track| Some(track.id) == second.audio.active_voice_track_id)
            .unwrap();
        assert_eq!(active.label, "Narrator take 02");
        assert_eq!(active.sample_rate_hz, 44_100);
        assert_eq!(active.channels, 2);
        assert_eq!(active.measured_duration, RationalTime::new(1, 2).unwrap());
        assert_ne!(active.source_sha256, first_track.source_sha256);
    }

    #[test]
    fn av_master_voice_source_requires_exact_measured_stereo_wav_and_revision() {
        let temp = tempfile::tempdir().unwrap();
        let service = StudioService::open(temp.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("Mastering voice").unwrap();
        let mono_path = temp.path().join("mono.wav");
        write_pcm16_wav(&mono_path, 48_000, 1, 48_000, 0);
        let mono = service
            .import_voice_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "mono-mastering-input",
                &mono_path,
                VoiceImportMetadata {
                    name: "mono.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Mono take".into(),
                },
            )
            .unwrap()
            .project;
        assert!(
            service
                .verified_master_voice(
                    mono.id,
                    &RevisionStamp::from(&mono),
                    mono.audio.voice_tracks[0].id,
                )
                .is_err()
        );

        let stereo_path = temp.path().join("stereo.wav");
        write_pcm16_wav(&stereo_path, 48_000, 2, 48_000, 1);
        let stereo = service
            .import_voice_file(
                mono.id,
                &RevisionStamp::from(&mono),
                "stereo-mastering-input",
                &stereo_path,
                VoiceImportMetadata {
                    name: "stereo.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Stereo take".into(),
                },
            )
            .unwrap()
            .project;
        let measured = stereo.audio.voice_tracks.last().unwrap();
        let source = service
            .verified_master_voice(stereo.id, &RevisionStamp::from(&stereo), measured.id)
            .unwrap();
        assert_eq!(source.sha256, measured.source_sha256);
        assert!(source.size_bytes > 44);
        assert_eq!(
            fs::read(&source.path).unwrap(),
            fs::read(&stereo_path).unwrap()
        );
        assert!(
            service
                .verified_master_voice(stereo.id, &RevisionStamp::from(&mono), measured.id)
                .is_err()
        );
        assert!(
            service
                .verified_master_voice(
                    stereo.id,
                    &RevisionStamp::from(&stereo),
                    uuid::Uuid::new_v4()
                )
                .is_err()
        );
    }

    #[test]
    fn waveform_pages_are_generated_from_the_immutable_import_and_then_reused() {
        use sha2::{Digest, Sha256};

        let temp = tempfile::tempdir().unwrap();
        let service = StudioService::open(temp.path().join("studio.sqlite3")).unwrap();
        let initial = service.create_project("Paged waveform").unwrap();
        let source = temp.path().join("long-enough.wav");
        write_pcm16_wav(&source, 8_000, 1, 6_000, i16::MAX / 2);

        let imported = service
            .import_voice_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "waveform-import",
                &source,
                VoiceImportMetadata {
                    name: "long-enough.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Measured take".into(),
                },
            )
            .unwrap()
            .project;
        let track = imported.audio.voice_tracks.first().unwrap();

        // Preserve the earlier key as a fixture even though its PCM is not trustworthy.
        let legacy = temp.path().join("legacy.mwpeak");
        let capture = service
            .store
            .lock()
            .prepare_verified_blob_file(&track.source_sha256, 1024 * 1024);
        let summary = audio::generate_waveform_proxy(
            capture().unwrap(),
            &track.source_sha256,
            &legacy,
            audio::WAVEFORM_FRAMES_PER_PEAK,
        )
        .unwrap();
        let mut bytes = fs::read(&legacy).unwrap();
        let peaks_bytes = summary.peak_count as usize * 2;
        let peaks_start = bytes.len() - peaks_bytes;
        bytes[peaks_start..].fill(0);
        fs::write(&legacy, bytes).unwrap();
        let scope = format!(
            "project:{}:voice:{}:source:{}",
            imported.id, track.id, track.source_sha256
        );
        let mut legacy_key = Sha256::new();
        legacy_key.update(b"motionwright.waveform.sample-peak-max-abs");
        legacy_key.update(1_u32.to_le_bytes());
        legacy_key.update(2_048_u32.to_le_bytes());
        legacy_key.update(hex::decode(&track.source_sha256).unwrap());
        let legacy_key = hex::encode(legacy_key.finalize());
        service
            .put_derived_cache_file(&scope, "waveform-proxy", &legacy_key, &legacy, 3)
            .unwrap();

        let first = service.waveform_page(imported.id, track.id, 0, 2).unwrap();
        assert_eq!(first.algorithm, "sample-peak-max-abs-v1");
        assert_eq!(first.peaks.len(), 2);
        assert_eq!(first.peak_count, 3);
        assert!(first.has_next);
        assert!(first.peaks.iter().all(|peak| (0.49..0.51).contains(peak)));

        let blob = service
            .store
            .lock()
            .verified_blob_path(&track.source_sha256)
            .unwrap();
        let original = fs::read(&blob).unwrap();
        let mut changed = original.clone();
        changed[44] ^= 1;
        fs::write(&blob, changed).unwrap();
        assert!(matches!(
            service.waveform_page(imported.id, track.id, 1, 2),
            Err(StorageError::InvalidBackup(message)) if message.contains("failed digest verification")
        ));
        fs::write(&blob, original).unwrap();
        let second = service.waveform_page(imported.id, track.id, 1, 2).unwrap();
        assert_eq!(second.peaks.len(), 1);
        assert!(second.has_previous);
        assert!(!second.has_next);
        assert_eq!(second.source_sha256, track.source_sha256);

        // The same source digest and number of peaks cannot prove cached duration.
        let fingerprint =
            audio::waveform_fingerprint(&track.source_sha256, audio::WAVEFORM_FRAMES_PER_PEAK)
                .unwrap();
        let hit = service
            .lookup_derived_cache(&scope, "waveform-proxy", &fingerprint)
            .unwrap()
            .unwrap();
        let cache = temp.path().join("mismatched-duration.mwpeak");
        let mut cached = fs::read(hit.blob_path).unwrap();
        assert_eq!(&cached[24..32], &6000_u64.to_le_bytes());
        cached[24..32].copy_from_slice(&5999_u64.to_le_bytes());
        fs::write(&cache, cached).unwrap();
        let structurally_valid = audio::read_waveform_page(
            File::open(&cache).unwrap(),
            &track.source_sha256,
            track.sample_rate_hz,
            track.channels,
            1,
            2,
        )
        .unwrap();
        assert_eq!(structurally_valid.total_frames, 5999);
        let reimported = service
            .import_voice_file(
                imported.id,
                &imported.stamp(),
                "second-waveform-import",
                &source,
                VoiceImportMetadata {
                    name: "same-original.wav".into(),
                    media_type: "audio/wav".into(),
                    label: "Second reference to the same original".into(),
                },
            )
            .unwrap()
            .project;
        let alternate = reimported.audio.voice_tracks.last().unwrap();
        assert_ne!(track.id, alternate.id);
        assert_eq!(track.source_sha256, alternate.source_sha256);
        let alternate_scope = format!(
            "project:{}:voice:{}:source:{}",
            reimported.id, alternate.id, alternate.source_sha256
        );
        service
            .put_derived_cache_file(&alternate_scope, "waveform-proxy", &fingerprint, &cache, 3)
            .unwrap();
        assert!(matches!(
            service.waveform_page(reimported.id, alternate.id, 1, 2),
            Err(StorageError::InvalidDerivedCache(message)) if message.contains("voice-track duration")
        ));
    }
    #[test]
    fn original_mix_decodes_captured_cas_bytes_despite_a_b_a_replacement() {
        use sha2::{Digest, Sha256};
        use std::{cell::Cell, rc::Rc};

        struct ClearOriginalMixHooks;
        impl Drop for ClearOriginalMixHooks {
            fn drop(&mut self) {
                audio::BEFORE_ORIGINAL_MIX_DECODE.with(|slot| {
                    let _ = slot.borrow_mut().take();
                });
                audio::BEFORE_ORIGINAL_MIX_RECHECK.with(|slot| {
                    let _ = slot.borrow_mut().take();
                });
            }
        }

        const SOURCE_LIMIT: u64 = 8 * 1024 * 1024;
        const FRAMES: u32 = 48_000;
        let temp = tempfile::tempdir().unwrap();
        let database = temp.path().join("studio.sqlite3");
        let service = StudioService::open(&database).unwrap();
        let initial = service.create_project("Original mix CAS ABA").unwrap();
        let a_path = temp.path().join("original-a.wav");
        let b_path = temp.path().join("replacement-b.wav");
        write_pcm16_wav(&a_path, 48_000, 2, FRAMES, 8192);
        write_pcm16_wav(&b_path, 48_000, 2, FRAMES, -8192);
        let a_bytes = fs::read(&a_path).unwrap();
        let b_bytes = fs::read(&b_path).unwrap();
        assert_eq!(a_bytes.len(), b_bytes.len());
        assert_ne!(a_bytes, b_bytes);

        let imported = service
            .import_asset_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "original-mix-cas-aba",
                &a_path,
                "original-a.wav".into(),
                "audio/wav".into(),
            )
            .unwrap()
            .project;
        let project = service.project(imported.id).unwrap();
        assert_eq!(project.assets.len(), 1);
        let asset_id = project.assets[0].id;
        let digest = project.assets[0].content_sha256.as_ref().unwrap().clone();
        let initial_stamp = RevisionStamp::from(&project);
        let project_snapshot = serde_json::to_value(&project).unwrap();
        assert_eq!(digest, hex::encode(Sha256::digest(&a_bytes)));

        let literal_a = [0x00_u8, 0x20_u8];
        let literal_b = [0x00_u8, 0xe0_u8];
        let expected_pcm = literal_a.repeat(FRAMES as usize * 2);
        let normal = service
            .decoded_stem_for_original_mix(project.id, project.revision, asset_id)
            .unwrap();
        assert_eq!(normal.sample_frames, u64::from(FRAMES));
        assert_eq!(normal.interleaved_s16le, expected_pcm);
        let cas_path = {
            let shared = service.store();
            let store = shared.lock();
            assert_eq!(store.read_blob(&digest, SOURCE_LIMIT).unwrap(), a_bytes);
            store.verified_blob_path(&digest).unwrap()
        };

        let before_decode_calls = Rc::new(Cell::new(0_usize));
        let before_recheck_calls = Rc::new(Cell::new(0_usize));
        let _clear_hooks = ClearOriginalMixHooks;
        {
            let path = cas_path.clone();
            let expected_a = a_bytes.clone();
            let replacement_b = b_bytes.clone();
            let calls = Rc::clone(&before_decode_calls);
            let shared = service.store();
            audio::BEFORE_ORIGINAL_MIX_DECODE.with(|slot| {
                assert!(slot.borrow().is_none());
                *slot.borrow_mut() = Some(Box::new(move || {
                    assert!(
                        shared.try_lock().is_some(),
                        "decode must release the Store mutex"
                    );
                    assert_eq!(fs::read(&path).unwrap(), expected_a);
                    fs::write(&path, &replacement_b).unwrap();
                    assert_eq!(fs::read(&path).unwrap(), replacement_b);
                    calls.set(calls.get() + 1);
                }));
            });
        }
        {
            let path = cas_path.clone();
            let expected_b = b_bytes.clone();
            let restored_a = a_bytes.clone();
            let calls = Rc::clone(&before_recheck_calls);
            let shared = service.store();
            audio::BEFORE_ORIGINAL_MIX_RECHECK.with(|slot| {
                assert!(slot.borrow().is_none());
                *slot.borrow_mut() = Some(Box::new(move || {
                    assert!(
                        shared.try_lock().is_some(),
                        "decode must release the Store mutex"
                    );
                    assert_eq!(fs::read(&path).unwrap(), expected_b);
                    fs::write(&path, &restored_a).unwrap();
                    assert_eq!(fs::read(&path).unwrap(), restored_a);
                    calls.set(calls.get() + 1);
                }));
            });
        }

        let result =
            service.decoded_stem_for_original_mix(project.id, initial_stamp.revision, asset_id);
        assert_eq!(before_decode_calls.get(), 1);
        assert_eq!(before_recheck_calls.get(), 1);
        drop(service);
        let reopened = StudioService::open(&database).unwrap();
        let after = reopened.project(project.id).unwrap();
        assert_eq!(RevisionStamp::from(&after), initial_stamp);
        assert_eq!(serde_json::to_value(&after).unwrap(), project_snapshot);
        {
            let shared = reopened.store();
            let store = shared.lock();
            assert_eq!(store.read_blob(&digest, SOURCE_LIMIT).unwrap(), a_bytes);
        }
        assert_eq!(fs::read(&a_path).unwrap(), a_bytes);
        assert_eq!(fs::read(&b_path).unwrap(), b_bytes);

        let decoded = result.expect("the restored, unchanged original remains valid");
        assert_eq!(decoded.original_asset_sha256, digest);
        assert_eq!(decoded.sample_frames, u64::from(FRAMES));
        assert_eq!(decoded.interleaved_s16le.len(), FRAMES as usize * 4);
        if decoded.interleaved_s16le != expected_pcm {
            assert!(
                decoded
                    .interleaved_s16le
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .all(|sample| *sample == literal_b),
                "unexpected PCM must be distinguished from the intended B witness",
            );
            panic!(
                "captured source binding mismatch: original=A(+8192), decoded=B(-8192), final CAS=A"
            );
        }
        assert_eq!(
            decoded.decoded_pcm_sha256,
            hex::encode(Sha256::digest(&expected_pcm)),
        );
    }
    #[test]
    fn original_mix_rejects_store_generation_replacement_at_the_same_revision() {
        use std::{cell::Cell, rc::Rc};

        struct ClearRecheckHook;
        impl Drop for ClearRecheckHook {
            fn drop(&mut self) {
                audio::BEFORE_ORIGINAL_MIX_RECHECK.with(|slot| {
                    let _ = slot.borrow_mut().take();
                });
            }
        }

        let temp = tempfile::tempdir().unwrap();
        let database = temp.path().join("original.sqlite3");
        let service = StudioService::open(&database).unwrap();
        let initial = service
            .create_project("Original mix generation boundary")
            .unwrap();
        let source = temp.path().join("original.wav");
        write_pcm16_wav(&source, 48_000, 2, 48_000, 8192);
        let original_bytes = fs::read(&source).unwrap();
        let project = service
            .import_asset_file(
                initial.id,
                &RevisionStamp::from(&initial),
                "generation-source",
                &source,
                "original.wav".into(),
                "audio/wav".into(),
            )
            .unwrap()
            .project;
        let asset_id = project.assets[0].id;
        let digest = project.assets[0].content_sha256.as_ref().unwrap().clone();
        let normal = service
            .decoded_stem_for_original_mix(project.id, project.revision, asset_id)
            .unwrap();
        let original_snapshot = serde_json::to_value(&project).unwrap();
        let backup = service.export_project(project.id).unwrap();

        // This is a real replacement Store, not an in-place application restore.
        // Public import keeps the ID/revision and assigns a fresh generation.
        let replacement_database = temp.path().join("replacement.sqlite3");
        let mut replacement = Store::open(&replacement_database).unwrap();
        assert_eq!(
            replacement.ingest_blob_file(&source).unwrap().sha256,
            digest
        );
        let restored = replacement.import_project(&backup).unwrap();
        assert_eq!(restored.id, project.id);
        assert_eq!(restored.revision, project.revision);
        assert_ne!(restored.generation, project.generation);
        assert_eq!(
            restored.assets[0].content_sha256.as_deref(),
            Some(digest.as_str())
        );
        let restored_snapshot = serde_json::to_value(&restored).unwrap();

        let calls = Rc::new(Cell::new(0_usize));
        let hook_calls = Rc::clone(&calls);
        let shared = service.store();
        let _clear = ClearRecheckHook;
        audio::BEFORE_ORIGINAL_MIX_RECHECK.with(|slot| {
            assert!(slot.borrow().is_none());
            *slot.borrow_mut() = Some(Box::new(move || {
                let mut current = shared
                    .try_lock()
                    .expect("decoder must release the Store mutex");
                *current = replacement;
                hook_calls.set(hook_calls.get() + 1);
            }));
        });
        let result = service.decoded_stem_for_original_mix(project.id, project.revision, asset_id);
        assert_eq!(calls.get(), 1, "replacement must occur after decoding");
        assert_eq!(
            serde_json::to_value(service.project(project.id).unwrap()).unwrap(),
            restored_snapshot,
        );
        assert_eq!(
            service
                .store()
                .lock()
                .read_blob(&digest, 8 * 1024 * 1024)
                .unwrap(),
            original_bytes,
        );
        let original_reopened = StudioService::open(&database).unwrap();
        assert_eq!(
            serde_json::to_value(original_reopened.project(project.id).unwrap()).unwrap(),
            original_snapshot,
        );
        assert_eq!(
            original_reopened
                .store()
                .lock()
                .read_blob(&digest, 8 * 1024 * 1024)
                .unwrap(),
            original_bytes,
        );
        assert_eq!(fs::read(&source).unwrap(), original_bytes);
        match result {
            Err(StorageError::Domain(DomainError::Invalid(message))) => {
                assert_eq!(
                    message,
                    "Original audio was changed or removed during source decode"
                );
            }
            Ok(decoded) => {
                assert_eq!(
                    decoded, normal,
                    "baseline witness must contain the valid original PCM"
                );
                panic!(
                    "original mix accepted a replacement project generation at the same revision and digest"
                );
            }
            Err(error) => panic!("unexpected generation-boundary failure: {error:?}"),
        }
    }
}

#[cfg(test)]
mod encoded_source_prefix_tests {
    use super::*;
    use std::io::{Cursor, Read, Seek, SeekFrom};

    // These are the first 64 authenticated bytes of the original MP4 rejected
    // by source-bundle. This fixture tests admission, not video decoding.
    const ORIGINAL_MP4_PREFIX: &[u8] = &[
        0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02,
        0x00, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x61, 0x76, 0x63, 0x31, 0x6d, 0x70,
        0x34, 0x31, 0x00, 0x00, 0x04, 0x8b, 0x6d, 0x6f, 0x6f, 0x76, 0x00, 0x00, 0x00, 0x6c, 0x6d,
        0x76, 0x68, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x03, 0xe8,
    ];

    struct ShortReads<'a> {
        input: Cursor<&'a [u8]>,
        maximum: usize,
    }

    impl Read for ShortReads<'_> {
        fn read(&mut self, output: &mut [u8]) -> std::io::Result<usize> {
            let maximum = self.maximum.min(output.len());
            self.input.read(&mut output[..maximum])
        }
    }

    impl Seek for ShortReads<'_> {
        fn seek(&mut self, position: SeekFrom) -> std::io::Result<u64> {
            self.input.seek(position)
        }
    }

    fn admit(bytes: &[u8], media_type: &str, maximum: usize) -> StorageResult<()> {
        validate_importable_asset_reader(
            ShortReads {
                input: Cursor::new(bytes),
                maximum,
            },
            bytes.len() as u64,
            media_type,
            false,
        )
    }

    fn utf32(text: &str, little_endian: bool, bom: bool) -> Vec<u8> {
        let mut bytes = Vec::new();
        if bom {
            bytes.extend_from_slice(if little_endian {
                &[0xff, 0xfe, 0, 0]
            } else {
                &[0, 0, 0xfe, 0xff]
            });
        }
        for scalar in text.chars() {
            let scalar = scalar as u32;
            bytes.extend_from_slice(&if little_endian {
                scalar.to_le_bytes()
            } else {
                scalar.to_be_bytes()
            });
        }
        bytes
    }

    #[test]
    fn binary_box_size_is_not_a_bomless_utf32_encoding() {
        for maximum in [1, 3, 8] {
            for media_type in ["video/mp4", "application/octet-stream", "image/png"] {
                admit(ORIGINAL_MP4_PREFIX, media_type, maximum).unwrap();
            }
            assert!(admit(ORIGINAL_MP4_PREFIX, "image/svg+xml", maximum).is_err());

            // The same ambiguity can occur in either byte order. Removing the
            // UTF-32 inference must not reinterpret its LE header as UTF-16.
            let mut little_endian = ORIGINAL_MP4_PREFIX.to_vec();
            little_endian[..4].copy_from_slice(&[0x20, 0, 0, 0]);
            admit(&little_endian, "application/octet-stream", maximum).unwrap();
        }
    }

    #[test]
    fn encoded_svg_remains_rejected_after_long_bomless_whitespace() {
        let active = r#"<svg xmlns="http://www.w3.org/2000/svg"><script>void 0</script></svg>"#;
        for little_endian in [false, true] {
            for padding in [0, 1, 17_031] {
                let text = format!("{}{active}", " ".repeat(padding));
                for bom in [false, true] {
                    let bytes = utf32(&text, little_endian, bom);
                    for media_type in ["image/png", "application/octet-stream", "text/plain"] {
                        assert!(admit(&bytes, media_type, 3).is_err());
                    }
                }
            }
        }
    }

    #[test]
    fn malformed_or_ambiguous_encoded_prefixes_remain_closed() {
        for little_endian in [false, true] {
            // A BOM or literal XML opener is decisive even when a later unit
            // is invalid; it must never fall back to opaque-media admission.
            for bom in [false, true] {
                let mut bytes = utf32("<", little_endian, bom);
                bytes.extend_from_slice(&[0xff; 4]);
                assert!(admit(&bytes, "application/octet-stream", 1).is_err());
                assert!(admit(&bytes, "text/plain", 1).is_err());
            }
            let whitespace = utf32("  ", little_endian, false);
            // No complete second unit proves a binary prefix. Keep rejection
            // when the initial whitespace unit ends at EOF or is followed by
            // an incomplete unit.
            for length in 4..8 {
                assert!(admit(&whitespace[..length], "image/png", 1).is_err());
            }
            let ordinary = utf32(" ordinary text", little_endian, false);
            assert!(admit(&ordinary, "application/octet-stream", 1).is_err());
            admit(&ordinary, "text/plain", 1).unwrap();
        }
        for bytes in [vec![0xff, 0xfe, 0x00, 0xd8], vec![0xfe, 0xff, 0xd8, 0x00]] {
            assert!(admit(&bytes, "application/octet-stream", 1).is_err());
            assert!(admit(&bytes, "text/plain", 1).is_err());
        }
    }
}
