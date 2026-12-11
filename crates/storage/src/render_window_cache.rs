//! Explicit, disposable source-window cache receipts for independently generated
//! derived artifacts. No direct renderer admission or incremental-frame savings claim.
use super::{
    BlobDescriptor, DerivedCacheHit, DerivedCacheRecord, Result, StorageError, Store,
    read_verified_blob_from_root, validate_digest,
};
use crate::cas_retention::derived::proxy;
use motionwright_domain::{
    Project, RenderImpactCause, RenderTailImpactReport, RenderTailInspectRequest, RevisionStamp,
    SourceFrameWindow,
};
use rusqlite::{OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use std::path::Path;
use uuid::Uuid;

const KIND: &str = "render-window-proxy";
const MAX_WINDOW_FRAMES: u64 = 4_096;
const MAX_INDEXED_ENTRIES: usize = 4_096;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenderWindowCacheKey {
    pub project_id: Uuid,
    pub expected: RevisionStamp,
    pub deliverable_id: Uuid,
    /// Source timeline, not exported montage coordinates.
    pub source_window: SourceFrameWindow,
    /// Caller-authored dependency fingerprint; not renderer-equivalence proof.
    pub fingerprint_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenderWindowPurgeReport {
    pub impact: RenderTailImpactReport,
    pub registered_entries_checked: usize,
    pub manifests_removed: usize,
    pub registrations_removed: usize,
    pub registrations_retained: usize,
    /// Physical cache metadata deletion only; immutable blobs remain.
    pub immutable_blobs_deleted: u64,
    pub native_render_equivalence_verified: bool,
}

fn invalid(message: impl Into<String>) -> StorageError {
    StorageError::InvalidDerivedCache(format!("render-window proxy: {}", message.into()))
}

fn recorded_scope(
    project_id: Uuid,
    generation: Uuid,
    revision: u64,
    deliverable: Uuid,
    window: SourceFrameWindow,
) -> String {
    format!(
        "project:{project_id}:generation:{generation}:revision:{revision}:profile:{deliverable}:source:{}-{}",
        window.start, window.end,
    )
}

pub(crate) fn scope(key: &RenderWindowCacheKey) -> String {
    recorded_scope(
        key.project_id,
        key.expected.generation,
        key.expected.revision,
        key.deliverable_id,
        key.source_window,
    )
}

fn check_stamp(project: &Project, stamp: &RevisionStamp) -> Result<()> {
    if stamp.resource != project.resource_key() || stamp.generation != project.generation {
        return Err(StorageError::GenerationConflict);
    }
    if stamp.revision != project.revision {
        return Err(StorageError::Conflict {
            expected: stamp.revision,
            actual: project.revision,
        });
    }
    Ok(())
}

fn overlaps(a: SourceFrameWindow, b: SourceFrameWindow) -> bool {
    a.start < b.end && b.start < a.end
}

fn validate_key(store: &Store, key: &RenderWindowCacheKey) -> Result<()> {
    validate_digest(&key.fingerprint_sha256)?;
    let w = key.source_window;
    if w.end <= w.start || w.end - w.start > MAX_WINDOW_FRAMES || w.end > 1_080_000 {
        return Err(invalid(
            "source frame window invalid or exceeds bounded budget",
        ));
    }
    let project = store.load_project(key.project_id)?;
    check_stamp(&project, &key.expected)?;
    // The domain owns the source clock. Cut profiles cannot authorize a cache
    // window outside their selected original scenes.
    let report = project.inspect_render_tail_impact(&RenderTailInspectRequest {
        expected_generation: project.generation,
        expected_revision: project.revision,
        changed_scene_ids: vec![],
        cause: RenderImpactCause::GlobalMix,
        tail_frames: 0,
        tail_source_asset_id: None,
    })?;
    let profile = report
        .profiles
        .iter()
        .find(|p| p.deliverable_id == key.deliverable_id)
        .ok_or_else(|| invalid("unknown deliverable profile"))?;
    if !profile
        .source_timeline_windows
        .iter()
        .any(|valid| w.start >= valid.start && w.end <= valid.end)
    {
        return Err(invalid(
            "window is not wholly within a selected source interval",
        ));
    }
    Ok(())
}

#[derive(Debug)]
struct IndexedWindow {
    generation: Uuid,
    revision: u64,
    deliverable_id: Uuid,
    start: u64,
    end: u64,
    fingerprint: String,
}

impl Store {
    /// The cache index is not source authority. A missing registration must be
    /// a miss even when an orphaned manifest exists (e.g. interrupted admission).
    pub fn put_render_window_proxy(
        &self,
        key: &RenderWindowCacheKey,
        source: impl AsRef<Path>,
        work_units: u64,
    ) -> Result<DerivedCacheRecord> {
        self.put_render_window_proxy_with_source(key, source, None, work_units)
    }

    /// Bind the one bounded capture to the caller's expected bytes before
    /// publishing a cache artifact. This does not establish renderer authority.
    pub fn put_render_window_proxy_verified(
        &self,
        key: &RenderWindowCacheKey,
        source: impl AsRef<Path>,
        expected_source: &BlobDescriptor,
        max_bytes: u64,
        work_units: u64,
    ) -> Result<DerivedCacheRecord> {
        self.put_render_window_proxy_with_source(
            key,
            source,
            Some((expected_source, max_bytes)),
            work_units,
        )
    }

    fn put_render_window_proxy_with_source(
        &self,
        key: &RenderWindowCacheKey,
        source: impl AsRef<Path>,
        expected_source: Option<(&BlobDescriptor, u64)>,
        work_units: u64,
    ) -> Result<DerivedCacheRecord> {
        validate_key(self, key)?;
        let found: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM render_window_cache_entries WHERE project_id=?1",
            [key.project_id.to_string()],
            |r| r.get(0),
        )?;
        if found >= MAX_INDEXED_ENTRIES as i64 {
            let exists: Option<i64> = self
                .conn
                .query_row(
                    "SELECT 1 FROM render_window_cache_entries
                 WHERE project_id=?1 AND generation=?2 AND revision=?3
                 AND deliverable_id=?4 AND source_start=?5 AND source_end=?6
                 AND fingerprint_sha256=?7",
                    params![
                        key.project_id.to_string(),
                        key.expected.generation.to_string(),
                        key.expected.revision as i64,
                        key.deliverable_id.to_string(),
                        key.source_window.start as i64,
                        key.source_window.end as i64,
                        key.fingerprint_sha256
                    ],
                    |row| row.get(0),
                )
                .optional()?;
            if exists.is_none() {
                return Err(invalid("indexed project cache quota exceeded"));
            }
        }
        let admission = proxy::Admission::begin(self, key)?;
        let record = self.put_derived_cache_file_with_source_admission(
            &scope(key),
            KIND,
            &key.fingerprint_sha256,
            (source, expected_source),
            work_units,
            admission.as_ref(),
        )?;
        // The admission statement rechecks current authority and the indexed
        // quota atomically with the registration. A concurrent project commit
        // cannot insert an obsolete generation/revision into this active
        // index, and concurrent connections cannot all claim the last slot.
        // An already registered key is retained without consuming quota.
        let tx = rusqlite::Transaction::new_unchecked(&self.conn, TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT OR IGNORE INTO render_window_cache_entries
             (project_id, generation, revision, deliverable_id,
              source_start, source_end, fingerprint_sha256)
             SELECT ?1,?2,?3,?4,?5,?6,?7
             WHERE EXISTS (
                SELECT 1 FROM projects
                WHERE id=?1 AND generation=?2 AND revision=?3
             )
             AND (
                SELECT COUNT(*) FROM render_window_cache_entries WHERE project_id=?1
             ) < ?8",
            params![
                key.project_id.to_string(),
                key.expected.generation.to_string(),
                key.expected.revision as i64,
                key.deliverable_id.to_string(),
                key.source_window.start as i64,
                key.source_window.end as i64,
                key.fingerprint_sha256,
                MAX_INDEXED_ENTRIES as i64,
            ],
        )?;
        let admitted: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM render_window_cache_entries
             WHERE project_id=?1 AND generation=?2 AND revision=?3
               AND deliverable_id=?4 AND source_start=?5 AND source_end=?6
               AND fingerprint_sha256=?7",
                params![
                    key.project_id.to_string(),
                    key.expected.generation.to_string(),
                    key.expected.revision as i64,
                    key.deliverable_id.to_string(),
                    key.source_window.start as i64,
                    key.source_window.end as i64,
                    key.fingerprint_sha256,
                ],
                |row| row.get(0),
            )
            .optional()?;
        let quota_exceeded = admitted.is_none() && {
            let found: i64 = tx.query_row(
                "SELECT COUNT(*) FROM render_window_cache_entries WHERE project_id=?1",
                [key.project_id.to_string()],
                |r| r.get(0),
            )?;
            found >= MAX_INDEXED_ENTRIES as i64
        };
        tx.commit()?;
        let admitted = match &admission {
            Some(admission) => admission.finish(self)?,
            None => admitted.is_some(),
        };
        if !admitted {
            validate_key(self, key)?;
            if quota_exceeded {
                return Err(invalid("indexed project cache quota exceeded"));
            }
            return Err(invalid(
                "cache registration was superseded by a concurrent edit",
            ));
        }
        drop(admission);
        let _ = proxy::maintain_store(self, crate::CasRetentionPolicy::default());
        Ok(record)
    }

    pub fn lookup_render_window_proxy(
        &self,
        key: &RenderWindowCacheKey,
    ) -> Result<Option<DerivedCacheHit>> {
        validate_key(self, key)?;
        if !self.render_window_proxy_registered(key)? {
            return Ok(None);
        }
        self.lookup_derived_cache(&scope(key), KIND, &key.fingerprint_sha256)
    }

    /// Prepare a bounded read of an original frame without lending a CAS path.
    /// The caller can release the Store lock while the frame is verified.
    pub fn prepare_render_window_proxy_read(
        &self,
        key: &RenderWindowCacheKey,
        expected: &BlobDescriptor,
    ) -> Result<Option<impl FnOnce() -> Result<Option<Vec<u8>>> + use<>>> {
        validate_key(self, key)?;
        if !self.render_window_proxy_registered(key)? {
            return Ok(None);
        }
        let Some(record) =
            self.lookup_derived_cache_record(&scope(key), KIND, &key.fingerprint_sha256)?
        else {
            return Ok(None);
        };
        if record.blob_sha256 != expected.sha256 || record.size_bytes != expected.size_bytes {
            return Err(invalid(
                "cache manifest disagrees with the retained original frame",
            ));
        }
        let blob_root = self.blob_root.clone();
        Ok(Some(move || {
            let bytes = match read_verified_blob_from_root(
                &blob_root,
                &record.blob_sha256,
                record.size_bytes,
            ) {
                Ok(bytes) => bytes,
                Err(StorageError::BlobMissing { .. }) => return Ok(None),
                Err(error) => return Err(error),
            };
            if bytes.len() as u64 != record.size_bytes {
                return Err(invalid(
                    "cache manifest byte length differs from verified blob length",
                ));
            }
            Ok(Some(bytes))
        }))
    }

    fn render_window_proxy_registered(&self, key: &RenderWindowCacheKey) -> Result<bool> {
        let exists: Option<i64> = self
            .conn
            .query_row(
                "SELECT 1 FROM render_window_cache_entries
             WHERE project_id=?1 AND generation=?2 AND revision=?3
             AND deliverable_id=?4 AND source_start=?5 AND source_end=?6
             AND fingerprint_sha256=?7",
                params![
                    key.project_id.to_string(),
                    key.expected.generation.to_string(),
                    key.expected.revision as i64,
                    key.deliverable_id.to_string(),
                    key.source_window.start as i64,
                    key.source_window.end as i64,
                    key.fingerprint_sha256
                ],
                |row| row.get(0),
            )
            .optional()?;
        Ok(exists.is_some())
    }

    /// Physically purges overlapping cache manifests while preserving CAS
    /// source and history. Revision mismatch or unverified cut mapping requires
    /// a full-profile purge rather than optimistic subframe reuse.
    pub fn purge_render_window_proxies(
        &mut self,
        project_id: Uuid,
        request: &RenderTailInspectRequest,
    ) -> Result<RenderWindowPurgeReport> {
        let project = self.load_project(project_id)?;
        if request.expected_generation != project.generation {
            return Err(StorageError::GenerationConflict);
        }
        if request.expected_revision != project.revision {
            return Err(StorageError::Conflict {
                expected: request.expected_revision,
                actual: project.revision,
            });
        }
        let mut impact = project.inspect_render_tail_impact(request)?;
        proxy::validate_store(self)?;
        let proxy_access = proxy::acquire(&self.blob_root, false)?;
        if matches!(proxy_access, proxy::Access::Busy) {
            return Err(invalid("proxy admission is active; purge was not started"));
        }
        let mut stmt = self.conn.prepare(
            "SELECT generation, revision, deliverable_id, source_start,
                    source_end, fingerprint_sha256
             FROM render_window_cache_entries WHERE project_id=?1
             ORDER BY deliverable_id, source_start, source_end, fingerprint_sha256
             LIMIT ?2",
        )?;
        let rows = stmt.query_map(
            params![project_id.to_string(), (MAX_INDEXED_ENTRIES + 1) as i64],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, i64>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, String>(5)?,
                ))
            },
        )?;
        let mut entries = Vec::new();
        for row in rows {
            let (generation, revision, deliverable, start, end, fingerprint) = row?;
            entries.push(IndexedWindow {
                generation: Uuid::parse_str(&generation)
                    .map_err(|_| invalid("invalid registered generation"))?,
                revision: u64::try_from(revision)
                    .map_err(|_| invalid("invalid registered revision"))?,
                deliverable_id: Uuid::parse_str(&deliverable)
                    .map_err(|_| invalid("invalid registered deliverable"))?,
                start: u64::try_from(start)
                    .map_err(|_| invalid("invalid registered frame start"))?,
                end: u64::try_from(end).map_err(|_| invalid("invalid registered frame end"))?,
                fingerprint,
            });
        }
        drop(stmt);
        if entries.len() > MAX_INDEXED_ENTRIES {
            return Err(invalid(
                "registered cache quota violated; refusing partial purge",
            ));
        }
        let mut manifests_removed = 0;
        let mut registrations_removed = 0;
        for entry in &entries {
            let profile = impact
                .profiles
                .iter()
                .find(|p| p.deliverable_id == entry.deliverable_id);
            let stale =
                entry.generation != project.generation || entry.revision != project.revision;
            let unsafe_projection =
                profile.is_none_or(|p| p.is_scoped_selection || p.exceeds_source_duration);
            let dirty = profile.is_some_and(|p| {
                p.source_timeline_windows.iter().any(|window| {
                    overlaps(
                        *window,
                        SourceFrameWindow {
                            start: entry.start,
                            end: entry.end,
                        },
                    )
                })
            });
            if !(stale || unsafe_projection || dirty) {
                continue;
            }
            let stamp = RevisionStamp {
                resource: project.resource_key(),
                generation: entry.generation,
                revision: entry.revision,
            };
            let key = RenderWindowCacheKey {
                project_id,
                expected: stamp,
                deliverable_id: entry.deliverable_id,
                source_window: SourceFrameWindow {
                    start: entry.start,
                    end: entry.end,
                },
                fingerprint_sha256: entry.fingerprint.clone(),
            };
            // Revoke this Store's binding before its SQL row. Other databases
            // and independently adopted generic manifests retain their custody.
            let removed = match proxy::withdraw(
                self,
                &proxy_access,
                &scope(&key),
                &key.fingerprint_sha256,
            )? {
                Some(removed) => removed,
                None => {
                    self.evict_derived_cache_exact(&scope(&key), KIND, &key.fingerprint_sha256)?
                }
            };
            if removed {
                manifests_removed += 1;
            }
            self.conn.execute(
                "DELETE FROM render_window_cache_entries WHERE project_id=?1 AND generation=?2
                 AND revision=?3 AND deliverable_id=?4 AND source_start=?5
                 AND source_end=?6 AND fingerprint_sha256=?7",
                params![
                    project_id.to_string(),
                    entry.generation.to_string(),
                    entry.revision as i64,
                    entry.deliverable_id.to_string(),
                    entry.start as i64,
                    entry.end as i64,
                    entry.fingerprint
                ],
            )?;
            registrations_removed += 1;
        }
        impact.actually_invalidated_caches = registrations_removed != 0;
        impact.technical_acceptance =
            "DERIVED_RENDER_WINDOW_MANIFESTS_PURGED_NATIVE_RENDER_EQUIVALENCE_NOT_RUN".into();
        Ok(RenderWindowPurgeReport {
            impact,
            registered_entries_checked: entries.len(),
            manifests_removed,
            registrations_removed,
            registrations_retained: entries.len() - registrations_removed,
            immutable_blobs_deleted: 0,
            native_render_equivalence_verified: false,
        })
    }
}

