use motionwright_domain::*;
use std::collections::BTreeMap;
use uuid::Uuid;

fn project() -> (Project, Uuid) {
    let mut project = Project::new("Launch").unwrap();
    project
        .apply_change(&Change::AddScene {
            name: "Opening".into(),
            objective: String::new(),
            duration_seconds: 4,
        })
        .unwrap();
    let id = project.scenes[0].id;
    project
        .apply_change(&Change::SetSceneStatus {
            scene_id: id,
            status: SceneStatus::Approved,
        })
        .unwrap();
    (project, id)
}

fn control(id: &str, default: &str) -> FreeSceneControl {
    FreeSceneControl {
        id: id.into(),
        label: id.into(),
        part: None,
        value: FreeSceneControlKind::Text,
        default: FreeSceneValue::Text(default.into()),
    }
}

fn source(body: &str, controls: Vec<FreeSceneControl>) -> FreeSceneSource {
    FreeSceneSource {
        engine: FreeSceneEngine::Html,
        entry: "index.html".into(),
        files: vec![FreeSceneFile {
            path: "index.html".into(),
            text: format!("<body>{body}</body>"),
        }],
        assets: Vec::new(),
        parts: Vec::new(),
        controls,
    }
}

fn write(project: &mut Project, scene_id: Uuid, source: FreeSceneSource) -> Result<()> {
    project.apply_change(&Change::SetFreeSceneSource {
        scene_id,
        author: FreeSceneAuthor::Agent,
        note: String::new(),
        source: Box::new(source),
    })
}

fn title() -> FreeSceneTarget {
    FreeSceneTarget::Element {
        selector: "#title".into(),
    }
}

fn adjust(project: &mut Project, scene_id: Uuid, property: &str, value: f64) -> Result<()> {
    project.apply_change(&Change::AdjustFreeScene {
        scene_id,
        set: vec![FreeSceneAdjustment {
            target: title(),
            label: "Title".into(),
            property: property.into(),
            value: FreeSceneValue::Number(value),
        }],
        clear: vec![],
    })
}

fn restore(project: &mut Project, scenes: &[(Uuid, FreeSceneRestorePoint)]) -> Result<()> {
    project.apply_change(&Change::RestoreFreeScenes {
        scenes: scenes
            .iter()
            .map(|(scene_id, to)| FreeSceneRestore {
                scene_id: *scene_id,
                to: *to,
                values: None,
                duration: None,
            })
            .collect(),
    })
}

#[test]
fn new_code_keeps_chosen_values_and_adjustments_made_on_the_picture() {
    let (mut project, scene) = project();
    write(
        &mut project,
        scene,
        source("one", vec![control("title", "Hi"), control("old", "x")]),
    )
    .unwrap();
    for (id, value) in [("title", "Hello"), ("old", "y")] {
        project
            .apply_change(&Change::SetFreeSceneValue {
                scene_id: scene,
                control_id: id.into(),
                value: Some(FreeSceneValue::Text(value.into())),
            })
            .unwrap();
    }
    adjust(&mut project, scene, "x", 40.0).unwrap();
    let next = source("two", vec![control("title", "Welcome")]);
    let lost = project
        .free_scene(scene)
        .unwrap()
        .values_lost_with(&next)
        .iter()
        .map(|control| control.id.clone())
        .collect::<Vec<_>>();
    assert_eq!(lost, ["old"]);
    write(&mut project, scene, next).unwrap();

    let free = project.free_scene(scene).unwrap();
    assert_eq!(free.current.number, 2);
    assert_eq!(free.previous.len(), 1);
    assert_eq!(
        free.resolved_values(),
        BTreeMap::from([("title", &FreeSceneValue::Text("Hello".into()))])
    );
    assert_eq!(free.adjustments.len(), 1);
    assert_eq!(project.scenes[0].renderer, RendererKind::Web);
    assert_eq!(project.scenes[0].status, SceneStatus::Draft);
}

#[test]
fn an_earlier_version_comes_back_as_a_new_one() {
    let (mut project, scene) = project();
    write(&mut project, scene, source("one", vec![])).unwrap();
    write(&mut project, scene, source("two", vec![])).unwrap();
    let version = |number| (scene, FreeSceneRestorePoint::Version { number });
    restore(&mut project, &[version(1)]).unwrap();
    let free = project.free_scene(scene).unwrap();
    assert_eq!(free.current.number, 3);
    assert_eq!(free.current.source, source("one", vec![]));
    assert_eq!(free.previous.len(), 2);
    assert!(restore(&mut project, &[version(9)]).is_err());
}

