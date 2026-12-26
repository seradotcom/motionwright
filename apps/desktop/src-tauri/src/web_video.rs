//! Makes a video in the background while the person keeps working.
//!
//! One video at a time per project. It is made from the project as it was when
//! it started; later edits do not touch it, and making it again records only
//! the scenes that changed.
use crate::{
    av_delivery::NativeMasterDeliveryRegistry, desktop_owner::DesktopOwner,
    hyperframes_render::RenderLease,
};
use motionwright_domain::Project;
use motionwright_local_engine::Running;
use motionwright_native::production::{
    ProductionClient, WebClipProgress, WebCutError, WebCutProgress, WebVideo, scenes_together,
};
use motionwright_service::StudioService;
use motionwright_web_scene::{Cut, compile_cut};
use semwright_native_sdk::ErrorCode;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    io,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use uuid::Uuid;

const UNAVAILABLE: &str = "The video in progress could not be read.";

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartRequest {
    pub project_id: Uuid,
    pub generation: Uuid,
    pub revision: u64,
    pub deliverable_id: Uuid,
    pub request_id: Uuid,
    pub effect_grant: Uuid,
}

impl StartRequest {
    pub fn subject(&self) -> String {
        format!("web-video:{}:{}", self.deliverable_id, self.request_id)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Problem {
    /// The scene to correct, when one scene is the cause.
    pub scene_id: Option<Uuid>,
    pub code: String,
    /// What the page itself reported, for whoever corrects it.
    pub detail: String,
}

impl Problem {
    fn new(code: &str, detail: impl Into<String>) -> Self {
        Self {
            scene_id: None,
            code: code.into(),
            detail: detail.into(),
        }
    }
}

#[derive(Debug, Clone)]
enum State {
    Working { stopping: bool },
    Ready(Box<WebVideo>),
    Failed(Problem),
    Stopped,
}

/// The delivery handle of a finished video for one saved version.
#[derive(Debug, Clone, Copy)]
struct Handle {
    generation: Uuid,
    revision: u64,
    token: Option<Uuid>,
    current: bool,
}

#[derive(Debug)]
struct Making {
    request_id: Uuid,
    deliverable_id: Uuid,
    revision: u64,
    output_root: PathBuf,
    progress: WebCutProgress,
    state: State,
    stop: Arc<AtomicBool>,
    handle: Option<Handle>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Working,
    Stopping,
    Ready,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, Serialize)]
pub struct FinishedView {
    /// Plays and saves the video. Absent when its format was removed.
    pub export_token: Option<Uuid>,
    /// Whether the project still describes exactly this video.
    pub current: bool,
    pub bytes: u64,
    pub width: u32,
    pub height: u32,
    pub frames: u64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub has_sound: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct View {
    pub request_id: Uuid,
    pub deliverable_id: Uuid,
    pub revision: u64,
    pub phase: Phase,
    pub clips: Vec<WebClipProgress>,
    pub joined: u64,
    pub total: u64,
    pub problem: Option<Problem>,
    pub video: Option<FinishedView>,
}

impl Making {
    fn view(&self) -> View {
        let (phase, problem, video) = match &self.state {
            State::Working { stopping: false } => (Phase::Working, None, None),
            State::Working { stopping: true } => (Phase::Stopping, None, None),
            State::Stopped => (Phase::Stopped, None, None),
            State::Failed(problem) => (Phase::Failed, Some(problem.clone()), None),
            State::Ready(video) => (
                Phase::Ready,
                None,
                Some(FinishedView {
                    export_token: self.handle.and_then(|handle| handle.token),
                    current: self.handle.is_some_and(|handle| handle.current),
                    bytes: video.bytes,
                    width: video.width,
                    height: video.height,
                    frames: video.frames,
                    fps_num: video.fps_num,
                    fps_den: video.fps_den,
                    has_sound: video.has_sound,
                }),
            ),
        };
        View {
            request_id: self.request_id,
            deliverable_id: self.deliverable_id,
            revision: self.revision,
            phase,
            clips: self.progress.clips.clone(),
            joined: self.progress.joined,
            total: self.progress.total,
            problem,
            video,
        }
    }
}

/// The last video of each project in this session.
#[derive(Clone, Default)]
pub struct WebVideos(Arc<Mutex<BTreeMap<Uuid, Making>>>);

impl WebVideos {
    fn with<T>(
        &self,
        project_id: Uuid,
        request_id: Uuid,
        work: impl FnOnce(&mut Making) -> T,
    ) -> Option<T> {
        self.0
            .lock()
            .ok()?
            .get_mut(&project_id)
            .filter(|making| making.request_id == request_id)
            .map(work)
    }