/// Bounded, recoverable deletion of derived cache metadata after a project
/// commit. The SQLite cache registration was already revoked transactionally.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenderWindowEvictionDrainReport {
    pub tombstones_selected: usize,
    pub manifests_removed: usize,
    pub tombstones_cleared: usize,
    pub immutable_blobs_deleted: u64,
}

impl Store {
    /// Work on at most 256 pending keys. Idempotent: a missing manifest can
    /// still clear its tombstone; malformed or symlink manifests fail closed.
    pub fn drain_render_window_evictions(
        &self,
        limit: usize,
    ) -> Result<RenderWindowEvictionDrainReport> {
        if limit == 0 || limit > 256 {
            return Err(invalid("eviction batch must be in 1..=256"));
        }
        proxy::validate_store(self)?;
        let proxy_access = proxy::acquire(&self.blob_root, false)?;
        if matches!(proxy_access, proxy::Access::Busy) {
            return Err(invalid(
                "proxy admission is active; eviction drain was deferred",
            ));
        }
        let mut stmt = self.conn.prepare(
            "SELECT project_id,generation,revision,deliverable_id,
                    source_start,source_end,fingerprint_sha256
             FROM render_window_cache_evictions
             ORDER BY project_id,generation,revision,deliverable_id,source_start
             LIMIT ?1",
        )?;
        let rows = stmt.query_map([limit as i64], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, String>(6)?,
            ))
        })?;
        let mut pending = Vec::new();
        for row in rows {
            let (project_id, generation, revision, deliverable_id, start, end, digest) = row?;
            validate_digest(&digest)?;
            let pid =
                Uuid::parse_str(&project_id).map_err(|_| invalid("invalid evicted project ID"))?;
            let generation_id =
                Uuid::parse_str(&generation).map_err(|_| invalid("invalid evicted generation"))?;
            let profile =
                Uuid::parse_str(&deliverable_id).map_err(|_| invalid("invalid evicted profile"))?;
            let revision =
                u64::try_from(revision).map_err(|_| invalid("negative evicted revision"))?;
            let start = u64::try_from(start).map_err(|_| invalid("negative evicted start"))?;
            let end = u64::try_from(end).map_err(|_| invalid("negative evicted end"))?;
            if end <= start || end > 1_080_000 || end - start > MAX_WINDOW_FRAMES {
                return Err(invalid("invalid persisted eviction window"));
            }
            pending.push((pid, generation_id, revision, profile, start, end, digest));
        }
        drop(stmt);
        let mut removed = 0;
        let mut cleared = 0;
        for (project_id, generation, revision, deliverable_id, start, end, digest) in &pending {
            let owner = recorded_scope(
                *project_id,
                *generation,
                *revision,
                *deliverable_id,
                SourceFrameWindow {
                    start: *start,
                    end: *end,
                },
            );
            // Safe without reading project source: the trigger revoked this
            // registration in the same transaction as the revision update.
            // A retained tombstone predates a later valid admission for the
            // same key. The live proxy lock excludes another admission until
            // this observation and tombstone deletion have both finished.
            let registered: bool = self.conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM render_window_cache_entries
                 WHERE project_id=?1 AND generation=?2 AND revision=?3
                   AND deliverable_id=?4 AND source_start=?5 AND source_end=?6
                   AND fingerprint_sha256=?7)",
                params![
                    project_id.to_string(),
                    generation.to_string(),
                    *revision as i64,
                    deliverable_id.to_string(),
                    *start as i64,
                    *end as i64,
                    digest
                ],
                |row| row.get(0),
            )?;
            let revoked = if registered {
                false
            } else {
                match proxy::withdraw(self, &proxy_access, &owner, digest)? {
                    Some(removed) => removed,
                    None => self.evict_derived_cache_exact(&owner, KIND, digest)?,
                }
            };
            if revoked {
                removed += 1;
            }
            self.conn.execute(
                "DELETE FROM render_window_cache_evictions
                 WHERE project_id=?1 AND generation=?2 AND revision=?3
                   AND deliverable_id=?4 AND source_start=?5 AND source_end=?6
                   AND fingerprint_sha256=?7",
                params![
                    project_id.to_string(),
                    generation.to_string(),
                    *revision as i64,
                    deliverable_id.to_string(),
                    *start as i64,
                    *end as i64,
                    digest,
                ],
            )?;
            cleared += 1;
        }
        Ok(RenderWindowEvictionDrainReport {
            tombstones_selected: pending.len(),
            manifests_removed: removed,
            tombstones_cleared: cleared,
            immutable_blobs_deleted: 0,
        })
    }
}

