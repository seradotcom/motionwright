use motionwright_domain::*;
use uuid::Uuid;

const FIXTURE: &str =
    include_str!("../../../apps/studio/src/board/fixtures/planning-board-v1.json");

fn fixture() -> PlanningBoard {
    serde_json::from_str(FIXTURE).unwrap()
}

fn id(text: &str) -> Uuid {
    Uuid::parse_str(text).unwrap()
}

const FRAME_A: &str = "a1000000-0000-4000-8000-000000000001";
const FRAME_B: &str = "a1000000-0000-4000-8000-000000000002";
const IMAGE: &str = "a1000000-0000-4000-8000-000000000003";
const NOTE: &str = "a1000000-0000-4000-8000-000000000004";
const BEAT: &str = "a1000000-0000-4000-8000-000000000005";
const VIDEO: &str = "a1000000-0000-4000-8000-000000000006";
const SHAPE: &str = "a1000000-0000-4000-8000-000000000007";
const ARROW: &str = "d4000000-0000-4000-8000-000000000001";

fn item_mut<'a>(board: &'a mut PlanningBoard, item: &str) -> &'a mut BoardItem {
    let item = id(item);
    board.items.iter_mut().find(|x| x.id == item).unwrap()
}

fn assert_invalid(board: &PlanningBoard, needle: &str) {
    match board.validate() {
        Err(DomainError::Invalid(message)) => {
            assert!(
                message.starts_with("Planning board: ") && message.contains(needle),
                "{message} should mention {needle}"
            )
        }
        other => panic!("expected invalid board mentioning {needle}, got {other:?}"),
    }
}

fn note(seq: u64) -> BoardItem {
    BoardItem {
        id: Uuid::new_v4(),
        kind: BoardItemKind::Note,
        rect: BoardRect {
            x: 10.0,
            y: 20.0,
            w: 200.0,
            h: 200.0,
        },
        z: 3,
        parent: None,
        text: "New note".into(),
        detail: String::new(),
        asset_id: None,
        scene_id: None,
        shape: None,
        tone: 1,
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

#[test]
fn shared_fixture_parses_validates_and_round_trips() {
    let board = fixture();
    board.validate().unwrap();
    assert_eq!(board.schema, PLANNING_BOARD_SCHEMA);
    assert_eq!(board.board_revision, 3);
    assert_eq!(board.next_seq, 8);
    assert_eq!(board.items.len(), 7);
    assert_eq!(board.arrows.len(), 1);
    assert_eq!(board.structured_view, BoardStructuredView::ByScene);
    let encoded = serde_json::to_value(&board).unwrap();
    let original: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
    // Every field name and string value matches the wire contract exactly.
    assert_eq!(
        encoded.as_object().unwrap().keys().collect::<Vec<_>>(),
        original.as_object().unwrap().keys().collect::<Vec<_>>()
    );
    assert_eq!(encoded["items"][6]["shape"], "ellipse");
    assert_eq!(encoded["items"][0]["kind"], "scene_frame");
    assert_eq!(encoded["layout_mode"], "freeform");
    assert_eq!(encoded["structured_view"], "by_scene");
    let reparsed: PlanningBoard = serde_json::from_value(encoded).unwrap();
    assert_eq!(reparsed, board);
}

#[test]
fn unknown_fields_and_kinds_are_rejected_on_the_wire() {
    let mut value: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
    value["extra"] = serde_json::json!(1);
    assert!(serde_json::from_value::<PlanningBoard>(value).is_err());
    let mut value: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
    value["items"][0]["kind"] = serde_json::json!("sticker");
    assert!(serde_json::from_value::<PlanningBoard>(value).is_err());
    let mut value: serde_json::Value = serde_json::from_str(FIXTURE).unwrap();
    value["items"][0]["rect"]["r"] = serde_json::json!(0);
    assert!(serde_json::from_value::<PlanningBoard>(value).is_err());
    let op = serde_json::json!({"op": "remove_item", "id": FRAME_A, "extra": true});
    assert!(serde_json::from_value::<BoardOp>(op).is_err());
    let op = serde_json::json!({"op": "set_layout", "layout_mode": "structured", "structured_view": "all_media"});
    assert_eq!(
        serde_json::from_value::<BoardOp>(op).unwrap(),
        BoardOp::SetLayout {
            layout_mode: BoardLayoutMode::Structured,
            structured_view: BoardStructuredView::AllMedia
        }
    );
}

#[test]
fn empty_board_is_valid() {
    let project = Uuid::new_v4();
    let board = PlanningBoard::empty(project);
    board.validate().unwrap();
    assert_eq!(board.board_revision, 0);
    assert_eq!(board.next_seq, 1);
    assert_eq!(board.layout_mode, BoardLayoutMode::Freeform);
    assert_eq!(board.structured_view, BoardStructuredView::ByScene);
    assert!(board.items.is_empty() && board.arrows.is_empty());
}

#[test]
fn schema_and_limits_are_enforced() {
    let mut board = fixture();
    board.schema = "motionwright.planning-board/2".into();
    assert_invalid(&board, "schema");

    let mut board = PlanningBoard::empty(Uuid::new_v4());
    board.next_seq = PLANNING_BOARD_MAX_ITEMS as u64 + 2;
    board.items = (1..=PLANNING_BOARD_MAX_ITEMS as u64).map(note).collect();
    board.validate().unwrap();
    board.items.push(note(PLANNING_BOARD_MAX_ITEMS as u64 + 1));
    assert_invalid(&board, "too many items");

    let mut board = fixture();
    let arrow = board.arrows[0].clone();
    board.arrows = (0..=PLANNING_BOARD_MAX_ARROWS)
        .map(|_| BoardArrow {
            id: Uuid::new_v4(),
            ..arrow.clone()
        })
        .collect();
    assert_invalid(&board, "too many arrows");
}

#[test]
fn ids_must_be_unique_across_items_and_arrows() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).id = id(IMAGE);
    assert_invalid(&board, "unique");

    let mut board = fixture();
    board.arrows[0].id = id(SHAPE);
    assert_invalid(&board, "unique");
}

