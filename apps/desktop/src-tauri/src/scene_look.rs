//! Takes the pictures an agent asks for, before anything is saved.
//!
//! The scenes run in the render sandbox, like the finished video. The agent
//! gets still pictures and the errors of its own code, and only when the person
//! let this agent see frames.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use motionwright_agent_bridge::look::{
    Look, LookAnswer, LookState, Picture, SceneLook, SceneRef, Shot,
};
use motionwright_domain::{FreeSceneAuthor, Project};
use motionwright_native::production::{ProductionClient, WebCutError, WebStills};
use motionwright_service::StudioService;
use motionwright_web_scene::{Look as Prepared, Moments, compile_look};
use semwright_native_sdk::ErrorCode;
use std::io;
use uuid::Uuid;

pub const NO_ENGINE: &str = "Motionwright has no render engine for this project, so it cannot take pictures. Submit the proposal without looking.";
pub const NOT_ALLOWED: &str = "The person has not let you see frames.";

/// One scene of the question, ready to be drawn.
#[derive(Debug)]
pub struct Subject {
    scene: SceneRef,
    name: String,
    seconds: f64,
    look: Prepared,
}

/// The scenes as the agent's code would leave them. Nothing is saved.
pub fn prepare(
    project: &Project,
    deliverable_id: Uuid,
    look: &Look,
) -> Result<Vec<Subject>, String> {
    if look.project_id != project.id
        || look.generation != project.generation
        || look.branch_id != project.active_branch.to_string()
    {
        return Err("The project changed. Read it again before you look.".into());
    }
    let (next, written) = if look.edits.is_empty() {
        (project.clone(), Vec::new())
    } else {
        project
            .with_free_scene_edits(FreeSceneAuthor::Agent, &look.edits)
            .map_err(|error| format!("The scenes cannot be used: {error}."))?
    };
    look.shots
        .iter()
        .map(|shot| subject(&next, &written, deliverable_id, shot))
        .collect()
}

fn subject(
    project: &Project,
    written: &[Uuid],
    deliverable_id: Uuid,
    shot: &Shot,
) -> Result<Subject, String> {
    let id = match shot.scene {
        SceneRef::Written(index) => written.get(index).copied(),
        SceneRef::Saved(id) => Some(id),
    };
    let scene = id
        .and_then(|id| project.scenes.iter().find(|scene| scene.id == id))
        .ok_or("One of the scenes is no longer in the project.")?;
    let moments = if shot.seconds.is_empty() {
        Moments::Even(shot.count.clamp(1, 4))
    } else {
        Moments::At(&shot.seconds)
    };
    Ok(Subject {
        scene: shot.scene,
        name: scene.name.clone(),
        seconds: scene.duration.num as f64 / scene.duration.den as f64,
        look: compile_look(project, deliverable_id, scene.id, moments)
            .map_err(|error| error.to_string())?,
    })
}

/// Draws every scene of the question, one after another.
pub fn take(
    client: &ProductionClient,
    service: &StudioService,
    subjects: Vec<Subject>,
    cancelled: impl Fn() -> bool,
) -> LookAnswer {
    let mut answer = LookAnswer::state(LookState::Ready);
    for subject in subjects {
        let taken = tauri::async_runtime::block_on(client.look_at_web_scene(
            &subject.look,
            |digest| service.open_blob(digest).map_err(io::Error::other),
            &cancelled,
        ));
        match shown(subject, taken) {
            Ok(scene) => answer.scenes.push(scene),
            Err(message) => return LookAnswer::failed(message),
        }
    }
    answer
}