#[test]
fn old_versions_leave_when_the_history_is_full() {
    let (mut project, scene) = project();
    for index in 0..FREE_SCENE_MAX_VERSIONS + 5 {
        write(&mut project, scene, source(&index.to_string(), vec![])).unwrap();
    }
    let free = project.free_scene(scene).unwrap();
    assert_eq!(free.previous.len(), FREE_SCENE_MAX_VERSIONS);
    assert_eq!(free.previous[0].number, 5);

    let heavy = "x".repeat(FREE_SCENE_MAX_FILE_BYTES - 32);
    for _ in 0..8 {
        write(&mut project, scene, source(&heavy, vec![])).unwrap();
    }
    let free = project.free_scene(scene).unwrap();
    let kept = free
        .previous
        .iter()
        .map(|version| version.source.bytes())
        .sum::<usize>();
    assert!(kept <= FREE_SCENE_MAX_HISTORY_BYTES);
    assert!(!free.previous.is_empty());
}

#[test]
fn adjustments_replace_each_other_and_clear_by_filter() {
    let (mut project, scene) = project();
    write(&mut project, scene, source("one", vec![])).unwrap();
    adjust(&mut project, scene, "x", 1.0).unwrap();
    adjust(&mut project, scene, "x", 2.0).unwrap();
    adjust(&mut project, scene, "css:letter-spacing", 3.0).unwrap();
    assert_eq!(project.free_scene(scene).unwrap().adjustments.len(), 2);
    // Taking something back to where the scene draws it leaves nothing behind.
    adjust(&mut project, scene, "x", 0.0).unwrap();
    let left = &project.free_scene(scene).unwrap().adjustments;
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].property, "css:letter-spacing");
    adjust(&mut project, scene, "y", 8.0).unwrap();
    project
        .apply_change(&Change::AdjustFreeScene {
            scene_id: scene,
            set: vec![],
            clear: vec![FreeSceneAdjustmentKey {
                target: title(),
                property: None,
            }],
        })
        .unwrap();
    assert!(project.free_scene(scene).unwrap().adjustments.is_empty());
}

#[test]
fn refused_edits_leave_the_project_untouched() {
    let (mut project, scene) = project();
    write(&mut project, scene, source("one", vec![control("a", "x")])).unwrap();
    let before = project.clone();

    let mut escaping = source("two", vec![]);
    escaping.files[0].path = "../index.html".into();
    escaping.entry = "../index.html".into();
    let mut reserved = source("two", vec![]);
    reserved.files.push(FreeSceneFile {
        path: format!("{FREE_SCENE_RESERVED_DIRECTORY}/runtime.js"),
        text: String::new(),
    });
    let mut repeated = source("two", vec![]);
    repeated.files.push(FreeSceneFile {
        path: "INDEX.html".into(),
        text: String::new(),
    });
    let mut unknown_asset = source("two", vec![]);
    unknown_asset.assets.push(FreeSceneAsset {
        path: "photo.png".into(),
        asset_id: Uuid::now_v7(),
    });
    let mut wrong_default = source("two", vec![control("a", "x")]);
    wrong_default.controls[0].value = FreeSceneControlKind::Toggle;
    for refused in [escaping, reserved, repeated, unknown_asset, wrong_default] {
        assert!(write(&mut project, scene, refused).is_err());
        assert_eq!(project, before);
    }
    assert!(
        project
            .apply_change(&Change::SetFreeSceneValue {
                scene_id: scene,
                control_id: "a".into(),
                value: Some(FreeSceneValue::Number(3.0)),
            })
            .is_err()
    );
    assert!(adjust(&mut project, scene, "x", f64::NAN).is_err());
    assert_eq!(project, before);
}