#[test]
fn geometry_is_bounded() {
    for (field, value, needle) in [
        ("x", PLANNING_BOARD_MAX_COORDINATE + 1.0, "position"),
        ("y", -PLANNING_BOARD_MAX_COORDINATE - 1.0, "position"),
        ("x", f64::INFINITY, "position"),
        ("y", f64::NAN, "position"),
        ("w", PLANNING_BOARD_MIN_SIZE - 0.5, "size"),
        ("h", PLANNING_BOARD_MAX_SIZE + 1.0, "size"),
        ("w", f64::NAN, "size"),
    ] {
        let mut board = fixture();
        let rect = &mut item_mut(&mut board, NOTE).rect;
        match field {
            "x" => rect.x = value,
            "y" => rect.y = value,
            "w" => rect.w = value,
            _ => rect.h = value,
        }
        assert_invalid(&board, needle);
    }
    let mut board = fixture();
    let rect = &mut item_mut(&mut board, NOTE).rect;
    rect.x = -PLANNING_BOARD_MAX_COORDINATE;
    rect.w = PLANNING_BOARD_MIN_SIZE;
    rect.h = PLANNING_BOARD_MAX_SIZE;
    board.validate().unwrap();
}

#[test]
fn text_length_counts_characters() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).text = "é".repeat(PLANNING_BOARD_MAX_TEXT_CHARS);
    board.validate().unwrap();
    item_mut(&mut board, NOTE).text.push('a');
    assert_invalid(&board, "too long");

    let mut board = fixture();
    item_mut(&mut board, BEAT).detail = "a".repeat(PLANNING_BOARD_MAX_TEXT_CHARS + 1);
    assert_invalid(&board, "too long");

    let mut board = fixture();
    board.arrows[0].label = "a".repeat(PLANNING_BOARD_MAX_TEXT_CHARS + 1);
    assert_invalid(&board, "too long");
}

