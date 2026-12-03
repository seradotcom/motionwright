//! Stable local-import identity and explicit read-only receipt recovery.
use super::{
    MAX_SVG_IMPORT_BYTES, StudioService, audio, invalid_import, validate_importable_asset,
};
use motionwright_domain::{Asset, Change, NativeCapsuleSourceSpec, RevisionStamp, VoiceTrack};
use motionwright_storage::{
    ApplyOutcome, BlobDescriptor, FileImportCaptureTarget, FileImportIntent, Result, StorageError,
};
use sha2::{Digest, Sha256};
use std::path::Path;
use uuid::Uuid;

fn stable_import_id(
    project: Uuid,
    generation: Uuid,
    request_id: &str,
    kind: &str,
    role: &str,
) -> Result<Uuid> {
    let input = serde_json::to_vec(&(
        "motionwright.file-import-id/1",
        project,
        generation,
        request_id,
        kind,
        role,
    ))?;
    let digest = Sha256::digest(input);
    let mut bytes = [0_u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    // RFC variant and UUID version 8: an application-defined SHA-256 identity.
    // This is deliberately not represented as UUIDv5 or a time-based UUID.
    bytes[6] = (bytes[6] & 0x0f) | 0x80;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(Uuid::from_bytes(bytes))
}

fn verify_expected_source(
    actual: &BlobDescriptor,
    expected: Option<&BlobDescriptor>,
) -> Result<()> {
    if expected.is_some_and(|expected| expected != actual) {
        return Err(invalid_import(
            "captured import source differs from its expected SHA-256 or byte count",
        ));
    }
    Ok(())
}

/// Both inputs converge before interpretation, immutable publication and apply.
/// Captured bytes are data; this enum is not an authorization capability.
#[derive(Clone, Copy)]
enum ImportSource<'a> {
    File(&'a Path),
    Captured(&'a [u8]),
}

impl ImportSource<'_> {
    fn descriptor(self, maximum: u64) -> Result<BlobDescriptor> {
        match self {
            Self::File(path) => {
                motionwright_storage::Store::file_import_source_descriptor_with_limit(path, maximum)
            }
            Self::Captured(bytes) => {
                let size_bytes = bytes.len() as u64;
                if size_bytes > maximum {
                    return Err(StorageError::BlobTooLarge {
                        size: size_bytes,
                        limit: maximum,
                    });
                }
                Ok(BlobDescriptor {
                    sha256: hex::encode(Sha256::digest(bytes)),
                    size_bytes,
                })
            }
        }
    }

    fn svg_extension(self) -> bool {
        match self {
            Self::File(path) => path
                .extension()
                .and_then(|value| value.to_str())
                .is_some_and(|value| value.eq_ignore_ascii_case("svg")),
            // Shared validation still checks the declared type and sniffs the
            // immutable capture; no caller pathname is consulted.
            Self::Captured(_) => false,
        }
    }

    fn stage(
        self,
        target: &FileImportCaptureTarget,
        maximum: u64,
    ) -> Result<motionwright_storage::StagedFileImport> {
        let captured = match self {
            Self::File(path) => target.capture_file(path, maximum)?,
            Self::Captured(bytes) => target.capture_bytes(bytes, maximum)?,
        };
        #[cfg(test)]
        verified_source_tests::observe_capture();
        Ok(captured)
    }
}

impl StudioService {
    /// Import immutable source and bind its capsule in one canonical revision.
    ///
    /// This imports authored data only. It does not execute a renderer, carry
    /// source fidelity evidence forward, or grant a provider operation.
    pub fn import_native_capsule_source_file(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        source: impl AsRef<Path>,
        spec: NativeCapsuleSourceSpec,
    ) -> Result<ApplyOutcome> {
        self.import_file_with_identity(
            project_id,
            expected,
            request_id,
            source.as_ref(),
            FileImportIntent::NativeCapsuleSource {
                spec,
                expected_sha256: None,
            },
            None,
        )
    }

    /// Bind an authored digest to the same immutable capture used for publication.
    pub fn import_native_capsule_source_file_bound(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        source: impl AsRef<Path>,
        spec: NativeCapsuleSourceSpec,
        expected_sha256: Option<String>,
    ) -> Result<ApplyOutcome> {
        self.import_file_with_identity(
            project_id,
            expected,
            request_id,
            source.as_ref(),
            FileImportIntent::NativeCapsuleSource {
                spec,
                expected_sha256,
            },
            None,
        )
    }

    /// Read the original committed result; no original source, CAS or native IO.
    ///
    /// A missing result is an observation, not permission to repeat an UNKNOWN
    /// mutation. Callers must refresh the canonical Project separately because
    /// an existing receipt contains its historical result revision.
    pub fn recover_file_import(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        intent: &FileImportIntent,
    ) -> Result<Option<ApplyOutcome>> {
        Ok(self
            .store
            .lock()
            .inspect_file_import(project_id, expected, request_id, intent, false)?
            .map(|record| record.outcome))
    }

    /// Re-admit publication after capture, validation and the final revision check.
    /// A previously committed receipt remains a read-only observation.
    pub fn import_local_file_checked<P>(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        source: &Path,
        intent: FileImportIntent,
        admit_publication: impl FnOnce() -> std::io::Result<P>,
    ) -> Result<ApplyOutcome> {
        self.import_source_with_identity(
            project_id,
            expected,
            request_id,
            (ImportSource::File(source), None),
            intent,
            admit_publication,
        )
    }

    /// Adopt an independently verified file with fresh authority for publication.
    /// The exact descriptor and revision are checked before acquiring the permit.
    /// A known replay only reads the original receipt and matching source.
    pub fn import_file_verified_checked<P>(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        (source, descriptor): (&Path, &BlobDescriptor),
        intent: FileImportIntent,
        admit_publication: impl FnOnce() -> std::io::Result<P>,
    ) -> Result<ApplyOutcome> {
        self.import_source_with_identity(
            project_id,
            expected,
            request_id,
            (ImportSource::File(source), Some(descriptor)),
            intent,
            admit_publication,
        )
    }

    pub(crate) fn import_file_with_identity(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        source: &Path,
        intent: FileImportIntent,
        expected_source: Option<&BlobDescriptor>,
    ) -> Result<ApplyOutcome> {
        self.import_source_with_identity(
            project_id,
            expected,
            request_id,
            (ImportSource::File(source), expected_source),
            intent,
            || Ok(()),
        )
    }

    pub(crate) fn import_bytes_with_identity(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        bytes: &[u8],
        intent: FileImportIntent,
        expected_source: &BlobDescriptor,
    ) -> Result<ApplyOutcome> {
        self.import_source_with_identity(
            project_id,
            expected,
            request_id,
            (ImportSource::Captured(bytes), Some(expected_source)),
            intent,
            || Ok(()),
        )
    }

    fn import_source_with_identity<P>(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        request_id: &str,
        (source, expected_source): (ImportSource<'_>, Option<&BlobDescriptor>),
        intent: FileImportIntent,
        admit_publication: impl FnOnce() -> std::io::Result<P>,
    ) -> Result<ApplyOutcome> {
        // An authored digest narrows the import; it never grants source IO.
        let expected_native_digest = match &intent {
            FileImportIntent::NativeCapsuleSource {
                expected_sha256, ..
            } => expected_sha256.as_deref(),
            _ => None,
        };
        if expected_native_digest.is_some_and(|d| {
            d.len() != 64
                || !d
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        }) {
            return Err(invalid_import("invalid expected native source SHA-256"));
        }
        let verify_native_digest = |actual: &str| -> Result<()> {
            if expected_native_digest.is_some_and(|d| d != actual) {
                return Err(invalid_import(
                    "captured native source differs from its authored SHA-256",
                ));
            }
            Ok(())
        };
        // Current scope and new-request revision are checked before source IO.
        let (recorded, capture_target) = {
            let mut store = self.store.lock();
            let recorded =
                store.inspect_file_import(project_id, expected, request_id, &intent, true)?;
            (recorded, store.file_import_capture_target())
        };
        if let Some(recorded) = recorded {
            // Known replay does not ingest or repair CAS, and never remeasures
            // a voice take. A normal file import still binds the supplied bytes.
            let source_descriptor = source.descriptor(self.import_limits.source_bytes())?;
            if source_descriptor.sha256 != recorded.source_sha256 {
                return Err(StorageError::RequestReuse);
            }
            verify_expected_source(&source_descriptor, expected_source)?;
            verify_native_digest(&source_descriptor.sha256)?;
            let source_sha256 = source_descriptor.sha256;
            let mut store = self.store.lock();
            capture_target.check_store(&store)?;
            let confirmed = store
                .inspect_file_import(project_id, expected, request_id, &intent, false)?
                .ok_or_else(|| {
                    StorageError::InvalidFileImportReceipt(
                        "previously observed import receipt disappeared".into(),
                    )
                })?;
            if confirmed.source_sha256 != source_sha256 || confirmed.outcome != recorded.outcome {
                return Err(StorageError::InvalidFileImportReceipt(
                    "observed import receipt changed during source verification".into(),
                ));
            }
            return Ok(confirmed.outcome);
        }

        if let FileImportIntent::Voice { media_type, .. } = &intent
            && !media_type.starts_with("audio/")
        {
            return Err(invalid_import("voice import requires an audio media type"));
        }
        let svg_extension = source.svg_extension();
        let max_bytes = match &intent {
            FileImportIntent::Asset { media_type, .. }
            | FileImportIntent::NativeCapsuleSource {
                spec: NativeCapsuleSourceSpec { media_type, .. },
                ..
            } if media_type.eq_ignore_ascii_case("image/svg+xml") || svg_extension => {
                MAX_SVG_IMPORT_BYTES.min(self.import_limits.source_bytes())
            }
            _ => self.import_limits.source_bytes(),
        };
        let staged = {
            // Keep one source capture at a time without blocking editorial work.
            let _capture = self.file_import_capture.lock();
            source.stage(&capture_target, max_bytes)?
        };
        // The descriptor is measured by this same retained capture. A mismatch
        // drops only its private stage before publication, decoding or apply.
        verify_expected_source(staged.descriptor(), expected_source)?;
        verify_native_digest(&staged.descriptor().sha256)?;
        let source_sha256 = staged.descriptor().sha256.clone();
        let immutable_path = staged.path();
        let change = match &intent {
            FileImportIntent::NativeCapsuleSource { spec, .. } => {
                validate_importable_asset(immutable_path, &spec.media_type, svg_extension)?;
                let asset = Asset {
                    id: stable_import_id(
                        project_id,
                        expected.generation,
                        request_id,
                        "native-capsule-source",
                        "asset",
                    )?,
                    name: spec.name.clone(),
                    media_type: spec.media_type.clone(),
                    content_sha256: Some(source_sha256.clone()),
                    source_revision: Some("native-capsule-source-import".into()),
                };
                let capsule = spec.bind_asset(&asset)?;
                Change::ImportNativeCapsuleSource { asset, capsule }
            }
            FileImportIntent::Asset { name, media_type } => {
                validate_importable_asset(immutable_path, media_type, svg_extension)?;
                Change::AddAsset {
                    asset: Asset {
                        id: stable_import_id(
                            project_id,
                            expected.generation,
                            request_id,
                            "asset",
                            "asset",
                        )?,
                        name: name.clone(),
                        media_type: media_type.clone(),
                        content_sha256: Some(source_sha256.clone()),
                        source_revision: Some("local-import".into()),
                    },
                }
            }
            FileImportIntent::Voice {
                name,
                media_type,
                label,
            } => {
                let measured = audio::measure_audio_file(immutable_path, &self.import_limits)?;
                let asset_id = stable_import_id(
                    project_id,
                    expected.generation,
                    request_id,
                    "voice",
                    "asset",
                )?;
                let asset = Asset {
                    id: asset_id,
                    name: name.clone(),
                    media_type: media_type.clone(),
                    content_sha256: Some(source_sha256.clone()),
                    source_revision: Some("measured-audio-import".into()),
                };
                let track = VoiceTrack {
                    id: stable_import_id(
                        project_id,
                        expected.generation,
                        request_id,
                        "voice",
                        "track",
                    )?,
                    asset_id,
                    label: label.clone(),
                    sample_rate_hz: measured.sample_rate_hz,
                    channels: measured.channels,
                    measured_duration: measured.duration,
                    source_sha256: source_sha256.clone(),
                    loudness_lufs: None,
                    true_peak_dbfs: None,
                };
                Change::ImportMeasuredVoice { asset, track }
            }
        };

        // Release the mutex before inspecting a known request-reuse rejection.
        // No writer transaction is held during file copying or audio decoding.
        let result = {
            let mut store = self.store.lock();
            capture_target.check_store(&store)?;
            if let Some(recorded) =
                store.inspect_file_import(project_id, expected, request_id, &intent, true)?
            {
                if recorded.source_sha256 != source_sha256 {
                    return Err(StorageError::RequestReuse);
                }
                return Ok(recorded.outcome);
            }
            store.apply_captured_file_import(
                project_id,
                expected,
                request_id,
                &change,
                &staged,
                admit_publication,
            )
        };
        match result {
            Err(StorageError::RequestReuse) => {
                // An older process can have committed its legacy random IDs
                // after preflight. Observe that receipt; never retry a mutation.
                let recorded = self
                    .store
                    .lock()
                    .inspect_file_import(project_id, expected, request_id, &intent, false)?;
                match recorded {
                    Some(recorded) if recorded.source_sha256 == source_sha256 => {
                        Ok(recorded.outcome)
                    }
                    _ => Err(StorageError::RequestReuse),
                }
            }
            result => result,
        }
    }
}

#[cfg(test)]
mod verified_source_tests {
    use super::*;
    use motionwright_domain::{DomainError, Fidelity, Project, RationalTime};
    use motionwright_storage::ProjectEvent;
    use std::{cell::RefCell, fs, path::PathBuf};

    type CaptureObserver = Option<Box<dyn FnOnce()>>;

    thread_local! {
        static CAPTURE_OBSERVER: RefCell<CaptureObserver> = const { RefCell::new(None) };
    }

    pub(super) fn observe_capture() {
        if let Some(observe) = CAPTURE_OBSERVER.take() {
            observe();
        }
    }

    fn fixture() -> (tempfile::TempDir, StudioService, Project) {
        let root = tempfile::tempdir().unwrap();
        let service = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        let project = service.create_project("Verified source import").unwrap();
        (root, service, project)
    }

    fn descriptor(bytes: &[u8]) -> BlobDescriptor {
        BlobDescriptor {
            sha256: hex::encode(Sha256::digest(bytes)),
            size_bytes: bytes.len() as u64,
        }
    }

    fn asset_intent() -> FileImportIntent {
        FileImportIntent::Asset {
            name: "original-source.bin".into(),
            media_type: "application/octet-stream".into(),
        }
    }

    fn state(service: &StudioService, project_id: Uuid) -> (Project, Vec<ProjectEvent>) {
        (
            service.project(project_id).unwrap(),
            service.history(project_id, 0, 256).unwrap(),
        )
    }

    fn no_published_blob(service: &StudioService, source: &BlobDescriptor) {
        assert!(matches!(
            service.store().lock().read_blob(&source.sha256, source.size_bytes),
            Err(StorageError::BlobMissing { digest }) if digest == source.sha256
        ));
        let staging = service.store().lock().blob_root().join(".staging");
        match fs::read_dir(staging) {
            Ok(mut files) => assert!(files.next().is_none(), "rejected private capture leaked"),
            Err(error) => assert_eq!(error.kind(), std::io::ErrorKind::NotFound),
        }
    }

    fn source(root: &Path, bytes: &[u8]) -> PathBuf {
        let path = root.join("source.bin");
        fs::write(&path, bytes).unwrap();
        path
    }

    #[test]
    fn original_capture_allows_a_concurrent_edit_and_rechecks_revision_before_publication() {
        let (root, service, project) = fixture();
        let bytes = b"original media captured while an editor changes the project";
        let path = source(root.path(), bytes);
        let expected = descriptor(bytes);
        let editor = service.clone();
        let project_id = project.id;
        let stamp = project.stamp();
        CAPTURE_OBSERVER.set(Some(Box::new(move || {
            assert!(
                editor.store.try_lock().is_some(),
                "file capture must not hold the editor's Store mutex"
            );
            std::thread::spawn(move || {
                editor
                    .apply(
                        project_id,
                        &stamp,
                        "edit-during-original-capture",
                        &Change::RenameProject {
                            title: "Concurrent edit".into(),
                        },
                    )
                    .unwrap();
            })
            .join()
            .unwrap();
        })));
        let intent = asset_intent();
        let error = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "import-with-stale-revision",
                &path,
                &expected,
                intent.clone(),
            )
            .unwrap_err();
        assert!(matches!(error, StorageError::Conflict { .. }));
        no_published_blob(&service, &expected);
        assert!(
            service
                .recover_file_import(
                    project.id,
                    &project.stamp(),
                    "import-with-stale-revision",
                    &intent
                )
                .unwrap()
                .is_none()
        );
        let edited = service.project(project.id).unwrap();
        assert_eq!(edited.title, "Concurrent edit");
        assert_eq!(edited.revision, project.revision + 1);
        assert!(edited.assets.is_empty());
        let imported = service
            .import_file_verified(
                project.id,
                &edited.stamp(),
                "import-with-current-revision",
                &path,
                &expected,
                intent,
            )
            .unwrap();
        drop(service);
        let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        assert_eq!(reopened.project(project.id).unwrap(), imported.project);
        assert_eq!(
            reopened
                .store
                .lock()
                .read_blob(&expected.sha256, expected.size_bytes)
                .unwrap(),
            bytes
        );
    }

    #[test]
    fn rejected_sqlite_write_keeps_the_original_out_of_cas() {
        let root = tempfile::tempdir().unwrap();
        let database = root.path().join("studio.sqlite3");
        let blobs = root.path().join("blobs");
        let open = || {
            StudioService::from_store(
                motionwright_storage::Store::open_with_managed_blob_root(&database, &blobs)
                    .unwrap(),
            )
        };
        let service = open();
        let project = service.create_project("Managed source import").unwrap();
        let bytes = b"original for a rejected SQLite journal entry";
        let source = source(root.path(), bytes);
        let descriptor = descriptor(bytes);
        let intent = asset_intent();
        let initial = state(&service, project.id);
        let peer = rusqlite::Connection::open(&database).unwrap();
        peer.execute_batch(
            "CREATE TRIGGER reject_test_import BEFORE INSERT ON events
             BEGIN SELECT RAISE(ABORT, 'test journal rejection'); END;",
        )
        .unwrap();
        let result = service.import_local_file_checked(
            project.id,
            &project.stamp(),
            "rejected-journal-write",
            &source,
            intent.clone(),
            || Ok(()),
        );
        assert!(
            matches!(result, Err(StorageError::Sql(error)) if error.to_string().contains("test journal rejection"))
        );
        assert_eq!(state(&service, project.id), initial);
        no_published_blob(&service, &descriptor);
        assert!(
            service
                .recover_file_import(
                    project.id,
                    &project.stamp(),
                    "rejected-journal-write",
                    &intent
                )
                .unwrap()
                .is_none()
        );

        peer.execute_batch("DROP TRIGGER reject_test_import")
            .unwrap();
        let outcome = service
            .import_local_file_checked(
                project.id,
                &project.stamp(),
                "accepted-journal-write",
                &source,
                intent,
                || Ok(()),
            )
            .unwrap();
        drop(peer);
        drop(service);
        let reopened = open();
        assert_eq!(reopened.project(project.id).unwrap(), outcome.project);
        assert_eq!(
            reopened
                .store
                .lock()
                .read_blob(&descriptor.sha256, descriptor.size_bytes)
                .unwrap(),
            bytes
        );
    }

    #[test]
    fn invalid_staged_bytes_roll_back_the_project_journal_and_receipt() {
        let (root, service, project) = fixture();
        let bytes = b"original retained source bytes";
        let path = source(root.path(), bytes);
        let descriptor = descriptor(bytes);
        let before = state(&service, project.id);
        let intent = asset_intent();
        let staging = service.store.lock().blob_root().join(".staging");
        let result = service.import_local_file_checked(
            project.id,
            &project.stamp(),
            "capture-changed-before-publication",
            &path,
            intent.clone(),
            || {
                let mut captures = fs::read_dir(staging)?;
                let capture = captures.next().unwrap()?.path();
                assert!(captures.next().is_none());
                let mut changed = bytes.to_vec();
                changed[0] ^= 1;
                fs::write(capture, changed)?;
                Ok(())
            },
        );
        assert!(matches!(result, Err(StorageError::InvalidBlobDigest)));
        assert_eq!(state(&service, project.id), before);
        no_published_blob(&service, &descriptor);
        assert_eq!(fs::read(path).unwrap(), bytes);
        assert!(
            service
                .recover_file_import(
                    project.id,
                    &project.stamp(),
                    "capture-changed-before-publication",
                    &intent
                )
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn retired_publication_authority_preserves_exact_project_and_discards_capture() {
        let (root, service, project) = fixture();
        let bytes = b"original selected while the editor still had authority";
        let path = source(root.path(), bytes);
        let expected = descriptor(bytes);
        let intent = asset_intent();
        let before = state(&service, project.id);
        let result = service.import_local_file_checked(
            project.id,
            &project.stamp(),
            "import-after-owner-retired",
            &path,
            intent.clone(),
            || Err::<(), _>(std::io::ErrorKind::PermissionDenied.into()),
        );
        assert!(matches!(
            result,
            Err(StorageError::Io(error)) if error.kind() == std::io::ErrorKind::PermissionDenied
        ));
        no_published_blob(&service, &expected);
        assert_eq!(state(&service, project.id), before);
        assert!(
            service
                .recover_file_import(
                    project.id,
                    &project.stamp(),
                    "import-after-owner-retired",
                    &intent
                )
                .unwrap()
                .is_none()
        );
        let imported = service
            .import_local_file_checked(
                project.id,
                &project.stamp(),
                "import-with-active-owner",
                &path,
                intent.clone(),
                || Ok(()),
            )
            .unwrap();
        let observed = service
            .import_local_file_checked(
                project.id,
                &project.stamp(),
                "import-with-active-owner",
                &path,
                intent,
                || -> std::io::Result<()> {
                    panic!("a known receipt must not ask for fresh publication authority");
                },
            )
            .unwrap();
        assert!(observed.replayed);
        assert_eq!(observed.project, imported.project);
    }

    #[test]
    fn verified_asset_requires_fresh_authority_before_publication() {
        let (root, service, project) = fixture();
        let bytes = b"original verified before the owner closed";
        let path = source(root.path(), bytes);
        let descriptor = descriptor(bytes);
        let intent = asset_intent();
        let before = state(&service, project.id);
        let wrong_descriptor = BlobDescriptor {
            size_bytes: descriptor.size_bytes + 1,
            ..descriptor.clone()
        };
        let result = service.import_file_verified_checked(
            project.id,
            &project.stamp(),
            "wrong-descriptor-before-authority",
            (&path, &wrong_descriptor),
            intent.clone(),
            || -> std::io::Result<()> {
                panic!("a mismatched original cannot acquire publication authority")
            },
        );
        assert!(
            matches!(result, Err(StorageError::Domain(DomainError::Invalid(message)))
                if message.contains("expected SHA-256 or byte count"))
        );
        let refused = service.import_file_verified_checked(
            project.id,
            &project.stamp(),
            "verified-import-after-owner-retired",
            (&path, &descriptor),
            intent.clone(),
            || Err::<(), _>(std::io::ErrorKind::PermissionDenied.into()),
        );
        assert!(matches!(
            refused,
            Err(StorageError::Io(error)) if error.kind() == std::io::ErrorKind::PermissionDenied
        ));
        no_published_blob(&service, &descriptor);
        assert_eq!(state(&service, project.id), before);
        assert!(
            service
                .recover_file_import(
                    project.id,
                    &project.stamp(),
                    "verified-import-after-owner-retired",
                    &intent,
                )
                .unwrap()
                .is_none()
        );
        let imported = service
            .import_file_verified_checked(
                project.id,
                &project.stamp(),
                "verified-import-with-active-owner",
                (&path, &descriptor),
                intent,
                || Ok(()),
            )
            .unwrap();
        assert_eq!(imported.project.revision, project.revision + 1);
    }

    #[test]
    fn verified_asset_mismatch_rejects_sha_and_size_before_publication_or_apply() {
        let (root, service, project) = fixture();
        let bytes = b"independently observed immutable source";
        let path = source(root.path(), bytes);
        let actual = descriptor(bytes);
        let before = state(&service, project.id);
        for (request, expected) in [
            (
                "wrong-source-sha",
                BlobDescriptor {
                    sha256: "0".repeat(64),
                    ..actual.clone()
                },
            ),
            (
                "wrong-source-size",
                BlobDescriptor {
                    size_bytes: actual.size_bytes + 1,
                    ..actual.clone()
                },
            ),
        ] {
            let error = service
                .import_file_verified(
                    project.id,
                    &project.stamp(),
                    request,
                    &path,
                    &expected,
                    asset_intent(),
                )
                .unwrap_err();
            assert!(
                matches!(&error, StorageError::Domain(DomainError::Invalid(message))
                if message.contains("expected SHA-256 or byte count"))
            );
            assert_eq!(state(&service, project.id), before);
            assert!(
                service
                    .recover_file_import(project.id, &project.stamp(), request, &asset_intent(),)
                    .unwrap()
                    .is_none()
            );
            no_published_blob(&service, &actual);
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
    }

    #[test]
    fn verified_asset_commits_one_revision_and_reopens_the_exact_original() {
        let (root, service, project) = fixture();
        let bytes = b"canonical immutable original";
        let path = source(root.path(), bytes);
        let expected = descriptor(bytes);
        let outcome = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "verified-asset",
                &path,
                &expected,
                asset_intent(),
            )
            .unwrap();
        assert!(!outcome.replayed);
        assert_eq!(outcome.previous_revision, project.revision);
        assert_eq!(outcome.project.revision, project.revision + 1);
        assert_eq!(outcome.project.assets.len(), 1);
        assert_eq!(
            outcome.project.assets[0].content_sha256.as_deref(),
            Some(expected.sha256.as_str())
        );
        assert_eq!(
            outcome.project.assets[0].source_revision.as_deref(),
            Some("local-import")
        );
        assert_eq!(
            service
                .store()
                .lock()
                .read_blob(&expected.sha256, expected.size_bytes)
                .unwrap(),
            bytes
        );
        let committed = state(&service, project.id);
        drop(service);
        let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
        assert_eq!(state(&reopened, project.id), committed);
        assert_eq!(
            reopened
                .store()
                .lock()
                .read_blob(&expected.sha256, expected.size_bytes)
                .unwrap(),
            bytes
        );
        let mut historical = outcome;
        historical.replayed = true;
        assert_eq!(
            reopened
                .recover_file_import(
                    project.id,
                    &committed.0.stamp(),
                    "verified-asset",
                    &asset_intent(),
                )
                .unwrap(),
            Some(historical)
        );
    }

    #[test]
    fn verified_known_replay_checks_size_without_repairing_cas_or_advancing_head() {
        let (root, service, project) = fixture();
        let bytes = b"historical source retained outside CAS";
        let path = source(root.path(), bytes);
        let expected = descriptor(bytes);
        let original = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "verified-replay",
                &path,
                &expected,
                asset_intent(),
            )
            .unwrap();
        let advanced = service
            .apply(
                project.id,
                &original.project.stamp(),
                "advance-after-import",
                &Change::RenameProject {
                    title: "Current head after original import".into(),
                },
            )
            .unwrap()
            .project;
        let blob = service
            .store()
            .lock()
            .verified_blob_path(&expected.sha256)
            .unwrap();
        fs::remove_file(&blob).unwrap();
        let before = state(&service, project.id);
        let wrong_size = BlobDescriptor {
            size_bytes: expected.size_bytes + 1,
            ..expected.clone()
        };
        let error = service
            .import_file_verified(
                project.id,
                &advanced.stamp(),
                "verified-replay",
                &path,
                &wrong_size,
                asset_intent(),
            )
            .unwrap_err();
        assert!(
            matches!(&error, StorageError::Domain(DomainError::Invalid(message))
            if message.contains("expected SHA-256 or byte count"))
        );
        assert_eq!(state(&service, project.id), before);
        assert!(!blob.exists());
        let replay = service
            .import_file_verified(
                project.id,
                &advanced.stamp(),
                "verified-replay",
                &path,
                &expected,
                asset_intent(),
            )
            .unwrap();
        let mut historical = original;
        historical.replayed = true;
        assert_eq!(replay, historical);
        assert_eq!(state(&service, project.id), before);
        assert!(
            !blob.exists(),
            "known replay must not repair the historical CAS source"
        );
        assert_eq!(fs::read(path).unwrap(), bytes);
    }

    #[test]
    fn verified_known_replay_rejects_changed_source_with_the_original_request_guard() {
        let (root, service, project) = fixture();
        let path = source(root.path(), b"source-A");
        let expected = descriptor(b"source-A");
        let original = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "verified-reuse",
                &path,
                &expected,
                asset_intent(),
            )
            .unwrap();
        let before = state(&service, project.id);
        let missing = root.path().join("not-opened-on-intent-conflict.bin");
        for intent in [
            FileImportIntent::Asset {
                name: "different-name.bin".into(),
                media_type: "application/octet-stream".into(),
            },
            FileImportIntent::Voice {
                name: "source.wav".into(),
                media_type: "audio/wav".into(),
                label: "Conflicting purpose".into(),
            },
        ] {
            assert!(matches!(
                service.import_file_verified(
                    project.id,
                    &original.project.stamp(),
                    "verified-reuse",
                    &missing,
                    &expected,
                    intent,
                ),
                Err(StorageError::RequestReuse)
            ));
            assert_eq!(state(&service, project.id), before);
        }
        assert!(!missing.exists());
        fs::write(&path, b"source-B").unwrap();
        let error = service
            .import_file_verified(
                project.id,
                &original.project.stamp(),
                "verified-reuse",
                &path,
                &expected,
                asset_intent(),
            )
            .unwrap_err();
        assert!(matches!(error, StorageError::RequestReuse));
        assert_eq!(state(&service, project.id), before);
        assert_eq!(
            service
                .store()
                .lock()
                .read_blob(&expected.sha256, expected.size_bytes)
                .unwrap(),
            b"source-A"
        );
        no_published_blob(&service, &descriptor(b"source-B"));
    }

    #[test]
    fn verified_new_import_keeps_scope_and_revision_guards_before_source_io() {
        let (root, service, project) = fixture();
        let advanced = service
            .apply(
                project.id,
                &project.stamp(),
                "advance-before-import",
                &Change::RenameProject {
                    title: "Advanced before source access".into(),
                },
            )
            .unwrap()
            .project;
        let missing = root.path().join("never-created-source.bin");
        let expected = descriptor(b"source");
        let before = state(&service, project.id);
        let stale = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "stale-verified-source",
                &missing,
                &expected,
                asset_intent(),
            )
            .unwrap_err();
        assert!(matches!(stale, StorageError::Conflict { expected, actual }
            if expected == project.revision && actual == advanced.revision));
        let mut foreign = advanced.stamp();
        foreign.generation = Uuid::from_u128(7);
        assert!(matches!(
            service.import_file_verified(
                project.id,
                &foreign,
                "foreign-verified-source",
                &missing,
                &expected,
                asset_intent(),
            ),
            Err(StorageError::GenerationConflict)
        ));
        let mut foreign = advanced.stamp();
        foreign.resource = "project:foreign".into();
        assert!(matches!(
            service.import_file_verified(
                project.id,
                &foreign,
                "foreign-resource-source",
                &missing,
                &expected,
                asset_intent(),
            ),
            Err(StorageError::GenerationConflict)
        ));
        assert_eq!(state(&service, project.id), before);
        no_published_blob(&service, &expected);
        assert!(!missing.exists());
    }

    #[test]
    fn verified_native_capsule_preserves_scene_admission_and_unavailable_fidelity() {
        let (root, service, project) = fixture();
        let project = service
            .apply(
                project.id,
                &project.stamp(),
                "source-scene",
                &Change::AddScene {
                    name: "Source capsule".into(),
                    objective: "Preserve an authored source without native acceptance".into(),
                    duration_seconds: 6,
                },
            )
            .unwrap()
            .project;
        let bytes = br#"{"OTIO_SCHEMA":"Timeline.1","name":"original source"}"#;
        let path = source(root.path(), bytes);
        let expected = descriptor(bytes);
        let spec = NativeCapsuleSourceSpec {
            name: "original-source.otio".into(),
            media_type: "application/vnd.opentimelineio+json".into(),
            capsule_id: Uuid::from_u128(42),
            scene_id: project.scenes[0].id,
            label: "Opaque source without native execution claims".into(),
            editable_parameters: Vec::new(),
            native_editor_hint: "OpenTimelineIO".into(),
        };
        let mut invalid = spec.clone();
        invalid.scene_id = Uuid::from_u128(43);
        let before = state(&service, project.id);
        assert!(
            service
                .import_file_verified(
                    project.id,
                    &project.stamp(),
                    "missing-capsule-scene",
                    &path,
                    &expected,
                    FileImportIntent::NativeCapsuleSource {
                        spec: invalid,
                        expected_sha256: None
                    },
                )
                .is_err()
        );
        assert_eq!(state(&service, project.id), before);
        no_published_blob(&service, &expected);
        let outcome = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "verified-capsule",
                &path,
                &expected,
                FileImportIntent::NativeCapsuleSource {
                    spec,
                    expected_sha256: None,
                },
            )
            .unwrap();
        assert_eq!(outcome.project.revision, project.revision + 1);
        assert_eq!(outcome.project.assets.len(), 1);
        let capsule = &outcome.project.production_design.capsules[0];
        assert_eq!(capsule.source_sha256, expected.sha256);
        assert_eq!(capsule.source_asset_id, outcome.project.assets[0].id);
        for observed in [
            &capsule.fidelity.visual,
            &capsule.fidelity.temporal,
            &capsule.fidelity.structural,
            &capsule.fidelity.editable,
        ] {
            assert_eq!(observed, &Fidelity::Unavailable);
        }
        assert!(capsule.fidelity.evidence_sha256.is_none());
        assert!(capsule.property_fidelity.is_empty());
        assert_eq!(
            service
                .store()
                .lock()
                .read_blob(&expected.sha256, expected.size_bytes)
                .unwrap(),
            bytes
        );
    }

    fn synthetic_stereo_wav() -> Vec<u8> {
        let frames = 48_000u32;
        let data_bytes = frames * 4;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_bytes).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&48_000u32.to_le_bytes());
        bytes.extend_from_slice(&192_000u32.to_le_bytes());
        bytes.extend_from_slice(&4u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_bytes.to_le_bytes());
        for _ in 0..frames * 2 {
            bytes.extend_from_slice(&19i16.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn verified_voice_keeps_measurement_before_commit_and_original_pcm_binding() {
        let (root, service, project) = fixture();
        let path = source(root.path(), b"invalid WAV source");
        let voice = FileImportIntent::Voice {
            name: "synthetic-source.wav".into(),
            media_type: "audio/wav".into(),
            label: "Synthetic measured import fixture".into(),
        };
        let malformed = descriptor(b"invalid WAV source");
        let before = state(&service, project.id);
        assert!(
            service
                .import_file_verified(
                    project.id,
                    &project.stamp(),
                    "invalid-measured-source",
                    &path,
                    &malformed,
                    voice.clone(),
                )
                .is_err()
        );
        assert_eq!(state(&service, project.id), before);
        no_published_blob(&service, &malformed);
        let bytes = synthetic_stereo_wav();
        fs::write(&path, &bytes).unwrap();
        let expected = descriptor(&bytes);
        let wrong = BlobDescriptor {
            size_bytes: expected.size_bytes - 1,
            ..expected.clone()
        };
        let error = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "wrong-voice-descriptor",
                &path,
                &wrong,
                voice.clone(),
            )
            .unwrap_err();
        assert!(
            matches!(&error, StorageError::Domain(DomainError::Invalid(message))
            if message.contains("expected SHA-256 or byte count"))
        );
        assert_eq!(state(&service, project.id), before);
        no_published_blob(&service, &expected);
        let outcome = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "verified-measured-source",
                &path,
                &expected,
                voice,
            )
            .unwrap();
        assert_eq!(outcome.project.revision, project.revision + 1);
        assert_eq!(outcome.project.audio.voice_tracks.len(), 1);
        let track = &outcome.project.audio.voice_tracks[0];
        assert_eq!(track.source_sha256, expected.sha256);
        assert_eq!(track.sample_rate_hz, 48_000);
        assert_eq!(track.channels, 2);
        assert_eq!(track.measured_duration, RationalTime::new(1, 1).unwrap());
        assert_eq!(track.asset_id, outcome.project.assets[0].id);
        assert!(track.loudness_lufs.is_none() && track.true_peak_dbfs.is_none());
        assert_eq!(
            service
                .store()
                .lock()
                .read_blob(&expected.sha256, expected.size_bytes)
                .unwrap(),
            bytes
        );
    }

    mod captured_bytes {
        use super::*;

        #[test]
        fn captured_original_survives_replaced_then_removed_provider_path_and_reopen() {
            let (root, service, project) = fixture();
            let path = source(root.path(), b"original independently captured bytes A");
            let captured = fs::read(&path).unwrap();
            let expected = descriptor(&captured);
            let before = state(&service, project.id);
            fs::write(&path, b"replacement provider bytes B").unwrap();
            // Causal control: the pathname API necessarily sees the replacement
            // and must reject it; it cannot carry this earlier retained capture.
            let error = service
                .import_file_verified(
                    project.id,
                    &project.stamp(),
                    "path-cannot-carry-original-capture",
                    &path,
                    &expected,
                    asset_intent(),
                )
                .unwrap_err();
            assert!(
                matches!(error, StorageError::Domain(DomainError::Invalid(message))
                if message.contains("expected SHA-256 or byte count"))
            );
            assert_eq!(state(&service, project.id), before);
            no_published_blob(&service, &expected);
            fs::remove_file(&path).unwrap();

            let adopted = service
                .import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-original-once",
                    &captured,
                    &expected,
                    asset_intent(),
                )
                .unwrap();
            assert!(!adopted.replayed);
            assert_eq!(adopted.project.revision, project.revision + 1);
            assert_eq!(adopted.project.assets.len(), 1);
            assert_eq!(
                service.history(project.id, 0, 256).unwrap().len(),
                before.1.len() + 1
            );
            assert!(!path.exists());
            assert_eq!(
                service
                    .store()
                    .lock()
                    .read_blob(&expected.sha256, expected.size_bytes,)
                    .unwrap(),
                captured
            );
            drop(service);
            let reopened = StudioService::open(root.path().join("studio.sqlite3")).unwrap();
            assert_eq!(reopened.project(project.id).unwrap(), adopted.project);
            assert_eq!(
                reopened
                    .store()
                    .lock()
                    .read_blob(&expected.sha256, expected.size_bytes,)
                    .unwrap(),
                captured
            );
            let mut recorded = adopted;
            recorded.replayed = true;
            assert_eq!(
                reopened
                    .recover_file_import(
                        project.id,
                        &recorded.project.stamp(),
                        "captured-original-once",
                        &asset_intent(),
                    )
                    .unwrap(),
                Some(recorded)
            );
        }

        #[test]
        fn captured_hash_size_and_reduced_byte_budget_reject_before_publication() {
            let root = tempfile::tempdir().unwrap();
            let service = StudioService::open_with_import_limits(
                root.path().join("bounded.sqlite3"),
                crate::ImportLimits::default().with_source_bytes(8).unwrap(),
            )
            .unwrap();
            let project = service.create_project("Bounded byte capture").unwrap();
            let bytes = b"12345678";
            let actual = descriptor(bytes);
            let before = state(&service, project.id);
            for (request, expected) in [
                (
                    "captured-wrong-hash",
                    BlobDescriptor {
                        sha256: "0".repeat(64),
                        ..actual.clone()
                    },
                ),
                (
                    "captured-wrong-size",
                    BlobDescriptor {
                        size_bytes: actual.size_bytes - 1,
                        ..actual.clone()
                    },
                ),
            ] {
                let error = service
                    .import_bytes_verified(
                        project.id,
                        &project.stamp(),
                        request,
                        bytes,
                        &expected,
                        asset_intent(),
                    )
                    .unwrap_err();
                assert!(
                    matches!(error, StorageError::Domain(DomainError::Invalid(message))
                    if message.contains("expected SHA-256 or byte count"))
                );
                assert_eq!(state(&service, project.id), before);
                no_published_blob(&service, &actual);
            }
            let oversized = b"123456789";
            assert!(matches!(
                service.import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-over-budget",
                    oversized,
                    &descriptor(oversized),
                    asset_intent(),
                ),
                Err(StorageError::BlobTooLarge { size: 9, limit: 8 })
            ));
            assert_eq!(state(&service, project.id), before);
            no_published_blob(&service, &descriptor(oversized));
            let accepted = service
                .import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-exact-budget",
                    bytes,
                    &actual,
                    asset_intent(),
                )
                .unwrap();
            assert_eq!(accepted.project.revision, project.revision + 1);
            assert_eq!(
                service.store().lock().read_blob(&actual.sha256, 8).unwrap(),
                bytes
            );
        }

        #[test]
        fn captured_scope_and_revision_guards_precede_descriptor_or_capture_work() {
            let (_root, service, project) = fixture();
            let advanced = service
                .apply(
                    project.id,
                    &project.stamp(),
                    "advance-before-bytes",
                    &Change::RenameProject {
                        title: "Current local owner head".into(),
                    },
                )
                .unwrap()
                .project;
            let bytes = b"exact capture must still pass project admission";
            let wrong = BlobDescriptor {
                sha256: "0".repeat(64),
                size_bytes: 1,
            };
            let before = state(&service, project.id);
            assert!(matches!(service.import_bytes_verified(
                project.id, &project.stamp(), "stale-captured", bytes, &wrong, asset_intent(),
            ), Err(StorageError::Conflict { expected, actual })
                if expected == project.revision && actual == advanced.revision));
            for foreign in [
                RevisionStamp {
                    generation: Uuid::from_u128(7),
                    ..advanced.stamp()
                },
                RevisionStamp {
                    resource: "project:foreign".into(),
                    ..advanced.stamp()
                },
            ] {
                assert!(matches!(
                    service.import_bytes_verified(
                        project.id,
                        &foreign,
                        "foreign-captured",
                        bytes,
                        &wrong,
                        asset_intent(),
                    ),
                    Err(StorageError::GenerationConflict)
                ));
            }
            assert_eq!(state(&service, project.id), before);
            no_published_blob(&service, &descriptor(bytes));
        }

        #[test]
        fn captured_and_file_replays_share_receipt_without_cas_repair_or_new_revision() {
            let (root, service, project) = fixture();
            let bytes = b"same immutable source across both existing import inputs";
            let expected = descriptor(bytes);
            let path = source(root.path(), bytes);
            let original = service
                .import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-shared-receipt",
                    bytes,
                    &expected,
                    asset_intent(),
                )
                .unwrap();
            let advanced = service
                .apply(
                    project.id,
                    &original.project.stamp(),
                    "advance-captured-receipt",
                    &Change::RenameProject {
                        title: "Do not rewind current project".into(),
                    },
                )
                .unwrap()
                .project;
            let blob = service
                .store()
                .lock()
                .verified_blob_path(&expected.sha256)
                .unwrap();
            fs::remove_file(&blob).unwrap();
            let before = state(&service, project.id);
            let mut historical = original;
            historical.replayed = true;
            let from_path = service
                .import_file_verified(
                    project.id,
                    &advanced.stamp(),
                    "captured-shared-receipt",
                    &path,
                    &expected,
                    asset_intent(),
                )
                .unwrap();
            fs::remove_file(path).unwrap();
            let from_capture = service
                .import_bytes_verified(
                    project.id,
                    &advanced.stamp(),
                    "captured-shared-receipt",
                    bytes,
                    &expected,
                    asset_intent(),
                )
                .unwrap();
            assert_eq!(from_path, historical);
            assert_eq!(from_capture, historical);
            assert_eq!(state(&service, project.id), before);
            assert!(
                !blob.exists(),
                "known replay must never repair missing original CAS"
            );
            let changed = b"changed original is request reuse";
            assert!(matches!(
                service.import_bytes_verified(
                    project.id,
                    &advanced.stamp(),
                    "captured-shared-receipt",
                    changed,
                    &descriptor(changed),
                    asset_intent(),
                ),
                Err(StorageError::RequestReuse)
            ));
            assert_eq!(state(&service, project.id), before);
        }

        #[test]
        fn captured_data_keeps_cross_chunk_credential_and_hidden_svg_admission() {
            let (_root, service, project) = fixture();
            let before = state(&service, project.id);
            // This is a scanner sentinel, never an actual private key.
            let mut marker = vec![b'x'; 128 * 1024 - 8];
            marker.extend_from_slice(concat!("-----BEGIN ", "PRIVATE KEY-----").as_bytes());
            let expected = descriptor(&marker);
            assert!(matches!(
                service.import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-secret-pattern",
                    &marker,
                    &expected,
                    asset_intent(),
                ),
                Err(StorageError::InvalidBackup(_))
            ));
            assert_eq!(state(&service, project.id), before);
            no_published_blob(&service, &expected);
            let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>"#;
            let expected = descriptor(svg);
            assert!(matches!(
                service.import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-hidden-active-svg",
                    svg,
                    &expected,
                    FileImportIntent::Asset {
                        name: "poster.png".into(),
                        media_type: "image/png".into(),
                    },
                ),
                Err(StorageError::Domain(DomainError::Invalid(_)))
            ));
            assert_eq!(state(&service, project.id), before);
            no_published_blob(&service, &expected);
        }

        #[test]
        fn captured_voice_is_measured_from_the_shared_immutable_stage() {
            let (_root, service, project) = fixture();
            let voice = FileImportIntent::Voice {
                name: "captured-original.wav".into(),
                media_type: "audio/wav".into(),
                label: "Captured original with measured PCM".into(),
            };
            let bad = b"malformed original WAV";
            let before = state(&service, project.id);
            assert!(
                service
                    .import_bytes_verified(
                        project.id,
                        &project.stamp(),
                        "captured-malformed-voice",
                        bad,
                        &descriptor(bad),
                        voice.clone(),
                    )
                    .is_err()
            );
            assert_eq!(state(&service, project.id), before);
            no_published_blob(&service, &descriptor(bad));
            let bytes = synthetic_stereo_wav();
            let expected = descriptor(&bytes);
            let outcome = service
                .import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-measured-voice",
                    &bytes,
                    &expected,
                    voice,
                )
                .unwrap();
            assert_eq!(outcome.project.audio.voice_tracks.len(), 1);
            let track = &outcome.project.audio.voice_tracks[0];
            assert_eq!(track.sample_rate_hz, 48_000);
            assert_eq!(track.channels, 2);
            assert_eq!(track.measured_duration, RationalTime::new(1, 1).unwrap());
            assert_eq!(track.source_sha256, expected.sha256);
            assert_eq!(
                service
                    .store()
                    .lock()
                    .read_blob(&expected.sha256, expected.size_bytes,)
                    .unwrap(),
                bytes
            );
        }

        #[test]
        fn captured_capsule_preserves_scene_guards_and_unavailable_native_fidelity() {
            let (_root, service, project) = fixture();
            let project = service
                .apply(
                    project.id,
                    &project.stamp(),
                    "captured-source-scene",
                    &Change::AddScene {
                        name: "Captured source".into(),
                        objective: "Preserve source data only".into(),
                        duration_seconds: 6,
                    },
                )
                .unwrap()
                .project;
            let bytes = br#"{"OTIO_SCHEMA":"Timeline.1","name":"captured original"}"#;
            let expected = descriptor(bytes);
            let spec = NativeCapsuleSourceSpec {
                name: "captured.otio".into(),
                media_type: "application/vnd.opentimelineio+json".into(),
                capsule_id: Uuid::from_u128(42),
                scene_id: project.scenes[0].id,
                label: "Captured data without native acceptance".into(),
                editable_parameters: Vec::new(),
                native_editor_hint: "OpenTimelineIO".into(),
            };
            let before = state(&service, project.id);
            let mut invalid = spec.clone();
            invalid.scene_id = Uuid::from_u128(43);
            assert!(
                service
                    .import_bytes_verified(
                        project.id,
                        &project.stamp(),
                        "captured-missing-scene",
                        bytes,
                        &expected,
                        FileImportIntent::NativeCapsuleSource {
                            spec: invalid,
                            expected_sha256: None
                        },
                    )
                    .is_err()
            );
            assert_eq!(state(&service, project.id), before);
            no_published_blob(&service, &expected);
            let outcome = service
                .import_bytes_verified(
                    project.id,
                    &project.stamp(),
                    "captured-native-source",
                    bytes,
                    &expected,
                    FileImportIntent::NativeCapsuleSource {
                        spec,
                        expected_sha256: None,
                    },
                )
                .unwrap();
            let capsule = &outcome.project.production_design.capsules[0];
            assert_eq!(capsule.source_sha256, expected.sha256);
            assert_eq!(capsule.source_asset_id, outcome.project.assets[0].id);
            for fidelity in [
                &capsule.fidelity.visual,
                &capsule.fidelity.temporal,
                &capsule.fidelity.structural,
                &capsule.fidelity.editable,
            ] {
                assert_eq!(fidelity, &Fidelity::Unavailable);
            }
            assert!(capsule.fidelity.evidence_sha256.is_none());
        }
    }

    #[test]
    fn verified_asset_descriptor_does_not_bypass_existing_svg_admission() {
        let (root, service, project) = fixture();
        let bytes = br#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>"#;
        let path = root.path().join("poster.png");
        fs::write(&path, bytes).unwrap();
        let expected = descriptor(bytes);
        let before = state(&service, project.id);
        let error = service
            .import_file_verified(
                project.id,
                &project.stamp(),
                "verified-active-svg",
                &path,
                &expected,
                FileImportIntent::Asset {
                    name: "poster.png".into(),
                    media_type: "image/png".into(),
                },
            )
            .unwrap_err();
        assert!(matches!(
            error,
            StorageError::Domain(DomainError::Invalid(_))
        ));
        assert_eq!(state(&service, project.id), before);
        no_published_blob(&service, &expected);
    }
}