#[test]
fn a_file_in_use_and_a_locked_scene_are_protected() {
    let (mut project, scene) = project();
    let asset = Asset {
        id: Uuid::now_v7(),
        name: "photo.png".into(),
        media_type: "image/png".into(),
        content_sha256: Some("a".repeat(64)),
        source_revision: None,
    };
    project
        .apply_change(&Change::AddAsset {
            asset: asset.clone(),
        })
        .unwrap();
    let mut with_photo = source("<img src=media/photo.png>", vec![]);
    with_photo.assets.push(FreeSceneAsset {
        path: "media/photo.png".into(),
        asset_id: asset.id,
    });
    write(&mut project, scene, with_photo).unwrap();
    assert!(
        project
            .apply_change(&Change::RemoveAsset { asset_id: asset.id })
            .is_err()
    );
    assert!(
        project
            .apply_change(&Change::SetSceneRenderer {
                scene_id: scene,
                renderer: RendererKind::MotionCanvas,
            })
            .is_err()
    );
    restore(&mut project, &[(scene, FreeSceneRestorePoint::WithoutCode)]).unwrap();
    assert_eq!(project.scenes[0].renderer, RendererKind::MotionCanvas);
    project
        .apply_change(&Change::RemoveAsset { asset_id: asset.id })
        .unwrap();
}

#[test]
fn projects_without_code_keep_their_saved_form() {
    let (project, _) = project();
    let saved = serde_json::to_string(&project).unwrap();
    assert!(!saved.contains("free_scenes"));
    assert_eq!(serde_json::from_str::<Project>(&saved).unwrap(), project);
}

fn html(text: &str) -> FreeSceneFile {
    FreeSceneFile {
        path: "index.html".into(),
        text: text.into(),
    }
}

fn new_scene(name: &str, after: Option<&str>, seconds: f64) -> FreeSceneEdit {
    FreeSceneEdit {
        scene_id: None,
        version: None,
        new: Some(NewFreeScene {
            name: name.into(),
            objective: String::new(),
            reference: Some(name.to_lowercase()),
            after: after.map(Into::into),
        }),
        seconds: Some(seconds),
        note: "First version".into(),
        code: FreeSceneCodeEdit {
            files: vec![html(&format!("<h1>{name}</h1>"))],
            ..FreeSceneCodeEdit::default()
        },
    }
}

fn edit(project: &mut Project, scenes: Vec<FreeSceneEdit>) -> Result<()> {
    project.apply_change(&Change::EditFreeScenes {
        author: FreeSceneAuthor::Agent,
        scenes,
    })
}

#[test]
fn a_whole_film_arrives_as_one_change() {
    let (mut project, opening) = project();
    let id = opening.to_string();
    edit(
        &mut project,
        vec![
            new_scene("Close", None, 2.5),
            new_scene("Problem", Some(&id), 3.0),
            new_scene("Proof", Some("problem"), 6.25),
            new_scene("Cold open", Some("start"), 1.0),
        ],
    )
    .unwrap();
    let names = project
        .scenes
        .iter()
        .map(|scene| scene.name.as_str())
        .collect::<Vec<_>>();
    assert_eq!(names, ["Cold open", "Opening", "Problem", "Proof", "Close"]);
    let close = project.scenes.last().unwrap();
    assert_eq!(close.duration, RationalTime::new(5, 2).unwrap());
    assert_eq!(close.start, RationalTime::new(57, 4).unwrap());
    assert_eq!(close.renderer, RendererKind::Web);
    assert!(project.free_scene(opening).is_none());
    project.validate().unwrap();
}