#[test]
fn media_cards_and_only_media_cards_link_assets() {
    let mut board = fixture();
    item_mut(&mut board, IMAGE).asset_id = None;
    assert_invalid(&board, "asset");

    let mut board = fixture();
    item_mut(&mut board, NOTE).asset_id = Some(Uuid::new_v4());
    assert_invalid(&board, "asset");

    let mut board = fixture();
    let audio = item_mut(&mut board, VIDEO);
    audio.kind = BoardItemKind::Audio;
    board.validate().unwrap();
}

#[test]
fn only_scene_frames_link_scenes() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).scene_id = Some(Uuid::new_v4());
    assert_invalid(&board, "scene");
}

#[test]
fn shapes_need_a_shape_and_others_have_none() {
    let mut board = fixture();
    item_mut(&mut board, SHAPE).shape = None;
    assert_invalid(&board, "shape");

    let mut board = fixture();
    item_mut(&mut board, NOTE).shape = Some(BoardShape::Rect);
    assert_invalid(&board, "shape");
}

#[test]
fn only_notes_have_a_tone() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).tone = 6;
    assert!(
        board.validate().is_ok(),
        "a note may take any of the seven colours"
    );

    let mut board = fixture();
    item_mut(&mut board, NOTE).tone = 7;
    assert_invalid(&board, "tone");

    let mut board = fixture();
    item_mut(&mut board, BEAT).tone = 1;
    assert_invalid(&board, "tone");
}

#[test]
fn only_beats_have_detail() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).detail = "Objective".into();
    assert_invalid(&board, "detail");
}

#[test]
fn parents_are_existing_scene_frames() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).parent = Some(Uuid::new_v4());
    assert_invalid(&board, "parent");

    let mut board = fixture();
    item_mut(&mut board, NOTE).parent = Some(id(IMAGE));
    assert_invalid(&board, "parent");

    let mut board = fixture();
    item_mut(&mut board, FRAME_B).parent = Some(id(FRAME_A));
    assert_invalid(&board, "scene frames cannot have a parent");
}

#[test]
fn arrows_connect_distinct_scene_frames_once() {
    let mut board = fixture();
    board.arrows[0].to = id(FRAME_A);
    assert_invalid(&board, "arrows connect");

    let mut board = fixture();
    board.arrows[0].to = id(NOTE);
    assert_invalid(&board, "arrows connect");

    let mut board = fixture();
    board.arrows[0].from = Uuid::new_v4();
    assert_invalid(&board, "arrows connect");

    let mut board = fixture();
    let mut duplicate = board.arrows[0].clone();
    duplicate.id = Uuid::new_v4();
    board.arrows.push(duplicate.clone());
    assert_invalid(&board, "one arrow");

    // The reverse direction is a different pair.
    let mut board = fixture();
    std::mem::swap(&mut duplicate.from, &mut duplicate.to);
    board.arrows.push(duplicate);
    board.validate().unwrap();
}

#[test]
fn arrows_without_a_kind_read_as_then() {
    let mut value = serde_json::to_value(fixture()).unwrap();
    value["arrows"][0].as_object_mut().unwrap().remove("kind");
    let board: PlanningBoard = serde_json::from_value(value).unwrap();
    assert_eq!(board.arrows[0].kind, BoardArrowKind::Then);
    board.validate().unwrap();

    let mut value = serde_json::to_value(fixture()).unwrap();
    value["arrows"][0]["kind"] = "sideways".into();
    assert!(serde_json::from_value::<PlanningBoard>(value).is_err());
}