#[cfg(test)]
mod verified_source_tests {
    use super::*;
    use crate::file_import::{AFTER_FIRST_IMPORT_SOURCE_READ, BEFORE_IMPORT_SOURCE_OPEN};
    use motionwright_domain::Change;
    use sha2::{Digest, Sha256};
    use std::{
        cell::Cell,
        collections::BTreeMap,
        fs::{self, OpenOptions},
        io::Write,
        path::PathBuf,
        rc::Rc,
    };

    fn descriptor(bytes: &[u8]) -> BlobDescriptor {
        BlobDescriptor {
            sha256: hex::encode(Sha256::digest(bytes)),
            size_bytes: bytes.len() as u64,
        }
    }

    struct Fixture {
        directory: tempfile::TempDir,
        store: Store,
        key: RenderWindowCacheKey,
        source: PathBuf,
        expected: BlobDescriptor,
    }

    impl Fixture {
        fn new(managed: bool) -> Self {
            let directory = tempfile::tempdir().unwrap();
            if !managed {
                // An existing unadmitted root retains the legacy storage path.
                fs::create_dir(directory.path().join("blobs")).unwrap();
            }
            let mut store = Store::open(directory.path().join("window.sqlite3")).unwrap();
            assert_eq!(
                crate::cas_retention::discover(&store.blob_root)
                    .unwrap()
                    .is_some(),
                managed,
            );
            let initial = store
                .create_named_project("Verified window fixture")
                .unwrap();
            let project = store
                .apply(
                    initial.id,
                    &initial.stamp(),
                    "window-source-scene",
                    &Change::AddScene {
                        name: "Original".into(),
                        objective: "Retain the source clock".into(),
                        duration_seconds: 2,
                    },
                )
                .unwrap()
                .project;
            let key = RenderWindowCacheKey {
                project_id: project.id,
                expected: project.stamp(),
                deliverable_id: project.deliverables[0].id,
                source_window: SourceFrameWindow { start: 0, end: 1 },
                fingerprint_sha256: descriptor(b"window dependencies").sha256,
            };
            let source = directory.path().join("frame.bin");
            fs::write(&source, b"verified frame").unwrap();
            Self {
                directory,
                store,
                key,
                source,
                expected: descriptor(b"verified frame"),
            }
        }

