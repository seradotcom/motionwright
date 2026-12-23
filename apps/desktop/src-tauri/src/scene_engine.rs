//! The engine that records scenes, prepared by the application itself.
//!
//! The installer is small. The first time the application opens, it brings the
//! engine in the background while the person already works. After that, each
//! project starts its own private engine when it needs one.
use motionwright_domain::Project;
use motionwright_local_engine::{Error, Home, Running, Shipped, Stage};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError, Weak,
        atomic::{AtomicBool, Ordering},
    },
};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    /// This copy of the application carries no engine.
    Unavailable,
    Missing,
    Working,
    Paused,
    Failed,
    Ready,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct View {
    pub phase: Phase,
    /// Whether it is still downloading or already putting files in place.
    pub stage: Option<Stage>,
    pub done: u64,
    pub total: u64,
    pub problem: Option<String>,
}

impl View {
    fn of(phase: Phase) -> Self {
        Self {
            phase,
            stage: None,
            done: 0,
            total: 0,
            problem: None,
        }
    }
}

#[derive(Clone)]
pub struct SceneEngine(Arc<Inner>);

struct Inner {
    engine: Option<(Shipped, Home)>,
    view: Mutex<View>,
    pause: AtomicBool,
    /// The project in use keeps its engine running. A video in progress keeps
    /// its own, whatever project is open.
    current: Mutex<Option<Arc<Running>>>,
    running: Mutex<BTreeMap<Uuid, Weak<Running>>>,
}

fn held<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(PoisonError::into_inner)
}

impl SceneEngine {
    /// `shipped` is what the installer put next to the application, and `folder`
    /// a place of this computer, never one that follows the person to others.
    pub fn new(shipped: &Path, folder: &Path) -> Self {
        let engine = Shipped::in_folder(shipped)
            .and_then(|shipped| Ok((shipped, Home::open(folder)?)))
            .ok();
        let view = View::of(match &engine {
            None => Phase::Unavailable,
            Some((shipped, home)) if home.installed(&shipped.pack).is_some() => Phase::Ready,
            Some(_) => Phase::Missing,
        });
        Self(Arc::new(Inner {
            engine,
            view: Mutex::new(view),
            pause: AtomicBool::new(false),
            current: Mutex::default(),
            running: Mutex::default(),
        }))
    }

    pub fn view(&self) -> View {
        held(&self.0.view).clone()
    }

    /// Brings what is missing, in the background. Asking twice changes nothing.
    pub fn prepare(&self) -> View {
        let mut view = held(&self.0.view);
        if matches!(view.phase, Phase::Missing | Phase::Paused | Phase::Failed) {
            view.phase = Phase::Working;
            view.problem = None;
            self.0.pause.store(false, Ordering::Release);
            let engine = self.clone();
            std::thread::spawn(move || engine.bring());
        }
        view.clone()
    }

    pub fn pause(&self) {
        self.0.pause.store(true, Ordering::Release);
    }

    fn bring(&self) {
        let Some((shipped, home)) = &self.0.engine else {
            return;
        };
        let brought = home.install(&shipped.pack, &shipped.parts, &self.0.pause, &mut |now| {
            let mut view = held(&self.0.view);
            (view.stage, view.done, view.total) = (Some(now.stage), now.done, now.total);
        });
        let mut view = held(&self.0.view);
        match brought {
            Ok(_) => *view = View::of(Phase::Ready),
            Err(Error::Stopped) => view.phase = Phase::Paused,
            Err(error) => {
                view.phase = Phase::Failed;
                view.problem = Some(error.to_string());
            }
        }
    }

    /// The project's running engine, started when needed. Nothing when this copy
    /// of the application carries none. It takes a few seconds, so it never runs
    /// on a thread that answers the window.
    pub fn start(&self, project: &Project) -> Result<Option<Arc<Running>>, String> {
        let Some((shipped, home)) = &self.0.engine else {
            return Ok(None);
        };
        // One start at a time: two for the same project would be two engines.
        let mut running = held(&self.0.running);
        if let Some(engine) = running.get(&project.id).and_then(Weak::upgrade)
            && engine.is_alive()
        {
            *held(&self.0.current) = Some(engine.clone());
            return Ok(Some(engine));
        }
        let Some(engine) = home
            .installed(&shipped.pack)
            .filter(|_| self.view().phase == Phase::Ready)
        else {
            return Err("The video engine is still being prepared.".into());
        };
        let started = home.start(
            &shipped.programs,
            &engine,
            project.id,
            &project.resource_key(),
        );
        match started {
            Ok(engine) => {
                let engine = Arc::new(engine);
                running.retain(|_, engine| engine.strong_count() > 0);
                running.insert(project.id, Arc::downgrade(&engine));
                *held(&self.0.current) = Some(engine.clone());
                Ok(Some(engine))
            }
            Err(Error::Changed | Error::Missing(_)) => {
                // Something removed or changed its files. Bringing them again is
                // all there is to do, and the person already agreed to it.
                *held(&self.0.view) = View::of(match home.forget(&shipped.pack) {
                    Ok(()) => Phase::Missing,
                    Err(_) => Phase::Failed,
                });
                self.prepare();
                Err(
                    "Some files of the video engine were missing. They are being downloaded again."
                        .into(),
                )
            }
            Err(error) => Err(error.to_string()),
        }
    }

    /// Closes every engine that is not making a video.
    pub fn close(&self) {
        self.pause();
        held(&self.0.current).take();
    }
}

/// Where the engine of a project answers, and what keeps it running meanwhile.
pub struct Connected {
    pub path: PathBuf,
    pub engine: Option<Arc<Running>>,
}

impl Connected {
    /// The engine of the application goes first: it is the one this version was
    /// made for. A copy without one uses the connection the person chose.
    pub fn new(
        engine: &SceneEngine,
        project: &Project,
        chosen: Option<PathBuf>,
    ) -> Result<Option<Self>, String> {
        Ok(match engine.start(project)? {
            Some(engine) => Some(Self {
                path: engine.connection().to_path_buf(),
                engine: Some(engine),
            }),
            None => chosen.map(|path| Self { path, engine: None }),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_without_an_engine_uses_the_chosen_connection() {
        let folder = tempfile::tempdir().unwrap();
        let engine = SceneEngine::new(&folder.path().join("none"), &folder.path().join("home"));
        assert_eq!(engine.view(), View::of(Phase::Unavailable));
        assert_eq!(engine.prepare().phase, Phase::Unavailable);
        let project = Project::new("Launch").unwrap();
        assert!(Connected::new(&engine, &project, None).unwrap().is_none());
        let chosen = PathBuf::from("/chosen/connection.json");
        let connected = Connected::new(&engine, &project, Some(chosen.clone()))
            .unwrap()
            .unwrap();
        assert_eq!(connected.path, chosen);
        assert!(connected.engine.is_none());
    }
}