#[test]
fn two_frames_have_one_relation_and_only_then_goes_both_ways() {
    let mut reverse = fixture().arrows[0].clone();
    reverse.id = Uuid::new_v4();
    std::mem::swap(&mut reverse.from, &mut reverse.to);

    for (first, second, ok) in [
        (BoardArrowKind::Then, BoardArrowKind::Then, true),
        (BoardArrowKind::Then, BoardArrowKind::SameScene, false),
        (BoardArrowKind::SameScene, BoardArrowKind::SameScene, false),
        (
            BoardArrowKind::Alternative,
            BoardArrowKind::Alternative,
            false,
        ),
        (BoardArrowKind::Alternative, BoardArrowKind::Then, false),
    ] {
        let mut board = fixture();
        board.arrows[0].kind = first;
        board.arrows.push(BoardArrow {
            kind: second,
            ..reverse.clone()
        });
        if ok {
            board.validate().unwrap();
        } else {
            assert_invalid(&board, "one relation");
        }
    }
}

#[test]
fn parts_of_one_scene_link_at_most_one_project_scene() {
    let mut board = fixture();
    board.arrows[0].kind = BoardArrowKind::SameScene;
    // The fixture links only the first frame.
    board.validate().unwrap();
    item_mut(&mut board, FRAME_B).scene_id = Some(Uuid::new_v4());
    assert_invalid(&board, "two project scenes");

    // A shared project scene, or one linked part, is fine.
    let scene = Uuid::new_v4();
    item_mut(&mut board, FRAME_A).scene_id = Some(scene);
    item_mut(&mut board, FRAME_B).scene_id = Some(scene);
    board.validate().unwrap();
    item_mut(&mut board, FRAME_B).scene_id = None;
    board.validate().unwrap();

    // Alternatives may link different scenes.
    board.arrows[0].kind = BoardArrowKind::Alternative;
    item_mut(&mut board, FRAME_B).scene_id = Some(Uuid::new_v4());
    board.validate().unwrap();
}

#[test]
fn cards_may_carry_an_order_and_frames_may_not() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).order = Some(0);
    board.validate().unwrap();
    let encoded = serde_json::to_value(&board).unwrap();
    assert!(
        encoded["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["order"] == 0)
    );
    // Items without an order leave the field out, so older documents round-trip unchanged.
    assert!(
        encoded["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|item| item.get("order").is_none())
            .count()
            > 1
    );

    item_mut(&mut board, NOTE).order = Some(PLANNING_BOARD_MAX_ITEMS as u32);
    assert_invalid(&board, "an order");
    let mut board = fixture();
    item_mut(&mut board, FRAME_A).order = Some(0);
    assert_invalid(&board, "an order");
}

#[test]
fn sequence_numbers_are_unique_and_below_next_seq() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).seq = 3;
    assert_invalid(&board, "sequence");

    let mut board = fixture();
    board.next_seq = 7;
    assert_invalid(&board, "sequence");
}

#[test]
fn apply_adds_items_and_advances_only_the_board_revision() {
    let board = fixture();
    let added = note(20);
    let next = board
        .apply(&request(
            &board,
            vec![
                BoardOp::PutItem {
                    item: added.clone(),
                },
                BoardOp::SetLayout {
                    layout_mode: BoardLayoutMode::Structured,
                    structured_view: BoardStructuredView::ByKind,
                },
            ],
        ))
        .unwrap();
    assert_eq!(next.board_revision, board.board_revision + 1);
    assert_eq!(next.next_seq, 21);
    assert_eq!(next.items.last(), Some(&added));
    assert_eq!(next.layout_mode, BoardLayoutMode::Structured);
    assert_eq!(next.structured_view, BoardStructuredView::ByKind);
    // The source document is untouched.
    assert_eq!(board, fixture());

    // Replacing an existing item keeps its place and leaves next_seq alone.
    let mut moved = next.items[2].clone();
    moved.rect.x = 99.0;
    let again = next
        .apply(&request(
            &next,
            vec![BoardOp::PutItem {
                item: moved.clone(),
            }],
        ))
        .unwrap();
    assert_eq!(again.items[2], moved);
    assert_eq!(again.next_seq, next.next_seq);
    assert_eq!(again.board_revision, next.board_revision + 1);
}