        fn manifest(&self, key: &RenderWindowCacheKey) -> PathBuf {
            self.store
                .derived_cache_manifest_path(
                    &descriptor(scope(key).as_bytes()).sha256,
                    KIND,
                    &key.fingerprint_sha256,
                )
                .unwrap()
        }

        fn assert_unpublished(&self, before: &BTreeMap<String, Vec<Vec<String>>>) {
            assert_eq!(&sql_rows(&self.store), before);
            assert!(
                !self
                    .store
                    .blob_path(&self.expected.sha256)
                    .unwrap()
                    .exists()
            );
            assert!(!self.manifest(&self.key).exists());
            assert!(
                self.store
                    .lookup_render_window_proxy(&self.key)
                    .unwrap()
                    .is_none()
            );
        }

        fn publish_exact(&self) -> DerivedCacheRecord {
            let before = sql_rows(&self.store);
            let record = self
                .store
                .put_render_window_proxy_verified(
                    &self.key,
                    &self.source,
                    &self.expected,
                    self.expected.size_bytes,
                    7,
                )
                .unwrap();
            assert_eq!(record.blob_sha256, self.expected.sha256);
            assert_eq!(record.size_bytes, self.expected.size_bytes);
            let hit = self
                .store
                .lookup_render_window_proxy(&self.key)
                .unwrap()
                .unwrap();
            assert_eq!(hit.record, record);
            assert_eq!(
                fs::read(hit.blob_path).unwrap(),
                fs::read(&self.source).unwrap()
            );
            assert!(self.manifest(&self.key).is_file());
            let mut after = sql_rows(&self.store);
            let mut before = before;
            assert_eq!(
                after.remove("render_window_cache_entries").unwrap().len(),
                1
            );
            before.remove("render_window_cache_entries");
            assert_eq!(
                after, before,
                "cache admission must not advance project history"
            );
            record
        }
    }

