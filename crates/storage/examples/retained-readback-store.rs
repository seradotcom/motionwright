//! Restore only an authenticated source blob into a new CAS beside a detached
//! SQLite copy. The caller owns the offline workspace and original admission.

use std::{
    collections::BTreeMap,
    error::Error,
    fs::{self, OpenOptions},
    io::{self, Read},
    path::{Path, PathBuf},
};

use motionwright_storage::{BlobDescriptor, STORAGE_SCHEMA_VERSION, Store};
use rusqlite::{Connection, OpenFlags, types::ValueRef};
use serde::Serialize;
use sha2::{Digest, Sha256};

const MAX_RETAINED_BYTES: u64 = 8 * 1024 * 1024;
const USAGE: &str = "retained-readback-store --database DATABASE --blob SOURCE --blob-sha256 SHA256 --blob-bytes BYTES";

#[derive(Debug, PartialEq, Eq, Serialize)]
struct TableFingerprint {
    rows: u64,
    sha256: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
struct Snapshot {
    schema_version: u32,
    tables: BTreeMap<&'static str, TableFingerprint>,
}

#[derive(Debug, Serialize)]
struct Prepared {
    blob: BlobDescriptor,
    original_rows: Snapshot,
}

fn snapshot(database: &Path) -> Result<Snapshot, Box<dyn Error>> {
    let mut connection = Connection::open_with_flags(
        database,
        OpenFlags::SQLITE_OPEN_READ_ONLY
            | OpenFlags::SQLITE_OPEN_NOFOLLOW
            | OpenFlags::SQLITE_OPEN_PRIVATE_CACHE,
    )?;
    connection.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;")?;
    let read = connection.transaction()?;
    let schema_version = read.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if schema_version != STORAGE_SCHEMA_VERSION
        || read.query_row("PRAGMA quick_check(1)", [], |row| row.get::<_, String>(0))? != "ok"
    {
        return Err("retained SQLite copy failed schema or integrity admission".into());
    }
    let mut tables = BTreeMap::new();
    for (table, sql) in [
        (
            "cas_store_identity",
            "SELECT * FROM cas_store_identity ORDER BY singleton",
        ),
        ("projects", "SELECT * FROM projects ORDER BY id"),
        ("events", "SELECT * FROM events ORDER BY event_id"),
        (
            "production_receipts",
            "SELECT * FROM production_receipts ORDER BY receipt_id",
        ),
        (
            "production_receipt_order",
            "SELECT * FROM production_receipt_order ORDER BY sequence",
        ),
    ] {
        let mut statement = read.prepare(sql)?;
        let columns = statement.column_count();
        let mut cursor = statement.query([])?;
        let mut hash = Sha256::new();
        hash.update((columns as u64).to_le_bytes());
        let mut rows = 0u64;
        while let Some(row) = cursor.next()? {
            rows += 1;
            for index in 0..columns {
                match row.get_ref(index)? {
                    ValueRef::Null => hash.update([0]),
                    ValueRef::Integer(value) => {
                        hash.update([1]);
                        hash.update(value.to_le_bytes());
                    }
                    ValueRef::Real(value) => {
                        hash.update([2]);
                        hash.update(value.to_bits().to_le_bytes());
                    }
                    ValueRef::Text(value) | ValueRef::Blob(value) => {
                        let kind = if matches!(row.get_ref(index)?, ValueRef::Text(_)) {
                            3
                        } else {
                            4
                        };
                        hash.update([kind]);
                        hash.update((value.len() as u64).to_le_bytes());
                        hash.update(value);
                    }
                }
            }
        }
        tables.insert(
            table,
            TableFingerprint {
                rows,
                sha256: hex::encode(hash.finalize()),
            },
        );
    }
    read.commit()?;
    Ok(Snapshot {
        schema_version,
        tables,
    })
}

fn capture_source(source: &Path, expected: &BlobDescriptor) -> Result<Vec<u8>, Box<dyn Error>> {
    if !source.is_absolute()
        || !(1..=MAX_RETAINED_BYTES).contains(&expected.size_bytes)
        || expected.sha256.len() != 64
        || !expected
            .sha256
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err("invalid retained source path, SHA-256 or byte count".into());
    }

    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use rustix::fs::OFlags;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_OPEN_REPARSE_POINT,
        };
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
        if fs::symlink_metadata(source)?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err("retained source must be a plain regular file".into());
        }
    }
    let original = options.open(source)?;
    let metadata = original.metadata()?;
    if !metadata.is_file() || metadata.len() != expected.size_bytes {
        return Err("retained source blob differs from the expected regular file size".into());
    }
    let mut bytes = Vec::with_capacity(expected.size_bytes as usize);
    original
        .take(expected.size_bytes + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 != expected.size_bytes
        || hex::encode(Sha256::digest(&bytes)) != expected.sha256
    {
        return Err("retained source blob differs from its expected digest or length".into());
    }
    Ok(bytes)
}

