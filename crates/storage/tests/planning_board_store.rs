use motionwright_domain::{
    BoardArrow, BoardArrowKind, BoardItem, BoardItemKind, BoardLayoutMode, BoardOp, BoardRect,
    BoardStructuredView, DomainError, PlanningBoard, PlanningBoardApplyRequest, Project,
};
use motionwright_storage::{
    PROJECT_BACKUP_FORMAT_VERSION, ProjectBackup, STORAGE_SCHEMA_VERSION, StorageError, Store,
    StoreReader,
};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::path::Path;
use uuid::Uuid;

fn frame(seq: u64, x: f64) -> BoardItem {
    BoardItem {
        id: Uuid::new_v4(),
        kind: BoardItemKind::SceneFrame,
        rect: BoardRect {
            x,
            y: 0.0,
            w: 640.0,
            h: 420.0,
        },
        z: 0,
        parent: None,
        text: format!("Frame {seq}"),
        detail: String::new(),
        asset_id: None,
        scene_id: None,
        shape: None,
        tone: 0,
        seq,
        order: None,
        text_size: None,
        made_by: None,
    }
}

fn note_in(parent: &BoardItem, seq: u64) -> BoardItem {
    BoardItem {
        id: Uuid::new_v4(),
        kind: BoardItemKind::Note,
        rect: BoardRect {
            x: parent.rect.x + 24.0,
            y: 64.0,
            w: 200.0,
            h: 200.0,
        },
        z: 1,
        parent: Some(parent.id),
        text: "Slow push in".into(),
        detail: String::new(),
        asset_id: None,
        scene_id: None,
        shape: None,
        tone: 2,
        seq,
        order: None,
        text_size: None,
        made_by: None,
    }
}

fn request(board: &PlanningBoard, ops: Vec<BoardOp>) -> PlanningBoardApplyRequest {
    PlanningBoardApplyRequest {
        project_id: board.project_id,
        expected_board_revision: board.board_revision,
        ops,
    }
}

/// Two linked frames and a note inside the first.
fn sketch(store: &mut Store, project: &Project) -> PlanningBoard {
    let board = store.planning_board(project.id).unwrap();
    let a = frame(1, 0.0);
    let b = frame(2, 736.0);
    let note = note_in(&a, 3);
    let arrow = BoardArrow {
        id: Uuid::new_v4(),
        from: a.id,
        to: b.id,
        kind: BoardArrowKind::Then,
        label: "Match cut".into(),
        bend: None,
    };
    store
        .apply_planning_board(&request(
            &board,
            vec![
                BoardOp::PutItem { item: a },
                BoardOp::PutItem { item: b },
                BoardOp::PutItem { item: note },
                BoardOp::PutArrow { arrow },
                BoardOp::SetLayout {
                    layout_mode: BoardLayoutMode::Structured,
                    structured_view: BoardStructuredView::AllMedia,
                },
            ],
        ))
        .unwrap()
}

fn open_with_project(dir: &Path) -> (Store, Project) {
    let mut store = Store::open(dir.join("state.sqlite3")).unwrap();
    let project = store.create_named_project("Planning board").unwrap();
    (store, project)
}

fn v1_digest(backup: &ProjectBackup) -> String {
    hex::encode(Sha256::digest(
        serde_json::to_vec(&(
            backup.format_version,
            backup.source_storage_schema,
            &backup.project,
            &backup.events,
        ))
        .unwrap(),
    ))
}

fn v2_digest(backup: &ProjectBackup) -> String {
    hex::encode(Sha256::digest(
        serde_json::to_vec(&(
            backup.format_version,
            backup.source_storage_schema,
            &backup.project,
            &backup.events,
            backup.planning_board.as_ref().unwrap(),
        ))
        .unwrap(),
    ))
}

#[test]
fn new_projects_read_an_empty_board_and_unknown_projects_are_not_found() {
    let dir = tempfile::tempdir().unwrap();
    let (store, project) = open_with_project(dir.path());
    assert_eq!(STORAGE_SCHEMA_VERSION, 7);
    assert_eq!(
        store.planning_board(project.id).unwrap(),
        PlanningBoard::empty(project.id)
    );
    assert!(matches!(
        store.planning_board(Uuid::new_v4()),
        Err(StorageError::NotFound)
    ));
}

#[test]
fn applying_persists_the_board_without_touching_the_project() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, project) = open_with_project(dir.path());
    let before = store.export_project(project.id).unwrap();
    let board = sketch(&mut store, &project);
    assert_eq!(board.board_revision, 1);
    assert_eq!(board.next_seq, 4);
    assert_eq!(store.planning_board(project.id).unwrap(), board);
    assert_eq!(store.load_project(project.id).unwrap(), project);
    let after = store.export_project(project.id).unwrap();
    assert_eq!(after.project, before.project);
    assert_eq!(after.events, before.events);
    drop(store);
    let reopened = Store::open(dir.path().join("state.sqlite3")).unwrap();
    assert_eq!(reopened.planning_board(project.id).unwrap(), board);
}