    fn sql_rows(store: &Store) -> BTreeMap<String, Vec<Vec<String>>> {
        let names = {
            let mut statement = store
                .conn
                .prepare(
                    "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
                )
                .unwrap();
            statement
                .query_map([], |row| row.get::<_, String>(0))
                .unwrap()
                .map(|row| row.unwrap())
                .collect::<Vec<_>>()
        };
        let mut snapshot = BTreeMap::new();
        for name in names {
            let query = format!("SELECT * FROM \"{}\"", name.replace('"', "\"\""));
            let mut statement = store.conn.prepare(&query).unwrap();
            let columns = statement.column_count();
            let mut rows = statement
                .query_map([], |row| {
                    (0..columns)
                        .map(|column| {
                            row.get::<_, rusqlite::types::Value>(column)
                                .map(|value| format!("{value:?}"))
                        })
                        .collect::<rusqlite::Result<Vec<_>>>()
                })
                .unwrap()
                .map(|row| row.unwrap())
                .collect::<Vec<_>>();
            rows.sort();
            snapshot.insert(name, rows);
        }
        snapshot
    }

    struct SourceHookGuard;

    impl Drop for SourceHookGuard {
        fn drop(&mut self) {
            BEFORE_IMPORT_SOURCE_OPEN.with(|slot| {
                let _ = slot.borrow_mut().take();
            });
            AFTER_FIRST_IMPORT_SOURCE_READ.with(|slot| {
                let _ = slot.borrow_mut().take();
            });
        }
    }