#[test]
fn new_items_need_a_fresh_sequence_number() {
    let board = fixture();
    let error = board
        .apply(&request(&board, vec![BoardOp::PutItem { item: note(7) }]))
        .unwrap_err();
    assert!(matches!(
        error,
        PlanningBoardError::Domain(DomainError::Invalid(_))
    ));
    // Sequence numbers within one apply chain through next_seq.
    let next = board
        .apply(&request(
            &board,
            vec![
                BoardOp::PutItem { item: note(8) },
                BoardOp::PutItem { item: note(9) },
            ],
        ))
        .unwrap();
    assert_eq!(next.next_seq, 10);
    let error = board
        .apply(&request(
            &board,
            vec![
                BoardOp::PutItem { item: note(9) },
                BoardOp::PutItem { item: note(8) },
            ],
        ))
        .unwrap_err();
    assert!(matches!(error, PlanningBoardError::Domain(_)));
}

#[test]
fn stale_revision_is_a_conflict_and_changes_nothing() {
    let board = fixture();
    let mut stale = request(&board, vec![BoardOp::RemoveItem { id: id(NOTE) }]);
    stale.expected_board_revision = 2;
    let error = board.apply(&stale).unwrap_err();
    assert_eq!(
        error,
        PlanningBoardError::Conflict {
            expected: 2,
            actual: 3
        }
    );
    assert!(error.to_string().starts_with("Board changed elsewhere"));
    assert_eq!(board, fixture());
}

#[test]
fn request_must_target_this_project_and_stay_bounded() {
    let board = fixture();
    let mut foreign = request(&board, vec![BoardOp::RemoveItem { id: id(NOTE) }]);
    foreign.project_id = Uuid::new_v4();
    assert!(matches!(
        board.apply(&foreign),
        Err(PlanningBoardError::Domain(DomainError::Invalid(_)))
    ));

    let layout = BoardOp::SetLayout {
        layout_mode: BoardLayoutMode::Freeform,
        structured_view: BoardStructuredView::ByScene,
    };
    let at_limit = request(
        &board,
        vec![layout.clone(); PLANNING_BOARD_MAX_OPS_PER_APPLY],
    );
    board.apply(&at_limit).unwrap();
    let over = request(&board, vec![layout; PLANNING_BOARD_MAX_OPS_PER_APPLY + 1]);
    assert!(matches!(
        board.apply(&over),
        Err(PlanningBoardError::Domain(DomainError::Invalid(_)))
    ));
    assert!(board.apply(&request(&board, vec![])).is_err());
}

#[test]
fn a_failing_operation_rolls_back_the_whole_apply() {
    let board = fixture();
    let error = board
        .apply(&request(
            &board,
            vec![
                BoardOp::RemoveItem { id: id(NOTE) },
                BoardOp::PutItem { item: note(30) },
                BoardOp::RemoveArrow { id: Uuid::new_v4() },
            ],
        ))
        .unwrap_err();
    assert!(matches!(error, PlanningBoardError::Domain(_)));
    assert_eq!(board, fixture());

    // An invalid intermediate state is fine if the final result validates,
    // but an invalid final state rejects every earlier operation.
    let mut orphan = note(31);
    orphan.parent = Some(id(FRAME_B));
    let error = board
        .apply(&request(
            &board,
            vec![
                BoardOp::PutItem { item: orphan },
                BoardOp::RemoveItem { id: id(FRAME_B) },
                BoardOp::PutArrow {
                    arrow: BoardArrow {
                        id: Uuid::new_v4(),
                        from: id(FRAME_A),
                        to: id(FRAME_B),
                        kind: BoardArrowKind::Then,
                        label: String::new(),
                        bend: None,
                    },
                },
            ],
        ))
        .unwrap_err();
    assert!(matches!(error, PlanningBoardError::Domain(_)));
    assert_eq!(board, fixture());
}