#[test]
fn stale_revision_is_a_board_conflict_and_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, project) = open_with_project(dir.path());
    let empty = store.planning_board(project.id).unwrap();
    let board = sketch(&mut store, &project);
    // A second editor still holds revision 0.
    let error = store
        .apply_planning_board(&request(
            &empty,
            vec![BoardOp::PutItem {
                item: frame(1, 2000.0),
            }],
        ))
        .unwrap_err();
    assert!(matches!(
        error,
        StorageError::BoardConflict {
            expected: 0,
            actual: 1
        }
    ));
    assert!(error.to_string().starts_with("Board changed elsewhere"));
    assert_eq!(store.planning_board(project.id).unwrap(), board);

    // An invalid edit is rejected whole and is not a conflict.
    let error = store
        .apply_planning_board(&request(
            &board,
            vec![
                BoardOp::SetLayout {
                    layout_mode: BoardLayoutMode::Freeform,
                    structured_view: BoardStructuredView::ByKind,
                },
                BoardOp::RemoveItem { id: Uuid::new_v4() },
            ],
        ))
        .unwrap_err();
    assert!(matches!(
        error,
        StorageError::Domain(DomainError::Invalid(_))
    ));
    assert_eq!(store.planning_board(project.id).unwrap(), board);

    // A request for an unknown project is not found.
    let mut foreign = request(&PlanningBoard::empty(Uuid::new_v4()), vec![]);
    foreign.ops.push(BoardOp::SetLayout {
        layout_mode: BoardLayoutMode::Freeform,
        structured_view: BoardStructuredView::ByKind,
    });
    assert!(matches!(
        store.apply_planning_board(&foreign),
        Err(StorageError::NotFound)
    ));
}

#[test]
fn frame_removal_cascades_inside_the_store() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, project) = open_with_project(dir.path());
    let board = sketch(&mut store, &project);
    let first = board.items[0].id;
    let next = store
        .apply_planning_board(&request(&board, vec![BoardOp::RemoveItem { id: first }]))
        .unwrap();
    assert!(next.arrows.is_empty());
    assert!(next.items.iter().all(|item| item.parent.is_none()));
    assert_eq!(store.planning_board(project.id).unwrap(), next);
}

#[test]
fn a_v6_store_migrates_and_its_projects_start_with_empty_boards() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("state.sqlite3");
    let (store, project) = open_with_project(dir.path());
    drop(store);
    {
        // Reconstruct the v6 layout: the same store without the board table.
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("DROP TABLE planning_boards; PRAGMA user_version=6;")
            .unwrap();
    }
    let mut store = Store::open(&path).unwrap();
    let conn = Connection::open(&path).unwrap();
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))
            .unwrap(),
        7
    );
    assert_eq!(
        store.planning_board(project.id).unwrap(),
        PlanningBoard::empty(project.id)
    );
    assert_eq!(store.load_project(project.id).unwrap(), project);
    let board = sketch(&mut store, &project);
    assert_eq!(store.planning_board(project.id).unwrap(), board);
}

#[test]
fn a_v6_store_with_a_foreign_board_table_is_rejected() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("state.sqlite3");
    drop(open_with_project(dir.path()).0);
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch(
            "DROP TABLE planning_boards;
             CREATE TABLE planning_boards(project_id TEXT PRIMARY KEY, blob BLOB);
             PRAGMA user_version=6;",
        )
        .unwrap();
    }
    assert!(matches!(
        Store::open(&path),
        Err(StorageError::InvalidBackup(_))
    ));
    // A v7 store missing the table is incomplete, not silently repaired.
    {
        let conn = Connection::open(&path).unwrap();
        conn.execute_batch("DROP TABLE planning_boards; PRAGMA user_version=7;")
            .unwrap();
    }
    assert!(matches!(
        Store::open(&path),
        Err(StorageError::InvalidBackup(_))
    ));
}

#[test]
fn a_v7_store_opens_read_only_with_its_board() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("state.sqlite3");
    let (mut store, project) = open_with_project(dir.path());
    let board = sketch(&mut store, &project);
    let untouched = store.create_named_project("No board").unwrap();
    store.prepare_read_only_handoff().unwrap();
    drop(store);
    let reader = StoreReader::open(&path).unwrap();
    assert_eq!(reader.project(project.id).unwrap(), project);
    assert_eq!(reader.project(untouched.id).unwrap(), untouched);
    drop(reader);
    // The read-only open left the board exactly as committed.
    let store = Store::open(&path).unwrap();
    assert_eq!(store.planning_board(project.id).unwrap(), board);
    assert_eq!(
        store.planning_board(untouched.id).unwrap(),
        PlanningBoard::empty(untouched.id)
    );
}

