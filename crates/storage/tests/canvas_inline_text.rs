use motionwright_domain::{CanvasNode, CanvasTextRun, Change, Project};
use motionwright_storage::Store;
use uuid::Uuid;

#[test]
fn inline_text_survives_sqlite_reopen_and_rejects_a_different_source() {
    let root = tempfile::tempdir().unwrap();
    let database = root.path().join("project.sqlite3");
    let mut project = Project::new("Saved inline formatting").unwrap();
    project
        .apply_change(&Change::AddScene {
            name: "Source".into(),
            objective: "Retain exact authored text runs".into(),
            duration_seconds: 2,
        })
        .unwrap();
    let scene_id = project.scenes[0].id;
    let node_id = Uuid::now_v7();
    let node: CanvasNode = serde_json::from_value(serde_json::json!({
        "id": node_id, "name": "Title", "kind": "text", "parent_id": null,
        "x": 100, "y": 120, "width": 400, "height": 80, "rotation_deg": 0,
        "opacity": 1, "text": "Motionwright"
    }))
    .unwrap();
    project
        .apply_change(&Change::AddCanvasNode {
            scene_id,
            node: node.clone(),
        })
        .unwrap();
    assert!(
        serde_json::to_value(&node.style)
            .unwrap()
            .get("text_runs")
            .is_none()
    );

    let mut store = Store::open(&database).unwrap();
    store.create_project(&project).unwrap();
    let runs = vec![
        CanvasTextRun {
            text: "Motion".into(),
            weight: None,
            color: None,
        },
        CanvasTextRun {
            text: "wright".into(),
            weight: Some(600),
            color: Some("#A1B2C3".into()),
        },
    ];
    let mut style = node.style;
    style.text_runs = runs.clone();
    let saved = store
        .apply(
            project.id,
            &project.stamp(),
            "style-inline",
            &Change::UpdateCanvasStyle {
                scene_id,
                node_id,
                style,
            },
        )
        .unwrap()
        .project;
    drop(store);

    let mut store = Store::open(&database).unwrap();
    assert_eq!(store.load_project(project.id).unwrap(), saved);
    assert_eq!(saved.scenes[0].nodes[0].style.text_runs, runs);
    assert!(
        store
            .apply(
                project.id,
                &saved.stamp(),
                "replace-bound-text",
                &Change::UpdateCanvasText {
                    scene_id,
                    node_id,
                    text: Some("Replacement".into())
                },
            )
            .is_err()
    );
    assert_eq!(store.load_project(project.id).unwrap(), saved);
}
