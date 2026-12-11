//! The per-project render-window index admits at most 4096 registrations.
//! Admission must hold under concurrent writers on the same database file.
use motionwright_domain::{Change, Project, RevisionStamp, SourceFrameWindow};
use motionwright_storage::{RenderWindowCacheKey, StorageError, Store};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Barrier},
    thread,
};
use tempfile::TempDir;

const MAX_INDEXED_ENTRIES: i64 = 4_096;
const QUOTA_MESSAGE: &str = "indexed project cache quota exceeded";
const RACERS: usize = 4;
const RACE_ITERATIONS: usize = 24;

struct Fixture {
    dir: TempDir,
    database: PathBuf,
    project: Project,
    store: Store,
}

fn fixture(managed: bool) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    if !managed {
        // An existing unadmitted root keeps the legacy storage path, which
        // has no cross-connection proxy admission lock.
        fs::create_dir(dir.path().join("blobs")).unwrap();
    }
    let mut project = Project::new("Render cache quota").unwrap();
    project
        .apply_change(&Change::AddScene {
            name: "Original".into(),
            objective: "Retain the source clock".into(),
            duration_seconds: 2,
        })
        .unwrap();
    let database = dir.path().join("project.sqlite3");
    let mut store = Store::open(&database).unwrap();
    store.create_project(&project).unwrap();
    Fixture {
        dir,
        database,
        project,
        store,
    }
}

fn key(project: &Project, label: &str) -> RenderWindowCacheKey {
    RenderWindowCacheKey {
        project_id: project.id,
        expected: RevisionStamp::from(project),
        deliverable_id: project.deliverables[0].id,
        source_window: SourceFrameWindow { start: 0, end: 1 },
        fingerprint_sha256: hex::encode(Sha256::digest(label.as_bytes())),
    }
}

fn write(dir: &Path, name: &str, data: &[u8]) -> PathBuf {
    let file = dir.join(name);
    fs::write(&file, data).unwrap();
    file
}

fn raw_connection(database: &Path) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open(database).unwrap();
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .unwrap();
    // The fixture writes disposable index rows directly; supply the current
    // schema's per-connection writer marker like a current Store connection.
    conn.create_scalar_function(
        "motionwright_writer_epoch_guard_v6",
        0,
        rusqlite::functions::FunctionFlags::SQLITE_UTF8,
        |_| Ok(6_i64),
    )
    .unwrap();
    conn
}

/// Add `count` live registrations for the current revision. These are
/// metadata rows only; the quota counts registrations, not blobs.
fn fill_index(database: &Path, project: &Project, count: i64) {
    let before = indexed(database, project);
    let mut conn = raw_connection(database);
    let tx = conn.transaction().unwrap();
    {
        let mut insert = tx
            .prepare(
                "INSERT INTO render_window_cache_entries
                 (project_id, generation, revision, deliverable_id,
                  source_start, source_end, fingerprint_sha256)
                 VALUES (?1, ?2, ?3, ?4, 0, 1, ?5)",
            )
            .unwrap();
        for index in 0..count {
            let filler = key(project, &format!("filler-{index}"));
            insert
                .execute(rusqlite::params![
                    filler.project_id.to_string(),
                    filler.expected.generation.to_string(),
                    filler.expected.revision as i64,
                    filler.deliverable_id.to_string(),
                    filler.fingerprint_sha256,
                ])
                .unwrap();
        }
    }
    tx.commit().unwrap();
    assert_eq!(indexed(database, project), before + count);
}

fn indexed(database: &Path, project: &Project) -> i64 {
    raw_connection(database)
        .query_row(
            "SELECT COUNT(*) FROM render_window_cache_entries WHERE project_id=?1",
            [project.id.to_string()],
            |row| row.get(0),
        )
        .unwrap()
}

fn is_quota_error(error: &StorageError) -> bool {
    matches!(error, StorageError::InvalidDerivedCache(message) if message.contains(QUOTA_MESSAGE))
}

#[test]
fn concurrent_connections_cannot_exceed_the_indexed_entry_quota() {
    for iteration in 0..RACE_ITERATIONS {
        let fixture = fixture(false);
        fill_index(&fixture.database, &fixture.project, MAX_INDEXED_ENTRIES - 1);
        let barrier = Arc::new(Barrier::new(RACERS));
        let racers = (0..RACERS)
            .map(|racer| {
                let barrier = Arc::clone(&barrier);
                let database = fixture.database.clone();
                let key = key(&fixture.project, &format!("racer-{iteration}-{racer}"));
                let source = write(
                    fixture.dir.path(),
                    &format!("racer-{racer}.bin"),
                    format!("frame from racer {racer}").as_bytes(),
                );
                thread::spawn(move || {
                    // A separate SQLite connection per racer on the same file.
                    let store = Store::open(&database).unwrap();
                    barrier.wait();
                    store.put_render_window_proxy(&key, &source, 1)
                })
            })
            .collect::<Vec<_>>();
        let outcomes = racers
            .into_iter()
            .map(|racer| racer.join().unwrap())
            .collect::<Vec<_>>();
        let admitted = outcomes.iter().filter(|outcome| outcome.is_ok()).count();
        for outcome in &outcomes {
            if let Err(error) = outcome {
                assert!(
                    is_quota_error(error),
                    "iteration {iteration}: unexpected rejection {error:?}"
                );
            }
        }
        let count = indexed(&fixture.database, &fixture.project);
        assert_eq!(
            (admitted, count),
            (1, MAX_INDEXED_ENTRIES),
            "iteration {iteration}: exactly one racer may take the last slot"
        );
        drop(fixture.store);
    }
}

#[test]
fn replacing_an_indexed_key_at_the_quota_is_admitted() {
    for managed in [false, true] {
        let fixture = fixture(managed);
        let existing = key(&fixture.project, "existing");
        let source = write(fixture.dir.path(), "existing.bin", b"existing frame");
        let first = fixture
            .store
            .put_render_window_proxy(&existing, &source, 1)
            .unwrap();
        fill_index(&fixture.database, &fixture.project, MAX_INDEXED_ENTRIES - 1);
        assert_eq!(
            indexed(&fixture.database, &fixture.project),
            MAX_INDEXED_ENTRIES
        );
        let replay = fixture
            .store
            .put_render_window_proxy(&existing, &source, 2)
            .unwrap();
        assert_eq!(replay.blob_sha256, first.blob_sha256);
        assert!(
            fixture
                .store
                .lookup_render_window_proxy(&existing)
                .unwrap()
                .is_some()
        );
        assert_eq!(
            indexed(&fixture.database, &fixture.project),
            MAX_INDEXED_ENTRIES
        );
    }
}

#[test]
fn a_new_key_at_the_quota_is_rejected_with_the_quota_error() {
    for managed in [false, true] {
        let fixture = fixture(managed);
        fill_index(&fixture.database, &fixture.project, MAX_INDEXED_ENTRIES);
        let fresh = key(&fixture.project, "fresh");
        let source = write(fixture.dir.path(), "fresh.bin", b"fresh frame");
        let error = fixture
            .store
            .put_render_window_proxy(&fresh, &source, 1)
            .unwrap_err();
        assert!(is_quota_error(&error), "unexpected rejection {error:?}");
        assert!(
            fixture
                .store
                .lookup_render_window_proxy(&fresh)
                .unwrap()
                .is_none()
        );
        assert_eq!(
            indexed(&fixture.database, &fixture.project),
            MAX_INDEXED_ENTRIES
        );
    }
}