fn shown(
    subject: Subject,
    taken: Result<WebStills, WebCutError>,
) -> Result<SceneLook, &'static str> {
    let (stills, problems) = match taken {
        Ok(taken) => (taken.stills, taken.problems),
        // The page never opened: what it said is the answer.
        Err(WebCutError::Scene { problem, .. } | WebCutError::Join(problem)) => (
            Vec::new(),
            vec![if problem.detail.is_empty() {
                format!("The scene did not open ({}).", problem.code)
            } else {
                problem.detail
            }],
        ),
        Err(WebCutError::Cancelled) => return Err("The pictures were stopped."),
        Err(WebCutError::Prepare(_)) => return Err("The scene files could not be prepared."),
        Err(WebCutError::Native(error)) => {
            return Err(match error.code {
                ErrorCode::Unsupported | ErrorCode::NotFound => NO_ENGINE,
                _ => {
                    "The render engine did not answer. Try once more, or submit the proposal without looking."
                }
            });
        }
    };
    Ok(SceneLook {
        scene: subject.scene,
        name: subject.name,
        seconds: subject.seconds,
        pictures: stills
            .into_iter()
            .map(|still| Picture {
                seconds: still.seconds,
                jpeg: STANDARD.encode(still.jpeg),
            })
            .collect(),
        problems,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::Change;
    use motionwright_native::production::{WebProblem, WebStill};
    use serde_json::json;

    fn project() -> Project {
        let mut project = Project::new("Launch").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Opening".into(),
                objective: String::new(),
                duration_seconds: 4,
            })
            .unwrap();
        project
    }

    fn look(project: &Project) -> Look {
        Look {
            look_id: Uuid::now_v7(),
            connection_id: Uuid::now_v7(),
            client: "Codex".into(),
            project_id: project.id,
            generation: project.generation,
            branch_id: project.active_branch.to_string(),
            created_at_ms: 1,
            edits: serde_json::from_value(json!([{
                "new": { "name": "Closing" }, "seconds": 2, "note": "Last shot",
                "code": { "files": [{ "path": "index.html", "text": "<h1>Bye</h1>" }] }
            }]))
            .unwrap(),
            shots: vec![
                Shot {
                    scene: SceneRef::Written(0),
                    seconds: vec![1.0],
                    count: 0,
                },
                Shot {
                    scene: SceneRef::Saved(project.scenes[0].id),
                    seconds: vec![],
                    count: 2,
                },
            ],
        }
    }

    #[test]
    fn unsaved_and_saved_scenes_are_prepared_without_changing_the_project() {
        let project = project();
        let before = project.clone();
        let subjects = prepare(&project, project.deliverables[0].id, &look(&project)).unwrap();
        assert_eq!(project, before);
        let of = |index: usize| {
            let subject: &Subject = &subjects[index];
            (
                subject.name.as_str(),
                subject.seconds,
                subject.look.seconds.len(),
            )
        };
        assert_eq!(of(0), ("Closing", 2.0, 1));
        assert_eq!(of(1), ("Opening", 4.0, 2));

        let mut other = look(&project);
        other.generation = Uuid::now_v7();
        assert!(prepare(&project, project.deliverables[0].id, &other).is_err());
    }

    #[test]
    fn a_page_that_does_not_open_tells_why_and_other_failures_keep_their_details() {
        let project = project();
        let subject = || {
            prepare(&project, project.deliverables[0].id, &look(&project))
                .unwrap()
                .remove(0)
        };
        let seen = shown(
            subject(),
            Err(WebCutError::Join(WebProblem {
                code: "scene_did_not_open".into(),
                detail: "title is not defined".into(),
            })),
        )
        .unwrap();
        assert!(seen.pictures.is_empty());
        assert_eq!(seen.problems, ["title is not defined"]);
        let seen = shown(
            subject(),
            Ok(WebStills {
                stills: vec![WebStill {
                    seconds: 1.0,
                    jpeg: b"picture".to_vec(),
                }],
                problems: vec![],
            }),
        )
        .unwrap();
        assert_eq!(seen.pictures[0].jpeg, "cGljdHVyZQ==");
        // Paths and engine messages stay on this computer.
        let error = motionwright_web_scene::Error::Cut("/home/someone/secret".into());
        let message = shown(subject(), Err(WebCutError::Prepare(error))).unwrap_err();
        assert!(!message.contains("secret"));
    }
}