#[test]
fn a_correction_keeps_what_it_does_not_mention() {
    let (mut project, scene) = project();
    let mut first = source("<h1 id=title>One</h1>", vec![control("title", "One")]);
    first.files.push(FreeSceneFile {
        path: "style.css".into(),
        text: "h1 { color: red; } p { color: red; }".into(),
    });
    write(&mut project, scene, first).unwrap();
    let correct = |code: FreeSceneCodeEdit| FreeSceneEdit {
        scene_id: Some(scene),
        version: Some(1),
        new: None,
        seconds: None,
        note: "Bigger title".into(),
        code,
    };
    let replace = |path: &str, find: &str, replace: &str| FreeSceneCodeEdit {
        edits: vec![FreeSceneTextEdit {
            path: path.into(),
            find: find.into(),
            replace: replace.into(),
        }],
        ..FreeSceneCodeEdit::default()
    };
    edit(
        &mut project,
        vec![correct(replace(
            "style.css",
            "h1 { color: red;",
            "h1 { color: blue;",
        ))],
    )
    .unwrap();
    let current = &project.free_scene(scene).unwrap().current;
    assert_eq!(current.number, 2);
    assert_eq!(current.note, "Bigger title");
    assert_eq!(
        current.source.files[1].text,
        "h1 { color: blue; } p { color: red; }"
    );
    assert_eq!(current.source.controls.len(), 1);

    let before = project.clone();
    let late = correct(replace("style.css", "blue", "green"));
    let error = edit(&mut project, vec![late]).unwrap_err();
    assert!(
        error.to_string().contains("no longer the version"),
        "{error}"
    );
    let correct = |code| FreeSceneEdit {
        version: Some(2),
        ..correct(code)
    };
    for (refused, why) in [
        (replace("style.css", "color:", "x"), "appears 2 times"),
        (replace("style.css", "nothing", "x"), "appears 0 times"),
        (replace("other.css", "a", "b"), "no file 'other.css'"),
        (
            FreeSceneCodeEdit {
                remove_files: vec!["index.html".into()],
                ..FreeSceneCodeEdit::default()
            },
            "main file",
        ),
        (FreeSceneCodeEdit::default(), "nothing to change"),
    ] {
        let error = edit(&mut project, vec![correct(refused)]).unwrap_err();
        assert!(error.to_string().contains(why), "{error}");
        assert_eq!(project, before);
    }
}

#[test]
fn one_unusable_scene_refuses_the_whole_list() {
    let (mut project, _) = project();
    let before = project.clone();
    let mut empty = new_scene("Empty", None, 2.0);
    empty.code = FreeSceneCodeEdit::default();
    let mut endless = new_scene("Endless", None, 2.0);
    endless.seconds = None;
    for refused in [
        empty,
        endless,
        new_scene("Lost", Some("nowhere"), 2.0),
        new_scene("Instant", None, 0.0),
    ] {
        assert!(edit(&mut project, vec![new_scene("Good", None, 2.0), refused]).is_err());
        assert_eq!(project, before);
    }
    assert!(edit(&mut project, vec![]).is_err());
}

#[test]
fn a_whole_film_written_at_once_can_be_taken_back_at_once() {
    let (mut project, opening) = project();
    write(
        &mut project,
        opening,
        source("one", vec![control("title", "Hi")]),
    )
    .unwrap();
    project
        .apply_change(&Change::SetFreeSceneValue {
            scene_id: opening,
            control_id: "title".into(),
            value: Some(FreeSceneValue::Text("Hello".into())),
        })
        .unwrap();
    let before = project.clone();
    let mut longer = new_scene("Opening", None, 9.0);
    longer.new = None;
    longer.scene_id = Some(opening);
    longer.version = Some(1);
    longer.code.controls = Some(vec![]);
    project
        .apply_change(&Change::EditFreeScenes {
            author: FreeSceneAuthor::Agent,
            scenes: vec![longer, new_scene("Before", Some("start"), 2.0)],
        })
        .unwrap();
    let added = project.scenes[0].id;
    assert_ne!(added, opening);

    let back = Change::RestoreFreeScenes {
        scenes: vec![
            FreeSceneRestore {
                scene_id: opening,
                to: FreeSceneRestorePoint::Version { number: 1 },
                values: Some(before.free_scene(opening).unwrap().values.clone()),
                duration: Some(before.scenes[0].duration),
            },
            FreeSceneRestore {
                scene_id: added,
                to: FreeSceneRestorePoint::WithoutScene,
                values: None,
                duration: None,
            },
        ],
    };
    let written = project.clone();
    project
        .apply_change(&Change::AddMarker {
            at: RationalTime::ZERO,
            label: "Start".into(),
        })
        .unwrap();
    project.apply_change(&back).unwrap();
    assert_eq!(project.scenes, before.scenes);
    let free = project.free_scene(opening).unwrap();
    assert_eq!(
        free.current.source,
        before.free_scene(opening).unwrap().current.source
    );
    assert_eq!(free.values, before.free_scene(opening).unwrap().values);
    assert_eq!(project.production_design.free_scenes.len(), 1);

    // A scene that something else depends on stays, and so does everything else.
    let mut project = written;
    project
        .apply_change(&Change::SetLock {
            resource: format!("scene:{added}"),
            kind: LockKind::Content,
            note: "Approved".into(),
        })
        .unwrap();
    let kept = project.clone();
    assert!(project.apply_change(&back).is_err());
    assert_eq!(project, kept);
}