#[test]
fn backups_carry_the_board_and_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, project) = open_with_project(dir.path());
    let board = sketch(&mut store, &project);
    let backup = store.export_project(project.id).unwrap();
    assert_eq!(backup.format_version, PROJECT_BACKUP_FORMAT_VERSION);
    assert_eq!(backup.format_version, 2);
    assert_eq!(backup.planning_board.as_ref(), Some(&board));
    assert_eq!(backup.payload_sha256, v2_digest(&backup));

    let encoded = serde_json::to_vec(&backup).unwrap();
    let decoded: ProjectBackup = serde_json::from_slice(&encoded).unwrap();
    assert_eq!(decoded, backup);

    let other = tempfile::tempdir().unwrap();
    let mut destination = Store::open(other.path().join("state.sqlite3")).unwrap();
    destination.inspect_import(&decoded).unwrap();
    destination.import_project(&decoded).unwrap();
    assert_eq!(destination.planning_board(project.id).unwrap(), board);
    // The imported board keeps its revision, so edits continue from it.
    let next = destination
        .apply_planning_board(&request(
            &board,
            vec![BoardOp::SetLayout {
                layout_mode: BoardLayoutMode::Freeform,
                structured_view: BoardStructuredView::ByScene,
            }],
        ))
        .unwrap();
    assert_eq!(next.board_revision, 2);
}

#[test]
fn the_backup_digest_covers_the_board() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, project) = open_with_project(dir.path());
    sketch(&mut store, &project);
    let backup = store.export_project(project.id).unwrap();
    let other = tempfile::tempdir().unwrap();
    let mut destination = Store::open(other.path().join("state.sqlite3")).unwrap();

    let mut tampered = backup.clone();
    tampered.planning_board.as_mut().unwrap().items[0].text = "Changed".into();
    assert!(matches!(
        destination.import_project(&tampered),
        Err(StorageError::InvalidBackup(_))
    ));

    let mut missing = backup.clone();
    missing.planning_board = None;
    assert!(matches!(
        destination.import_project(&missing),
        Err(StorageError::InvalidBackup(_))
    ));

    let mut foreign = backup.clone();
    foreign.planning_board.as_mut().unwrap().project_id = Uuid::new_v4();
    foreign.payload_sha256 = v2_digest(&foreign);
    assert!(matches!(
        destination.import_project(&foreign),
        Err(StorageError::InvalidBackup(_))
    ));

    let mut invalid = backup.clone();
    invalid.planning_board.as_mut().unwrap().next_seq = 1;
    invalid.payload_sha256 = v2_digest(&invalid);
    assert!(matches!(
        destination.import_project(&invalid),
        Err(StorageError::Domain(DomainError::Invalid(_)))
    ));

    let mut future = backup.clone();
    future.format_version = 3;
    assert!(matches!(
        destination.import_project(&future),
        Err(StorageError::InvalidBackup(_))
    ));
    assert!(matches!(
        destination.load_project(project.id),
        Err(StorageError::NotFound)
    ));
}

#[test]
fn format_1_backups_import_with_an_empty_board() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, project) = open_with_project(dir.path());
    let mut backup = store.export_project(project.id).unwrap();
    backup.format_version = 1;
    backup.planning_board = None;
    backup.payload_sha256 = v1_digest(&backup);
    let encoded = serde_json::to_value(&backup).unwrap();
    assert!(encoded.get("planning_board").is_none());
    let decoded: ProjectBackup = serde_json::from_value(encoded).unwrap();

    let other = tempfile::tempdir().unwrap();
    let mut destination = Store::open(other.path().join("state.sqlite3")).unwrap();
    destination.import_project(&decoded).unwrap();
    assert_eq!(
        destination.planning_board(project.id).unwrap(),
        PlanningBoard::empty(project.id)
    );

    // A format 1 backup cannot smuggle a board outside its digest.
    let mut smuggled = decoded.clone();
    smuggled.project.id = Uuid::new_v4();
    let mut board = PlanningBoard::empty(smuggled.project.id);
    board.board_revision = 5;
    smuggled.planning_board = Some(board);
    let third = tempfile::tempdir().unwrap();
    let mut destination = Store::open(third.path().join("state.sqlite3")).unwrap();
    assert!(matches!(
        destination.import_project(&smuggled),
        Err(StorageError::InvalidBackup(_))
    ));
}

#[test]
fn bundles_carry_the_board() {
    let dir = tempfile::tempdir().unwrap();
    let (mut store, project) = open_with_project(dir.path());
    let board = sketch(&mut store, &project);
    let bundle = dir.path().join("board.motionwright");
    let manifest = store.export_project_bundle(project.id, &bundle).unwrap();
    assert_eq!(manifest.backup.planning_board.as_ref(), Some(&board));

    let other = tempfile::tempdir().unwrap();
    let mut destination = Store::open(other.path().join("state.sqlite3")).unwrap();
    destination.inspect_project_bundle(&bundle).unwrap();
    destination.import_project_bundle(&bundle).unwrap();
    assert_eq!(destination.planning_board(project.id).unwrap(), board);
}
