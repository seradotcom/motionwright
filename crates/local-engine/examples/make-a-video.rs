//! Prepares the engine the way the application does and makes one short video.
//!
//! make-a-video <folder the application ships> <private folder>
use motionwright_domain::{CanvasNode, Change, CoordinateSpace, NodeStyle, Project};
use motionwright_local_engine::{Home, Shipped, Stage};
use motionwright_native::production::{ProductionClient, ProductionConnection};
use motionwright_web_scene::compile_cut;
use std::{io, path::PathBuf, sync::atomic::AtomicBool, time::Instant};
use uuid::Uuid;

fn film() -> Project {
    let mut project = Project::new("First video").unwrap();
    for name in ["One", "Two"] {
        project
            .apply_change(&Change::AddScene {
                name: name.into(),
                objective: String::new(),
                duration_seconds: 1,
            })
            .unwrap();
    }
    for (scene, fill) in [(0, "#E9A23B"), (1, "#5FB3D4")] {
        let scene_id = project.scenes[scene].id;
        project
            .apply_change(&Change::AddCanvasNode {
                scene_id,
                node: CanvasNode {
                    id: Uuid::now_v7(),
                    name: "Square".into(),
                    kind: "rectangle".into(),
                    parent_id: None,
                    x: 760.0,
                    y: 340.0,
                    width: 400.0,
                    height: 400.0,
                    rotation_deg: 0.0,
                    opacity: 1.0,
                    text: None,
                    coordinate_space: CoordinateSpace::ProjectPixels,
                    z_index: 1,
                    style: NodeStyle {
                        fill: Some(fill.into()),
                        ..NodeStyle::default()
                    },
                    relations: Vec::new(),
                    property_locks: Default::default(),
                    keyframes: Vec::new(),
                },
            })
            .unwrap();
    }
    project
}

#[tokio::main]
async fn main() {
    let mut folders = std::env::args_os().skip(1).map(PathBuf::from);
    let mut next = || folders.next().expect("two folders");
    let shipped = Shipped::in_folder(&next()).expect("what the application ships");
    let home = Home::open(&next()).expect("private folder");
    let began = Instant::now();
    println!(
        "{} bytes to download",
        home.left_to_download(&shipped.pack, &shipped.parts)
    );
    let mut told = None;
    let engine = home
        .install(
            &shipped.pack,
            &shipped.parts,
            &AtomicBool::new(false),
            &mut |now| {
                let tenth = (now.stage, now.done * 10 / now.total.max(1));
                if told.replace(tenth) != Some(tenth) {
                    let doing = match now.stage {
                        Stage::Downloading => "downloading",
                        Stage::Preparing => "preparing",
                    };
                    println!("{doing} {}0%", tenth.1);
                }
            },
        )
        .expect("the engine");
    println!("engine here after {:.1?}", began.elapsed());

    let project = film();
    let began = Instant::now();
    let running = home
        .start(
            &shipped.programs,
            &engine,
            project.id,
            &project.resource_key(),
        )
        .expect("the engine starts");
    println!("engine ready after {:.1?}", began.elapsed());
    let connection = ProductionConnection::load(running.connection()).unwrap();
    let output = connection.output_root.clone();
    let client = ProductionClient::new(connection).unwrap();
    let cut = compile_cut(&project, project.deliverables[0].id).unwrap();
    let video = client
        .make_web_cut(
            &cut,
            |_| Err::<io::Empty, _>(io::ErrorKind::NotFound.into()),
            1,
            |_| {},
            || false,
        )
        .await
        .expect("the video");
    assert_eq!(video.frames, 60);
    assert!(running.is_alive());
    println!(
        "video after {:.1?}: {} ({} bytes)",
        began.elapsed(),
        output.join(&video.path).display(),
        video.bytes
    );
    let closing = Instant::now();
    drop(running);
    println!("engine closed in {:.1?}", closing.elapsed());
}