    fn count_source_opens() -> (SourceHookGuard, Rc<Cell<usize>>) {
        let calls = Rc::new(Cell::new(0));
        let observed = Rc::clone(&calls);
        BEFORE_IMPORT_SOURCE_OPEN.with(|slot| {
            let mut slot = slot.borrow_mut();
            assert!(slot.is_none());
            *slot = Some(Box::new(move |_| observed.set(observed.get() + 1)));
        });
        (SourceHookGuard, calls)
    }

    #[test]
    fn verified_window_wrong_sha_rejects_before_publication_and_allows_same_key() {
        for managed in [false, true] {
            let fixture = Fixture::new(managed);
            let before = sql_rows(&fixture.store);
            let wrong = BlobDescriptor {
                sha256: "0".repeat(64),
                size_bytes: fixture.expected.size_bytes,
            };
            let result = fixture.store.put_render_window_proxy_verified(
                &fixture.key,
                &fixture.source,
                &wrong,
                fixture.expected.size_bytes,
                1,
            );
            assert!(matches!(result, Err(StorageError::InvalidDerivedCache(_))));
            fixture.assert_unpublished(&before);
            assert_eq!(fs::read(&fixture.source).unwrap(), b"verified frame");
            fixture.publish_exact();
        }
    }

    #[test]
    fn verified_window_wrong_size_rejects_before_publication_and_allows_same_key() {
        for managed in [false, true] {
            let fixture = Fixture::new(managed);
            let before = sql_rows(&fixture.store);
            let wrong = BlobDescriptor {
                sha256: fixture.expected.sha256.clone(),
                size_bytes: fixture.expected.size_bytes + 1,
            };
            let result = fixture.store.put_render_window_proxy_verified(
                &fixture.key,
                &fixture.source,
                &wrong,
                wrong.size_bytes,
                1,
            );
            assert!(matches!(result, Err(StorageError::InvalidDerivedCache(_))));
            fixture.assert_unpublished(&before);
            fixture.publish_exact();
        }
    }

