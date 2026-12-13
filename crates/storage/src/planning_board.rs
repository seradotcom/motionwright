//! The planning board is stored beside its project, never inside the project
//! document: board edits advance only `board_revision` and leave the project
//! revision, journal and receipts untouched.
use crate::{Result, StorageError, Store};
use motionwright_domain::{
    DomainError, PlanningBoard, PlanningBoardApplyRequest, PlanningBoardError, UtcTimestamp,
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use uuid::Uuid;

pub(crate) const PLANNING_BOARD_SCHEMA_VERSION: u32 = 7;

const SCHEMA: (&str, &str, &str) = (
    "planning_boards",
    "table",
    "CREATE TABLE planning_boards(
       project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
       board_revision INTEGER NOT NULL CHECK(board_revision >= 0),
       document_json TEXT NOT NULL,
       updated_at TEXT NOT NULL
     )",
);

impl From<PlanningBoardError> for StorageError {
    fn from(error: PlanningBoardError) -> Self {
        match error {
            PlanningBoardError::Conflict { expected, actual } => {
                StorageError::BoardConflict { expected, actual }
            }
            PlanningBoardError::Domain(error) => StorageError::Domain(error),
        }
    }
}

pub(crate) fn validate_schema(conn: &Connection, version: u32) -> Result<()> {
    let (name, kind, canonical) = SCHEMA;
    let actual: Vec<(String, Option<String>)> = {
        let mut stmt = conn
            .prepare("SELECT type,sql FROM sqlite_master WHERE name=?1 COLLATE NOCASE LIMIT 2")?;
        stmt.query_map([name], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<rusqlite::Result<_>>()?
    };
    match actual.as_slice() {
        [] if version < PLANNING_BOARD_SCHEMA_VERSION => Ok(()),
        [(observed_kind, Some(sql))]
            if version >= PLANNING_BOARD_SCHEMA_VERSION
                && observed_kind == kind
                && crate::normalized_schema_sql(sql) == crate::normalized_schema_sql(canonical) =>
        {
            Ok(())
        }
        _ => Err(StorageError::InvalidBackup(
            "planning board schema is absent, incompatible or reserved".into(),
        )),
    }
}

/// Called only under the schema IMMEDIATE transaction. A project without a
/// row has the empty board, so no rows are written for existing projects.
pub(crate) fn migrate_schema(conn: &Connection, version: u32) -> Result<()> {
    if version < PLANNING_BOARD_SCHEMA_VERSION {
        validate_schema(conn, version)?;
        conn.execute_batch(SCHEMA.2)?;
    }
    validate_schema(conn, PLANNING_BOARD_SCHEMA_VERSION)
}

/// Test-only reconstruction of a schema-six store from a current one. Only an
/// empty board table may be dropped, so no board content is discarded.
#[cfg(test)]
pub(crate) fn strip_schema_seven_for_predecessor_fixture(conn: &Connection) {
    let version: u32 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(version, PLANNING_BOARD_SCHEMA_VERSION);
    validate_schema(conn, version).unwrap();
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM planning_boards", [], |row| row.get(0))
        .unwrap();
    assert_eq!(count, 0, "fixture cannot discard a planning board");
    conn.execute_batch("DROP TABLE planning_boards; PRAGMA user_version=6;")
        .unwrap();
    validate_schema(conn, 6).unwrap();
}

fn corrupt() -> StorageError {
    DomainError::Invalid("stored planning board differs from its authority columns".into()).into()
}

/// Read one project's board in a single statement, so the project check and
/// the board row come from the same snapshot.
pub(crate) fn load(conn: &Connection, project_id: Uuid) -> Result<PlanningBoard> {
    let row: (Option<i64>, Option<String>) = conn
        .query_row(
            "SELECT b.board_revision,b.document_json FROM projects AS p
             LEFT JOIN planning_boards AS b ON b.project_id=p.id
             WHERE p.id=?1",
            [project_id.to_string()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or(StorageError::NotFound)?;
    let (Some(revision), Some(json)) = row else {
        return Ok(PlanningBoard::empty(project_id));
    };
    let board: PlanningBoard = serde_json::from_str(&json)?;
    board.validate()?;
    if board.project_id != project_id || i64::try_from(board.board_revision).ok() != Some(revision)
    {
        return Err(corrupt());
    }
    Ok(board)
}

/// Write an imported board for a project inserted in the same transaction.
pub(crate) fn insert_imported(conn: &Connection, board: &PlanningBoard) -> Result<()> {
    board.validate()?;
    conn.execute(
        "INSERT INTO planning_boards(project_id,board_revision,document_json,updated_at)
         VALUES(?1,?2,?3,?4)",
        params![
            board.project_id.to_string(),
            i64::try_from(board.board_revision).map_err(|_| corrupt())?,
            serde_json::to_string(board)?,
            UtcTimestamp::now().to_rfc3339(),
        ],
    )?;
    Ok(())
}

impl Store {
    /// The project's planning board, or its empty board if it was never edited.
    pub fn planning_board(&self, project_id: Uuid) -> Result<PlanningBoard> {
        load(&self.conn, project_id)
    }

    /// Apply a board edit atomically. A stale `expected_board_revision` is a
    /// `BoardConflict` and changes nothing; the project itself never changes.
    pub fn apply_planning_board(
        &mut self,
        request: &PlanningBoardApplyRequest,
    ) -> Result<PlanningBoard> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let current = load(&tx, request.project_id)?;
        let next = current.apply(request)?;
        let expected = i64::try_from(request.expected_board_revision).map_err(|_| corrupt())?;
        let written = tx.execute(
            "INSERT INTO planning_boards(project_id,board_revision,document_json,updated_at)
             VALUES(?1,?2,?3,?4)
             ON CONFLICT(project_id) DO UPDATE SET
               board_revision=excluded.board_revision,
               document_json=excluded.document_json,
               updated_at=excluded.updated_at
             WHERE planning_boards.board_revision=?5",
            params![
                next.project_id.to_string(),
                i64::try_from(next.board_revision).map_err(|_| corrupt())?,
                serde_json::to_string(&next)?,
                UtcTimestamp::now().to_rfc3339(),
                expected,
            ],
        )?;
        if written != 1 {
            let actual = load(&tx, request.project_id)?.board_revision;
            return Err(StorageError::BoardConflict {
                expected: request.expected_board_revision,
                actual,
            });
        }
        tx.commit()?;
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::{BoardLayoutMode, BoardOp, BoardStructuredView};

    #[test]
    fn deleting_a_project_deletes_its_board() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = Store::open(directory.path().join("state.sqlite3")).unwrap();
        let project = store.create_named_project("Cascade").unwrap();
        let kept = store.create_named_project("Kept").unwrap();
        for id in [project.id, kept.id] {
            store
                .apply_planning_board(&PlanningBoardApplyRequest {
                    project_id: id,
                    expected_board_revision: 0,
                    ops: vec![BoardOp::SetLayout {
                        layout_mode: BoardLayoutMode::Structured,
                        structured_view: BoardStructuredView::ByKind,
                    }],
                })
                .unwrap();
        }
        let count = |store: &Store| -> i64 {
            store
                .conn
                .query_row("SELECT COUNT(*) FROM planning_boards", [], |row| row.get(0))
                .unwrap()
        };
        assert_eq!(count(&store), 2);
        store
            .conn
            .execute("DELETE FROM projects WHERE id=?1", [project.id.to_string()])
            .unwrap();
        assert_eq!(count(&store), 1);
        assert!(matches!(
            store.planning_board(project.id),
            Err(StorageError::NotFound)
        ));
        assert_eq!(store.planning_board(kept.id).unwrap().board_revision, 1);
    }
}