fn prepare(
    database: &Path,
    source: &Path,
    expected: &BlobDescriptor,
) -> Result<Prepared, Box<dyn Error>> {
    if !database.is_absolute() || !fs::symlink_metadata(database)?.is_file() {
        return Err("an existing detached SQLite copy is required".into());
    }
    let root = database.with_file_name("blobs");
    match fs::symlink_metadata(&root) {
        Ok(_) => return Err("the sibling CAS root already exists".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }

    let original = capture_source(source, expected)?;
    let before = snapshot(database)?;
    let store = Store::open_with_managed_blob_root(database, &root)?;
    let capture = store.stage_file_import_bytes_with_limit(&original, expected.size_bytes)?;
    if capture.descriptor() != expected {
        return Err("canonical CAS staging differs from the retained source".into());
    }
    let blob = store.publish_file_import(&capture)?;
    if blob != *expected || store.verify_blob(&expected.sha256)? != *expected {
        return Err("fresh CAS does not contain the exact retained source".into());
    }
    drop(capture);
    drop(store);
    if snapshot(database)? != before {
        return Err("initializing the fresh CAS changed retained SQLite identity or rows".into());
    }
    Ok(Prepared {
        blob,
        original_rows: before,
    })
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let [
        db_flag,
        database,
        blob_flag,
        blob,
        sha_flag,
        sha,
        length_flag,
        length,
    ] = args.as_slice()
    else {
        return Err(USAGE.into());
    };
    if db_flag != "--database"
        || blob_flag != "--blob"
        || sha_flag != "--blob-sha256"
        || length_flag != "--blob-bytes"
    {
        return Err(USAGE.into());
    }
    let database = PathBuf::from(database);
    let blob = PathBuf::from(blob);
    let expected = BlobDescriptor {
        sha256: sha.to_str().ok_or(USAGE)?.to_owned(),
        size_bytes: length.to_str().ok_or(USAGE)?.parse()?,
    };
    let prepared = prepare(&database, &blob, &expected)?;
    println!("{}", serde_json::to_string(&prepared)?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::Change;
    use motionwright_storage::ProductionReceiptInput;

    struct Fixture {
        _root: tempfile::TempDir,
        database: PathBuf,
        blob: PathBuf,
        descriptor: BlobDescriptor,
        project_id: uuid::Uuid,
    }

    impl Fixture {
        fn new() -> Self {
            let root = tempfile::tempdir_in(env!("CARGO_MANIFEST_DIR")).unwrap();
            let retained = root.path().join("retained");
            let working = root.path().join("working");
            fs::create_dir(&retained).unwrap();
            fs::create_dir(&working).unwrap();
            let original = retained.join("motionwright.sqlite3");
            let database = working.join("motionwright.sqlite3");
            let blob = retained.join("source.bin");
            let bytes = b"retained fixture samples";
            fs::write(&blob, bytes).unwrap();
            let mut store = Store::open(&original).unwrap();
            let project = store.create_named_project("Retained result").unwrap();
            store
                .apply(
                    project.id,
                    &project.stamp(),
                    "fixture-add-scene",
                    &Change::AddScene {
                        name: "Saved scene".into(),
                        objective: String::new(),
                        duration_seconds: 1,
                    },
                )
                .unwrap();
            let project = store.load_project(project.id).unwrap();
            for stage in ["dispatching", "completed"] {
                store
                    .append_production_receipt(ProductionReceiptInput {
                        project_id: project.id,
                        generation: project.generation,
                        revision: project.revision,
                        request_id: "fixture-mux".into(),
                        request_sha256: "a".repeat(64),
                        command: "fixture.media".into(),
                        stage: stage.into(),
                        payload: serde_json::json!({}),
                    })
                    .unwrap();
            }
            drop(store);
            assert!(!original.with_file_name("motionwright.sqlite3-wal").exists());
            fs::copy(&original, &database).unwrap();
            Self {
                _root: root,
                database,
                blob,
                descriptor: BlobDescriptor {
                    sha256: hex::encode(Sha256::digest(bytes)),
                    size_bytes: bytes.len() as u64,
                },
                project_id: project.id,
            }
        }

        fn root(&self) -> PathBuf {
            self.database.with_file_name("blobs")
        }
    }

    #[test]
    fn initializes_a_new_cas_with_the_same_blob_and_original_rows() {
        let fixture = Fixture::new();
        let original = fs::read(&fixture.blob).unwrap();
        let before = snapshot(&fixture.database).unwrap();
        let result = prepare(&fixture.database, &fixture.blob, &fixture.descriptor).unwrap();
        assert_eq!(result.blob, fixture.descriptor);
        assert_eq!(result.original_rows, before);
        assert_eq!(snapshot(&fixture.database).unwrap(), before);
        let store = Store::open_with_managed_blob_root(&fixture.database, fixture.root()).unwrap();
        assert_eq!(
            store
                .read_blob(&fixture.descriptor.sha256, fixture.descriptor.size_bytes)
                .unwrap(),
            original
        );
        assert_eq!(store.load_project(fixture.project_id).unwrap().revision, 1);
        assert_eq!(
            store
                .production_receipts(fixture.project_id, 10)
                .unwrap()
                .len(),
            2
        );
        assert_eq!(fs::read(&fixture.blob).unwrap(), original);
    }

    #[test]
    fn refuses_an_existing_cas_root_before_opening_the_database() {
        let fixture = Fixture::new();
        fs::create_dir(fixture.root()).unwrap();
        let before = fs::read(&fixture.database).unwrap();
        let error = prepare(&fixture.database, &fixture.blob, &fixture.descriptor).unwrap_err();
        assert!(error.to_string().contains("CAS root already exists"));
        assert_eq!(fs::read(&fixture.database).unwrap(), before);
        assert!(fs::read_dir(fixture.root()).unwrap().next().is_none());
    }

    #[test]
    fn refuses_a_changed_source_before_opening_the_database() {
        let fixture = Fixture::new();
        let before = fs::read(&fixture.database).unwrap();
        let counterfeit = "0".repeat(64);
        let wrong = BlobDescriptor {
            sha256: counterfeit,
            ..fixture.descriptor.clone()
        };
        let error = prepare(&fixture.database, &fixture.blob, &wrong).unwrap_err();
        assert!(error.to_string().contains("retained source blob differs"));
        assert_eq!(fs::read(&fixture.database).unwrap(), before);
        assert!(!fixture.root().exists());
    }
}