    #[test]
    fn verified_window_initial_excess_is_rejected_before_open_and_allows_same_key() {
        for managed in [false, true] {
            let mut fixture = Fixture::new(managed);
            fs::write(&fixture.source, b"abcde").unwrap();
            fixture.expected = descriptor(b"abcd");
            let before = sql_rows(&fixture.store);
            let (guard, calls) = count_source_opens();
            let result = fixture.store.put_render_window_proxy_verified(
                &fixture.key,
                &fixture.source,
                &fixture.expected,
                4,
                1,
            );
            assert!(matches!(
                result,
                Err(StorageError::BlobTooLarge { size: 5, limit: 4 })
            ));
            assert_eq!(calls.get(), 0);
            drop(guard);
            fixture.assert_unpublished(&before);
            assert!(
                !fixture
                    .store
                    .blob_path(&descriptor(b"abcde").sha256)
                    .unwrap()
                    .exists()
            );
            fs::write(&fixture.source, b"abcd").unwrap();
            fixture.publish_exact();
        }
    }

    #[test]
    fn verified_window_growth_is_bounded_in_the_same_capture_and_allows_same_key() {
        for managed in [false, true] {
            let mut fixture = Fixture::new(managed);
            fs::write(&fixture.source, b"abcd").unwrap();
            fixture.expected = descriptor(b"abcd");
            let before = sql_rows(&fixture.store);
            let calls = Rc::new(Cell::new(0));
            let observed = Rc::clone(&calls);
            AFTER_FIRST_IMPORT_SOURCE_READ.with(|slot| {
                let mut slot = slot.borrow_mut();
                assert!(slot.is_none());
                *slot = Some(Box::new(move |source| {
                    observed.set(observed.get() + 1);
                    OpenOptions::new()
                        .append(true)
                        .open(source)
                        .unwrap()
                        .write_all(b"e")
                        .unwrap();
                }));
            });
            let guard = SourceHookGuard;
            let result = fixture.store.put_render_window_proxy_verified(
                &fixture.key,
                &fixture.source,
                &fixture.expected,
                4,
                1,
            );
            assert!(matches!(
                result,
                Err(StorageError::BlobTooLarge { size: 5, limit: 4 })
            ));
            assert_eq!(calls.get(), 1);
            assert_eq!(fs::read(&fixture.source).unwrap(), b"abcde");
            drop(guard);
            fixture.assert_unpublished(&before);
            assert!(
                !fixture
                    .store
                    .blob_path(&descriptor(b"abcde").sha256)
                    .unwrap()
                    .exists()
            );
            fs::write(&fixture.source, b"abcd").unwrap();
            fixture.publish_exact();
        }
    }