    /// Records the start and returns the flag that stops it.
    fn begin(
        &self,
        project: &Project,
        request: &StartRequest,
        cut: &Cut,
        output_root: PathBuf,
    ) -> Result<(View, Arc<AtomicBool>), String> {
        let stop = Arc::new(AtomicBool::new(false));
        let making = Making {
            request_id: request.request_id,
            deliverable_id: request.deliverable_id,
            revision: project.revision,
            output_root,
            progress: WebCutProgress::of(cut),
            state: State::Working { stopping: false },
            stop: stop.clone(),
            handle: None,
        };
        let view = making.view();
        self.0
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .insert(project.id, making);
        Ok((view, stop))
    }

    pub fn stop(&self, project_id: Uuid, request_id: Uuid) -> Result<View, String> {
        self.with(project_id, request_id, |making| {
            if let State::Working { stopping } = &mut making.state {
                *stopping = true;
                making.stop.store(true, Ordering::Release);
            }
            making.view()
        })
        .ok_or_else(|| "That video is not being made any more.".into())
    }

    /// The last video, with a handle that plays and saves it in the project's
    /// present version.
    pub fn read(
        &self,
        project: &Project,
        deliveries: &NativeMasterDeliveryRegistry,
    ) -> Result<Option<View>, String> {
        let mut videos = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let Some(making) = videos.get_mut(&project.id) else {
            return Ok(None);
        };
        if let State::Ready(video) = &making.state
            && making.handle.is_none_or(|handle| {
                (handle.generation, handle.revision) != (project.generation, project.revision)
            })
        {
            let deliverable_id = making.deliverable_id;
            making.handle = Some(Handle {
                generation: project.generation,
                revision: project.revision,
                token: deliveries.register_web(&making.output_root, project, deliverable_id, video),
                current: compile_cut(project, deliverable_id)
                    .and_then(|cut| cut.plan.fingerprint())
                    .is_ok_and(|fingerprint| fingerprint == video.fingerprint),
            });
        }
        Ok(Some(making.view()))
    }
}

/// What to make, checked against the saved project and ready to start.
pub struct Prepared {
    pub project: Project,
    pub cut: Cut,
    pub client: ProductionClient,
    /// Keeps the application's own engine running until the video is done.
    pub engine: Option<Arc<Running>>,
}

/// Starts making the video and returns at once.
pub fn start(
    videos: &WebVideos,
    service: StudioService,
    owner: DesktopOwner,
    lease: RenderLease,
    request: &StartRequest,
    prepared: Prepared,
) -> Result<View, String> {
    let Prepared {
        project,
        cut,
        client,
        engine,
    } = prepared;
    let (view, stop) = videos.begin(
        &project,
        request,
        &cut,
        client.connection().output_root.clone(),
    )?;
    let (videos, project_id, request_id) = (videos.clone(), project.id, request.request_id);
    // Media is copied and hashed in here, so it stays away from the threads
    // that answer the window.
    tauri::async_runtime::spawn_blocking(move || {
        let _lease = lease;
        let _engine = engine;
        let made = tauri::async_runtime::block_on(client.make_web_cut(
            &cut,
            |digest| service.open_blob(digest).map_err(io::Error::other),
            scenes_together(),
            |progress| {
                videos.with(project_id, request_id, |making| {
                    making.progress = progress.clone();
                });
            },
            || stop.load(Ordering::Acquire) || owner.phase().is_err(),
        ));
        videos.with(project_id, request_id, |making| {
            making.state = match made {
                Ok(video) => State::Ready(Box::new(video)),
                Err(WebCutError::Cancelled) => State::Stopped,
                Err(error) => State::Failed(problem(error)),
            };
        });
    });
    Ok(view)
}

/// A file name every system accepts, from the project's title.
pub fn file_name(title: &str) -> String {
    let name = title
        .chars()
        .map(|character| match character {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => ' ',
            character if character.is_control() => ' ',
            character => character,
        })
        .take(80)
        .collect::<String>();
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    let name = name.trim_matches('.').trim();
    format!("{}.mp4", if name.is_empty() { "Video" } else { name })
}

fn problem(error: WebCutError) -> Problem {
    match error {
        WebCutError::Scene { scene_id, problem } => Problem {
            scene_id: Some(scene_id),
            code: problem.code,
            detail: problem.detail,
        },
        WebCutError::Join(problem) => Problem::new(&problem.code, problem.detail),
        WebCutError::Prepare(error) => Problem::new("not_prepared", error.to_string()),
        WebCutError::Cancelled => Problem::new("stopped", ""),
        WebCutError::Native(error) => Problem::new(
            match error.code {
                ErrorCode::Unsupported | ErrorCode::NotFound => "engine_missing",
                ErrorCode::Unavailable | ErrorCode::Timeout => "engine_unavailable",
                _ => "engine_failed",
            },
            error.message,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motionwright_domain::Change;
    use motionwright_native::production::WebRuntime;

    fn project() -> Project {
        let mut project = Project::new("Launch").unwrap();
        project
            .apply_change(&Change::AddScene {
                name: "Opening".into(),
                objective: String::new(),
                duration_seconds: 2,
            })
            .unwrap();
        project
    }

    fn request(project: &Project) -> StartRequest {
        StartRequest {
            project_id: project.id,
            generation: project.generation,
            revision: project.revision,
            deliverable_id: project.deliverables[0].id,
            request_id: Uuid::now_v7(),
            effect_grant: Uuid::now_v7(),
        }
    }

    fn finished(cut: &Cut) -> WebVideo {
        WebVideo {
            path: "web/results/cut/video.mp4".into(),
            sha256: "a".repeat(64),
            bytes: 12,
            width: cut.plan.width,
            height: cut.plan.height,
            frames: cut.plan.frames,
            fps_num: cut.plan.fps_num,
            fps_den: cut.plan.fps_den,
            has_sound: false,
            fingerprint: cut.plan.fingerprint().unwrap(),
            runtime: WebRuntime {
                runtime_lock_sha256: "b".repeat(64),
                engine_version: "1".into(),
                browser_version: "1".into(),
                ffmpeg_version: "1".into(),
            },
        }
    }

    #[test]
    fn a_finished_video_stays_usable_and_says_when_the_project_moved_on() {
        let (videos, deliveries) = (
            WebVideos::default(),
            NativeMasterDeliveryRegistry::default(),
        );
        let mut project = project();
        let request = request(&project);
        let cut = compile_cut(&project, request.deliverable_id).unwrap();
        assert!(videos.read(&project, &deliveries).unwrap().is_none());
        let (view, stop) = videos
            .begin(&project, &request, &cut, PathBuf::new())
            .unwrap();
        assert_eq!((view.phase, view.clips.len()), (Phase::Working, 1));

        videos.with(project.id, request.request_id, |making| {
            making.state = State::Ready(Box::new(finished(&cut)));
        });
        let read = |project: &Project| {
            let view = videos.read(project, &deliveries).unwrap().unwrap();
            view.video.unwrap()
        };
        let first = read(&project);
        assert!(first.current);
        assert_eq!(read(&project).export_token, first.export_token);

        project
            .apply_change(&Change::AddScene {
                name: "Closing".into(),
                objective: String::new(),
                duration_seconds: 2,
            })
            .unwrap();
        project.revision += 1;
        let later = read(&project);
        assert!(!later.current);
        let token = later.export_token.unwrap();
        assert_ne!(Some(token), first.export_token);
        assert!(
            deliveries
                .resolve(&project, token)
                .unwrap()
                .export_allowed()
        );
        assert!(!stop.load(Ordering::Acquire));
    }

    #[test]
    fn only_the_video_in_progress_can_be_stopped() {
        let videos = WebVideos::default();
        let project = project();
        let request = request(&project);
        let cut = compile_cut(&project, request.deliverable_id).unwrap();
        let (_, stop) = videos
            .begin(&project, &request, &cut, PathBuf::new())
            .unwrap();
        assert!(videos.stop(project.id, Uuid::now_v7()).is_err());
        assert!(!stop.load(Ordering::Acquire));
        let view = videos.stop(project.id, request.request_id).unwrap();
        assert_eq!(view.phase, Phase::Stopping);
        assert!(stop.load(Ordering::Acquire));
    }

    #[test]
    fn titles_become_names_every_system_accepts() {
        for (title, name) in [
            ("Launch film", "Launch film.mp4"),
            ("Q1/Q2: what's new?", "Q1 Q2 what's new.mp4"),
            ("...", "Video.mp4"),
            ("", "Video.mp4"),
        ] {
            assert_eq!(file_name(title), name);
        }
    }
}