#[test]
fn removing_a_scene_frame_removes_its_arrows_and_releases_children() {
    let board = fixture();
    let next = board
        .apply(&request(
            &board,
            vec![BoardOp::RemoveItem { id: id(FRAME_A) }],
        ))
        .unwrap();
    assert!(next.items.iter().all(|item| item.id != id(FRAME_A)));
    assert!(next.arrows.is_empty());
    for child in [IMAGE, NOTE] {
        let child = next.items.iter().find(|item| item.id == id(child)).unwrap();
        assert_eq!(child.parent, None);
    }
    // Children of other frames keep their parent.
    let beat = next.items.iter().find(|item| item.id == id(BEAT)).unwrap();
    assert_eq!(beat.parent, Some(id(FRAME_B)));
    assert_eq!(next.items.len(), 6);
    assert!(next.arrows.iter().all(|arrow| arrow.id != id(ARROW)));

    // Removing a non-frame item leaves arrows alone.
    let next = board
        .apply(&request(
            &board,
            vec![BoardOp::RemoveItem { id: id(SHAPE) }],
        ))
        .unwrap();
    assert_eq!(next.arrows, board.arrows);
}

#[test]
fn arrows_can_be_replaced_and_removed() {
    let board = fixture();
    let mut arrow = board.arrows[0].clone();
    arrow.label = "Hard cut".into();
    let next = board
        .apply(&request(
            &board,
            vec![BoardOp::PutArrow {
                arrow: arrow.clone(),
            }],
        ))
        .unwrap();
    assert_eq!(next.arrows, vec![arrow]);
    let next = next
        .apply(&request(
            &next,
            vec![BoardOp::RemoveArrow { id: id(ARROW) }],
        ))
        .unwrap();
    assert!(next.arrows.is_empty());
    assert_eq!(next.board_revision, board.board_revision + 2);
}

#[test]
fn only_notes_have_a_text_size() {
    let mut board = fixture();
    item_mut(&mut board, NOTE).text_size = Some(BoardTextSize::Xl);
    assert!(board.validate().is_ok());

    let mut board = fixture();
    item_mut(&mut board, BEAT).text_size = Some(BoardTextSize::S);
    assert_invalid(&board, "text size");
}

#[test]
fn an_arrow_bends_within_bounds_and_old_arrows_have_no_bend() {
    let mut board = fixture();
    board.arrows[0].bend = Some(BoardBend { x: -320, y: 180 });
    assert!(board.validate().is_ok());
    let json = serde_json::to_value(&board).unwrap();
    assert_eq!(json["arrows"][0]["bend"]["x"], -320);

    let mut board = fixture();
    board.arrows[0].bend = Some(BoardBend { x: 0, y: 20_001 });
    assert_invalid(&board, "bends too far");

    let plain = serde_json::to_value(fixture()).unwrap();
    assert!(plain["arrows"][0].get("bend").is_none());
    assert!(plain["items"][0].get("text_size").is_none());
}

#[test]
fn agent_marks_stay_on_drafts_notes_text_and_beats() {
    let board = fixture();
    assert!(board.validate().is_ok());
    let json = serde_json::to_value(&board).unwrap();
    assert_eq!(json["items"][4]["made_by"], "agent");
    assert!(json["items"][0].get("made_by").is_none());

    let mut board = fixture();
    item_mut(&mut board, NOTE).made_by = Some(BoardMadeBy::Agent);
    item_mut(&mut board, FRAME_B).made_by = Some(BoardMadeBy::Agent);
    assert!(board.validate().is_ok());

    let mut board = fixture();
    item_mut(&mut board, FRAME_A).made_by = Some(BoardMadeBy::Agent);
    assert_invalid(&board, "placed by an agent");

    let mut board = fixture();
    item_mut(&mut board, IMAGE).made_by = Some(BoardMadeBy::Agent);
    assert_invalid(&board, "placed by an agent");

    let older = FIXTURE.replace(", \"made_by\": \"agent\"", "");
    let older: PlanningBoard = serde_json::from_str(&older).unwrap();
    assert!(older.items.iter().all(|item| item.made_by.is_none()));
}
