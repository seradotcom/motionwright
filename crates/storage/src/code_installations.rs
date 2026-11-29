//! Local owner installations are deliberately outside portable Project data.
use crate::{Result, StorageError, Store, load_project_from_row, normalized_schema_sql};
use motionwright_domain::RevisionStamp;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const TABLE: &str = "local_code_installations";
const TABLE_DDL: &str = r#"
CREATE TABLE local_code_installations(
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL,
 generation TEXT NOT NULL,
 method TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version > 0),
 receipt_json BLOB NOT NULL CHECK(length(receipt_json) BETWEEN 1 AND 16384),
 source_json BLOB NOT NULL CHECK(length(source_json) BETWEEN 1 AND 65536),
 result_json BLOB NOT NULL CHECK(length(result_json) BETWEEN 1 AND 16384),
 UNIQUE(project_id,generation,method,version),
 FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
)"#;
const INSERT_FENCE: &str = r#"
CREATE TRIGGER local_code_installations_insert BEFORE INSERT ON local_code_installations
BEGIN
 SELECT RAISE(ABORT,'registered writer required') WHERE motionwright_writer_epoch_guard_v6() IS NOT 6;
END"#;
const DELETE_FENCE: &str = r#"
CREATE TRIGGER local_code_installations_delete BEFORE DELETE ON local_code_installations
BEGIN
 SELECT RAISE(ABORT,'registered writer required') WHERE motionwright_writer_epoch_guard_v6() IS NOT 6;
END"#;
const NO_UPDATE: &str = r#"
CREATE TRIGGER local_code_installations_immutable BEFORE UPDATE ON local_code_installations
BEGIN
 SELECT RAISE(ABORT,'installed code version is immutable');
END"#;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CodeInstallationReceipt {
    pub installation_id: Uuid,
    pub project_id: Uuid,
    pub generation: Uuid,
    pub revision: u64,
    pub plan_id: Uuid,
    pub source_sha256: String,
    pub result_sha256: String,
    pub method: String,
    pub version: u32,
    pub units: String,
    pub coverage: String,
    pub limitations: Vec<String>,
}

pub struct CodeInstallationOriginal {
    pub receipt: CodeInstallationReceipt,
    pub source_json: Vec<u8>,
    pub result_json: Vec<u8>,
}

fn invalid() -> StorageError {
    StorageError::InvalidCodeInstallation
}

fn schema_sql(conn: &Connection, name: &str, kind: &str) -> Result<Option<String>> {
    conn.query_row(
        "SELECT sql FROM sqlite_master WHERE name=?1 AND type=?2 AND tbl_name=?3",
        [name, kind, TABLE],
        |row| row.get(0),
    )
    .optional()
    .map_err(Into::into)
}

fn existing_schema(conn: &Connection) -> Result<bool> {
    let Some(ddl) = schema_sql(conn, TABLE, "table")? else {
        let exists: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name=?1 OR tbl_name=?1)",
            [TABLE],
            |row| row.get(0),
        )?;
        return if exists { Err(invalid()) } else { Ok(false) };
    };
    if normalized_schema_sql(&ddl) != normalized_schema_sql(TABLE_DDL) {
        return Err(invalid());
    }
    let triggers: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE tbl_name=?1 AND type='trigger'",
        [TABLE],
        |row| row.get(0),
    )?;
    if triggers != 3 {
        return Err(invalid());
    }
    for (name, expected) in [
        ("local_code_installations_insert", INSERT_FENCE),
        ("local_code_installations_delete", DELETE_FENCE),
        ("local_code_installations_immutable", NO_UPDATE),
    ] {
        let found = schema_sql(conn, name, "trigger")?.ok_or_else(invalid)?;
        if normalized_schema_sql(&found) != normalized_schema_sql(expected) {
            return Err(invalid());
        }
    }
    Ok(true)
}

fn require_stamp(conn: &Connection, project_id: Uuid, expected: &RevisionStamp) -> Result<()> {
    let actual = load_project_from_row(conn, project_id)?.stamp();
    if actual.resource != expected.resource || actual.generation != expected.generation {
        return Err(StorageError::GenerationConflict);
    }
    if actual.revision != expected.revision {
        return Err(StorageError::Conflict {
            expected: expected.revision,
            actual: actual.revision,
        });
    }
    Ok(())
}