    #[test]
    fn verified_window_exact_budget_retains_first_record_and_ordinary_wrapper() {
        for managed in [false, true] {
            let fixture = Fixture::new(managed);
            let first = fixture.publish_exact();
            let before = sql_rows(&fixture.store);
            let manifest = fs::read(fixture.manifest(&fixture.key)).unwrap();
            let wrong = BlobDescriptor {
                sha256: "0".repeat(64),
                size_bytes: fixture.expected.size_bytes,
            };
            assert!(matches!(
                fixture.store.put_render_window_proxy_verified(
                    &fixture.key,
                    &fixture.source,
                    &wrong,
                    fixture.expected.size_bytes,
                    999,
                ),
                Err(StorageError::InvalidDerivedCache(_))
            ));
            assert_eq!(sql_rows(&fixture.store), before);
            assert_eq!(fs::read(fixture.manifest(&fixture.key)).unwrap(), manifest);
            let replay = fixture
                .store
                .put_render_window_proxy(&fixture.key, &fixture.source, 999)
                .unwrap();
            assert_eq!(replay, first);
            assert_eq!(sql_rows(&fixture.store), before);
            assert_eq!(fs::read(fixture.manifest(&fixture.key)).unwrap(), manifest);
        }
    }

    #[test]
    fn verified_window_rejection_preserves_unrelated_eligible_manifest_and_live_capture() {
        let fixture = Fixture::new(true);
        let unrelated_source = fixture.directory.path().join("unrelated.bin");
        fs::write(&unrelated_source, b"unrelated retained bytes").unwrap();
        let mut unrelated_key = fixture.key.clone();
        unrelated_key.fingerprint_sha256 = descriptor(b"unrelated dependencies").sha256;
        let unrelated = fixture
            .store
            .put_render_window_proxy(&unrelated_key, &unrelated_source, 1)
            .unwrap();
        let unrelated_manifest = fixture.manifest(&unrelated_key);
        let manifest_before = fs::read(&unrelated_manifest).unwrap();
        let blob_path = fixture.store.blob_path(&unrelated.blob_sha256).unwrap();
        let blob_before = fs::read(&blob_path).unwrap();
        // Simulate a lost registration only in this fixture. The real proxy
        // binding remains eligible for the existing Store maintenance path.
        assert_eq!(
            fixture
                .store
                .conn
                .execute(
                    "DELETE FROM render_window_cache_entries WHERE fingerprint_sha256=?1",
                    [&unrelated_key.fingerprint_sha256],
                )
                .unwrap(),
            1,
        );
        let held = fixture.store.stage_file_import(&unrelated_source).unwrap();
        let held_path = held.path().to_path_buf();
        let held_before = fs::read(&held_path).unwrap();
        let before = sql_rows(&fixture.store);
        let wrong = BlobDescriptor {
            sha256: "0".repeat(64),
            size_bytes: fixture.expected.size_bytes,
        };
        assert!(matches!(
            fixture.store.put_render_window_proxy_verified(
                &fixture.key,
                &fixture.source,
                &wrong,
                fixture.expected.size_bytes,
                1,
            ),
            Err(StorageError::InvalidDerivedCache(_))
        ));
        fixture.assert_unpublished(&before);
        assert_eq!(fs::read(&unrelated_manifest).unwrap(), manifest_before);
        assert_eq!(fs::read(&blob_path).unwrap(), blob_before);
        assert_eq!(fs::read(&held_path).unwrap(), held_before);
        fixture.publish_exact();
        // Positive control: normal successful admission really does reconcile
        // that unrelated binding. The rejected path must not do this earlier.
        assert!(!unrelated_manifest.exists());
        assert_eq!(fs::read(&held_path).unwrap(), held_before);
        drop(held);
    }

    #[test]
    fn verified_window_keeps_generation_revision_and_source_range_guards_before_io() {
        let fixture = Fixture::new(true);
        let before = sql_rows(&fixture.store);
        let missing = fixture.directory.path().join("not-created.bin");
        let (guard, calls) = count_source_opens();
        let mut wrong_generation = fixture.key.clone();
        wrong_generation.expected.generation = Uuid::new_v4();
        assert!(matches!(
            fixture.store.put_render_window_proxy_verified(
                &wrong_generation,
                &missing,
                &fixture.expected,
                fixture.expected.size_bytes,
                1,
            ),
            Err(StorageError::GenerationConflict)
        ));
        let mut wrong_revision = fixture.key.clone();
        wrong_revision.expected.revision += 1;
        assert!(matches!(
            fixture.store.put_render_window_proxy_verified(
                &wrong_revision,
                &missing,
                &fixture.expected,
                fixture.expected.size_bytes,
                1,
            ),
            Err(StorageError::Conflict { .. })
        ));
        let mut wrong_window = fixture.key.clone();
        wrong_window.source_window = SourceFrameWindow { start: 0, end: 0 };
        assert!(matches!(
            fixture.store.put_render_window_proxy_verified(
                &wrong_window,
                &missing,
                &fixture.expected,
                fixture.expected.size_bytes,
                1,
            ),
            Err(StorageError::InvalidDerivedCache(_))
        ));
        assert_eq!(calls.get(), 0);
        assert!(!missing.exists());
        drop(guard);
        fixture.assert_unpublished(&before);
    }
}