impl Store {
    /// Save a reviewed local version at the exact source revision, once.
    /// A normal Project open, backup or import does not create this table.
    pub fn insert_local_code_installation(
        &mut self,
        expected: &RevisionStamp,
        original: &CodeInstallationOriginal,
    ) -> Result<()> {
        let receipt = &original.receipt;
        if receipt.generation != expected.generation
            || receipt.revision != expected.revision
            || receipt.installation_id.is_nil()
            || receipt.plan_id.is_nil()
        {
            return Err(invalid());
        }
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_stamp(&tx, receipt.project_id, expected)?;
        if !existing_schema(&tx)? {
            tx.execute_batch(TABLE_DDL)?;
            tx.execute_batch(INSERT_FENCE)?;
            tx.execute_batch(DELETE_FENCE)?;
            tx.execute_batch(NO_UPDATE)?;
        }
        let inserted = tx.execute(
            "INSERT INTO local_code_installations
              (id,project_id,generation,method,version,receipt_json,source_json,result_json)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
             ON CONFLICT(project_id,generation,method,version) DO NOTHING",
            params![
                receipt.installation_id.to_string(),
                receipt.project_id.to_string(),
                receipt.generation.to_string(),
                receipt.method,
                receipt.version,
                serde_json::to_vec(receipt)?,
                original.source_json,
                original.result_json,
            ],
        )?;
        if inserted != 1 {
            return Err(StorageError::RequestReuse);
        }
        tx.commit()?;
        Ok(())
    }

    pub fn read_local_code_installation(
        &self,
        project_id: Uuid,
        expected: &RevisionStamp,
        id: Uuid,
    ) -> Result<Option<CodeInstallationOriginal>> {
        let tx = self.conn.unchecked_transaction()?;
        require_stamp(&tx, project_id, expected)?;
        if !existing_schema(&tx)? {
            return Ok(None);
        }
        let result = tx
            .query_row(
                "SELECT method,version,receipt_json,source_json,result_json
             FROM local_code_installations WHERE id=?1 AND project_id=?2 AND generation=?3",
                params![
                    id.to_string(),
                    project_id.to_string(),
                    expected.generation.to_string()
                ],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, u32>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                        row.get::<_, Vec<u8>>(3)?,
                        row.get::<_, Vec<u8>>(4)?,
                    ))
                },
            )
            .optional()?;
        tx.commit()?;
        let Some((method, version, receipt_json, source_json, result_json)) = result else {
            return Ok(None);
        };
        let receipt: CodeInstallationReceipt = serde_json::from_slice(&receipt_json)?;
        if receipt.installation_id != id
            || receipt.project_id != project_id
            || receipt.generation != expected.generation
            || receipt.revision > expected.revision
            || receipt.method != method
            || receipt.version != version
        {
            return Err(invalid());
        }
        Ok(Some(CodeInstallationOriginal {
            receipt,
            source_json,
            result_json,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::Project;

    #[test]
    fn only_the_registered_project_writer_can_remove_a_local_installation() {
        let temporary = tempfile::tempdir().unwrap();
        let path = temporary.path().join("project.sqlite3");
        let mut store = Store::open(&path).unwrap();
        let project = Project::new("Local version writer").unwrap();
        store.create_project(&project).unwrap();
        let installation_id = Uuid::now_v7();
        let original = CodeInstallationOriginal {
            receipt: CodeInstallationReceipt {
                installation_id,
                project_id: project.id,
                generation: project.generation,
                revision: project.revision,
                plan_id: installation_id,
                source_sha256: "a".repeat(64),
                result_sha256: "b".repeat(64),
                method: "Local counts".into(),
                version: 1,
                units: "nodes".into(),
                coverage: "One saved scene".into(),
                limitations: vec!["Counts only.".into()],
            },
            source_json: b"{}".to_vec(),
            result_json: b"{}".to_vec(),
        };
        store
            .insert_local_code_installation(&project.stamp(), &original)
            .unwrap();

        let foreign = Connection::open(&path).unwrap();
        let error = foreign
            .execute(
                "DELETE FROM local_code_installations WHERE id=?1",
                [installation_id.to_string()],
            )
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("motionwright_writer_epoch_guard_v6")
        );
        assert!(
            store
                .read_local_code_installation(project.id, &project.stamp(), installation_id)
                .unwrap()
                .is_some()
        );

        assert_eq!(
            store
                .conn
                .execute("DELETE FROM projects WHERE id=?1", [project.id.to_string()])
                .unwrap(),
            1
        );
        let count: i64 = foreign
            .query_row("SELECT COUNT(*) FROM local_code_installations", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, 0);
    }
}
