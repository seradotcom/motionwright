//! Makes a whole video from its scenes, at any length, with or without sound.
//!
//! Every scene becomes a clip named by its content, and one more job joins the
//! clips and the sound. Finished clips are found again, so changing one scene
//! records only that scene, and stopping never loses what was already made.
use super::*;
use motionwright_hyperframes_profile::web::{
    RESULTS, SOURCES, WebJobView, WebProblem, WebReceipt, WebRuntime, WebStartArgs, WebState,
    WebWork,
};
use motionwright_web_scene::{CUT_MANIFEST, Cut, LOOK_MANIFEST, Look, SCENE_MANIFEST};
use std::io;

const POLL: Duration = Duration::from_secs(1);
/// Restarts of one clip that finish no new frame before it counts as failed.
const FRUITLESS_LIMIT: u32 = 3;
/// Times one job is asked for before its error is final.
const START_LIMIT: u32 = 3;
/// Consecutive status reads that may fail while the engine is busy.
const SILENT_LIMIT: u32 = 30;
/// A still is a JPEG of at most 1280 pixels a side.
const MAX_STILL_BYTES: u64 = 8 * 1024 * 1024;

/// Scenes recorded at once. Each one runs a browser and an encoder.
pub fn scenes_together() -> usize {
    std::thread::available_parallelism()
        .map_or(1, |cores| cores.get() / 4)
        .clamp(1, 4)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WebClipState {
    Waiting,
    Recording,
    Ready,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WebClipProgress {
    pub scene_id: Uuid,
    pub state: WebClipState,
    pub done: u64,
    pub total: u64,
}

/// Where a video is while it is made.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WebCutProgress {
    pub clips: Vec<WebClipProgress>,
    pub joined: u64,
    pub total: u64,
}

/// A finished video, relative to the connection's output folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebVideo {
    pub path: String,
    pub sha256: String,
    pub bytes: u64,
    pub width: u32,
    pub height: u32,
    pub frames: u64,
    pub fps_num: u32,
    pub fps_den: u32,
    pub has_sound: bool,
    pub fingerprint: String,
    pub runtime: WebRuntime,
}

/// One picture of a scene.
#[derive(Debug, Clone, PartialEq)]
pub struct WebStill {
    /// From the start of the scene.
    pub seconds: f64,
    pub jpeg: Vec<u8>,
}

/// How a scene looks and what went wrong inside its page.
#[derive(Debug, Clone, PartialEq)]
pub struct WebStills {
    pub stills: Vec<WebStill>,
    pub problems: Vec<String>,
}

#[derive(Debug)]
pub enum WebCutError {
    /// One scene cannot be recorded as it is written.
    Scene {
        scene_id: Uuid,
        problem: WebProblem,
    },
    /// The clips are ready and could not be joined.
    Join(WebProblem),
    /// The scenes could not be written for the engine.
    Prepare(motionwright_web_scene::Error),
    Cancelled,
    Native(Error),
}
impl From<Error> for WebCutError {
    fn from(error: Error) -> Self {
        Self::Native(error)
    }
}

impl WebCutProgress {
    /// Nothing recorded yet.
    pub fn of(cut: &Cut) -> Self {
        Self {
            clips: cut
                .plan
                .clips
                .iter()
                .map(|clip| WebClipProgress {
                    scene_id: clip.scene_id,
                    state: WebClipState::Waiting,
                    done: 0,
                    total: clip.frames,
                })
                .collect(),
            joined: 0,
            total: cut.plan.frames,
        }
    }
}

type Outcome<T> = std::result::Result<T, WebCutError>;

/// One clip, or the joined video, as the engine works on it.
struct Work {
    request: WebStartArgs,
    /// Which scene it belongs to. The joined video belongs to none.
    scene: Option<usize>,
    done: u64,
    fruitless: u32,
    silent: u32,
}

fn attempt_id(work: WebWork) -> String {
    format!("{}-{}", work.name(), Uuid::new_v4())
}

fn manifest_sha256(folder: &Path, name: &str) -> NativeResult<String> {
    fs::read(folder.join(name))
        .map(|bytes| hex::encode(Sha256::digest(bytes)))
        .map_err(|_| backend("A prepared scene could not be read back"))
}

impl ProductionClient {
    async fn web<T: serde::de::DeserializeOwned>(
        &self,
        command: &str,
        args: Value,
    ) -> NativeResult<T> {
        let result = self.execute(command, args, false).await?;
        serde_json::from_value(result.value["data"].clone())
            .map_err(|_| backend("The video engine answered in an unknown way"))
    }

    pub async fn web_runtime(&self) -> NativeResult<WebRuntime> {
        self.web("driver.hyperframes.web.runtime", json!({})).await
    }

    async fn web_start(&self, work: &mut Work) -> NativeResult<WebJobView> {
        // Finished work is returned as it is and unfinished work continues, so
        // asking again after a lost answer never makes anything twice.
        let mut left = START_LIMIT;
        loop {
            left -= 1;
            work.request.attempt_id = attempt_id(work.request.work);
            let started = self
                .web(
                    "driver.hyperframes.web.start",
                    serde_json::to_value(&work.request)?,
                )
                .await;
            match started {
                Err(error)
                    if left > 0
                        && matches!(
                            error.code,
                            ErrorCode::Timeout
                                | ErrorCode::Unavailable
                                | ErrorCode::ResourceExhausted
                        ) =>
                {
                    sleep(POLL).await;
                }
                answer => return answer,
            }
        }
    }

    async fn web_stop(&self, active: &[Work]) {
        for work in active {
            // Best effort: a job that stays ends by itself and keeps its result.
            let _ = self
                .web::<WebJobView>(
                    "driver.hyperframes.web.cancel",
                    json!({"job_ref": work.request.attempt_id}),
                )
                .await;
        }
    }

    /// Looks at one job. Returns its receipt once it is finished.
    async fn web_step(&self, work: &mut Work) -> Outcome<Option<WebReceipt>> {
        let observed = self
            .web::<WebJobView>(
                "driver.hyperframes.web.status",
                json!({"job_ref": work.request.attempt_id}),
            )
            .await;
        let view = match observed {
            Ok(view) => view,
            Err(error) if work.silent < SILENT_LIMIT => {
                work.silent += 1;
                // The engine restarted and forgot this job. Its frames are kept.
                if matches!(
                    error.code,
                    ErrorCode::PermissionDenied | ErrorCode::NotFound | ErrorCode::StaleReference
                ) {
                    return self.web_again(work).await;
                }
                return Ok(None);
            }
            Err(error) => return Err(error.into()),
        };
        work.silent = 0;
        if view.fingerprint != work.request.fingerprint {
            return Err(backend("The video engine answered about another clip").into());
        }
        if view.done > work.done {
            work.done = view.done;
            work.fruitless = 0;
        }
        self.web_settle(work, view).await
    }

    async fn web_settle(&self, work: &mut Work, view: WebJobView) -> Outcome<Option<WebReceipt>> {
        match view.state {
            WebState::Running => Ok(None),
            WebState::Succeeded => view
                .receipt
                .map(Some)
                .ok_or_else(|| backend("A finished clip has no receipt").into()),
            WebState::Failed => Err(work.failed(view.problem.unwrap_or(WebProblem {
                code: "internal".into(),
                detail: String::new(),
            }))),
            WebState::Cancelled => Err(WebCutError::Cancelled),
            WebState::Interrupted => Box::pin(self.web_again(work)).await,
        }
    }

    async fn web_again(&self, work: &mut Work) -> Outcome<Option<WebReceipt>> {
        work.fruitless += 1;
        if work.fruitless > FRUITLESS_LIMIT {
            return Err(work.failed(WebProblem {
                code: "stopped".into(),
                detail: String::new(),
            }));
        }
        let view = self.web_start(work).await?;
        self.web_settle(work, view).await
    }

    /// Does one piece of work to its end.
    async fn web_finish(
        &self,
        request: WebStartArgs,
        cancelled: &impl Fn() -> bool,
        mut seen: impl FnMut(u64),
    ) -> Outcome<WebReceipt> {
        let mut work = Work {
            request,
            scene: None,
            done: 0,
            fruitless: 0,
            silent: 0,
        };
        let begun = self.web_start(&mut work).await?;
        let mut receipt = self.web_settle(&mut work, begun).await?;
        loop {
            if let Some(receipt) = receipt {
                return Ok(receipt);
            }
            if cancelled() {
                self.web_stop(std::slice::from_ref(&work)).await;
                return Err(WebCutError::Cancelled);
            }
            sleep(POLL).await;
            receipt = self.web_step(&mut work).await?;
            seen(work.done);
        }
    }

    /// Takes still pictures of one scene and tells what its page reported.
    /// Nothing is saved in the project and no video is made.
    pub async fn look_at_web_scene<R: io::Read>(
        &self,
        look: &Look,
        open: impl FnMut(&str) -> io::Result<R>,
        cancelled: impl Fn() -> bool,
    ) -> Outcome<WebStills> {
        let runtime = self.web_runtime().await?;
        let output = &self.connection.output_root;
        let sources = output.join(SOURCES);
        fs::create_dir_all(&sources)
            .map_err(motionwright_web_scene::Error::from)
            .and_then(|()| look.write(&sources, open))
            .map_err(WebCutError::Prepare)?;
        let request = WebStartArgs {
            work: WebWork::Look,
            fingerprint: look.fingerprint.clone(),
            manifest_sha256: manifest_sha256(&sources.join(look.directory()), LOOK_MANIFEST)?,
            runtime_lock_sha256: runtime.runtime_lock_sha256,
            attempt_id: String::new(),
        };
        let receipt = self.web_finish(request.clone(), &cancelled, |_| {}).await?;
        let differs = || backend("The pictures differ from the ones that were taken");
        if receipt.fingerprint != request.fingerprint
            || receipt.manifest_sha256 != request.manifest_sha256
            || receipt.files.len() != look.seconds.len()
        {
            return Err(differs().into());
        }
        let folder = output.join(result_folder(&request));
        let stills = receipt
            .files
            .iter()
            .zip(&look.seconds)
            .map(|(file, seconds)| {
                if file.bytes > MAX_STILL_BYTES || file.path.contains(['/', '\\']) {
                    return Err(differs());
                }
                let path = folder.join(&file.path);
                let found = fs::symlink_metadata(&path).map_err(|_| differs())?;
                if is_link_or_reparse(&found) || found.len() != file.bytes {
                    return Err(differs());
                }
                let jpeg = fs::read(path).map_err(|_| differs())?;
                if hex::encode(Sha256::digest(&jpeg)) != file.sha256 {
                    return Err(differs());
                }
                Ok(WebStill {
                    seconds: *seconds,
                    jpeg,
                })
            })
            .collect::<NativeResult<Vec<_>>>()?;
        Ok(WebStills {
            stills,
            problems: receipt.problems,
        })
    }

    /// Records every scene, joins them and returns the verified video.
    ///
    /// `open` returns a project file by its digest, `report` is told about each
    /// change, and `cancelled` is read between steps.
    pub async fn make_web_cut<R: io::Read>(
        &self,
        cut: &Cut,
        open: impl FnMut(&str) -> io::Result<R>,
        together: usize,
        mut report: impl FnMut(&WebCutProgress),
        cancelled: impl Fn() -> bool,
    ) -> Outcome<WebVideo> {
        let runtime = self.web_runtime().await?;
        let output = self.connection.output_root.clone();
        let sources = output.join(SOURCES);
        fs::create_dir_all(&sources)
            .map_err(motionwright_web_scene::Error::from)
            .and_then(|()| cut.write(&sources, open))
            .map_err(WebCutError::Prepare)?;
        let request = |work: WebWork, folder: String, fingerprint: &str| -> NativeResult<_> {
            let name = match work {
                WebWork::Scene => SCENE_MANIFEST,
                WebWork::Cut => CUT_MANIFEST,
                WebWork::Look => LOOK_MANIFEST,
            };
            Ok(WebStartArgs {
                work,
                fingerprint: fingerprint.into(),
                manifest_sha256: manifest_sha256(&sources.join(folder), name)?,
                runtime_lock_sha256: runtime.runtime_lock_sha256.clone(),
                attempt_id: String::new(),
            })
        };
        let mut progress = WebCutProgress::of(cut);
        report(&progress);

        let mut waiting = cut.scenes.iter().enumerate().collect::<Vec<_>>();
        waiting.reverse();
        let mut active: Vec<Work> = Vec::new();
        let mut finished = Ok(());
        while finished.is_ok() && !(waiting.is_empty() && active.is_empty()) {
            if cancelled() {
                finished = Err(WebCutError::Cancelled);
                break;
            }
            while active.len() < together.max(1)
                && let Some((index, scene)) = waiting.pop()
            {
                let mut work = Work {
                    request: request(WebWork::Scene, scene.directory(), &scene.fingerprint)?,
                    scene: Some(index),
                    done: 0,
                    fruitless: 0,
                    silent: 0,
                };
                let begun = match self.web_start(&mut work).await {
                    Ok(view) => self.web_settle(&mut work, view).await,
                    Err(error) => Err(error.into()),
                };
                match begun {
                    Ok(None) => {
                        progress.clips[index].state = WebClipState::Recording;
                        active.push(work);
                    }
                    Ok(Some(_)) => progress.clips[index].ready(),
                    Err(error) => {
                        finished = Err(work.locate(error, cut));
                        break;
                    }
                }
                report(&progress);
            }
            if finished.is_err() || active.is_empty() {
                continue;
            }
            sleep(POLL).await;
            let mut index = 0;
            while index < active.len() {
                let work = &mut active[index];
                let clip = &mut progress.clips[work.scene.unwrap_or_default()];
                match self.web_step(work).await {
                    Ok(None) => {
                        clip.done = work.done.min(clip.total);
                        index += 1;
                    }
                    Ok(Some(_)) => {
                        clip.ready();
                        active.swap_remove(index);
                    }
                    Err(error) => {
                        finished = Err(work.locate(error, cut));
                        break;
                    }
                }
            }
            report(&progress);
        }
        if let Err(error) = finished {
            self.web_stop(&active).await;
            return Err(error);
        }

        let join = request(
            WebWork::Cut,
            cut.directory().map_err(WebCutError::Prepare)?,
            &cut.plan.fingerprint().map_err(WebCutError::Prepare)?,
        )?;
        let receipt = self
            .web_finish(join.clone(), &cancelled, |done| {
                progress.joined = done.min(progress.total);
                report(&progress);
            })
            .await?;
        let video = verified_video(&output, &join, &receipt, cut, runtime.clone())?;
        progress.joined = progress.total;
        report(&progress);
        Ok(video)
    }
}

impl WebClipProgress {
    fn ready(&mut self) {
        self.state = WebClipState::Ready;
        self.done = self.total;
    }
}

impl Work {
    fn failed(&self, problem: WebProblem) -> WebCutError {
        // `locate` replaces the identity: a job does not know its scene.
        match self.scene {
            Some(_) => WebCutError::Scene {
                scene_id: Uuid::nil(),
                problem,
            },
            None => WebCutError::Join(problem),
        }
    }

    fn locate(&self, error: WebCutError, cut: &Cut) -> WebCutError {
        match (error, self.scene) {
            (WebCutError::Scene { problem, .. }, Some(index)) => WebCutError::Scene {
                scene_id: cut.scenes[index].scene_id,
                problem,
            },
            (error, _) => error,
        }
    }
}

/// Where finished work is, below the output folder.
fn result_folder(request: &WebStartArgs) -> String {
    format!(
        "{RESULTS}/{}-{}-{}",
        request.work.name(),
        request.fingerprint,
        &request.runtime_lock_sha256[..16]
    )
}

/// Reads the whole file once more, outside the sandbox that made it.
fn verified_video(
    output: &Path,
    request: &WebStartArgs,
    receipt: &WebReceipt,
    cut: &Cut,
    runtime: WebRuntime,
) -> NativeResult<WebVideo> {
    let differs = || backend("The finished video differs from the one that was made");
    let plan = &cut.plan;
    let name = plan.file_name();
    let file = receipt
        .files
        .iter()
        .find(|file| file.path == name)
        .ok_or_else(differs)?;
    if receipt.fingerprint != request.fingerprint
        || receipt.manifest_sha256 != request.manifest_sha256
        || (receipt.width, receipt.height, receipt.frames) != (plan.width, plan.height, plan.frames)
        || (receipt.fps_num, receipt.fps_den) != (plan.fps_num, plan.fps_den)
    {
        return Err(differs());
    }
    let path = format!("{}/{name}", result_folder(request));
    let absolute = output.join(&path);
    if is_link_or_reparse(&fs::symlink_metadata(&absolute).map_err(|_| differs())?) {
        return Err(differs());
    }
    let mut hash = Sha256::new();
    let mut source = fs::File::open(&absolute).map_err(|_| differs())?;
    let bytes = io::copy(&mut source, &mut hash).map_err(|_| differs())?;
    if bytes != file.bytes || hex::encode(hash.finalize()) != file.sha256 {
        return Err(differs());
    }
    Ok(WebVideo {
        path,
        sha256: file.sha256.clone(),
        bytes,
        width: plan.width,
        height: plan.height,
        frames: plan.frames,
        fps_num: plan.fps_num,
        fps_den: plan.fps_den,
        has_sound: receipt.has_sound,
        fingerprint: request.fingerprint.clone(),
        runtime,
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use motionwright_domain::{Change, Project};
    use motionwright_web_scene::{Moments, compile_cut, compile_look};
    use std::{cell::RefCell, os::unix::fs::PermissionsExt};

    /// Answers like the engine: a job runs for two looks and then publishes its
    /// folder. `trouble.json` names scenes, by order, that stop or cannot render.
    const ENGINE: &str = r#"#!/usr/bin/env python3
import hashlib, json, pathlib, sys
root = pathlib.Path(__file__).resolve().parent
web = root / "output" / "web"
command = sys.argv[sys.argv.index("execute") + 1]
args = json.loads(sys.argv[sys.argv.index("--args-json") + 1])
with (root / "calls").open("a") as calls:
    calls.write(command.rsplit(".", 1)[1] + "\n")
name = command.rsplit(".", 1)[1]
LOCK = "c" * 64

def job(ref):
    return root / ("job-" + ref + ".json")

def view(request, state, done=0, total=0, receipt=None, problem=None):
    folder = "web/results/%s-%s-%s" % (request["work"], request["fingerprint"], LOCK[:16])
    return {"job_ref": request["attempt_id"], "work": request["work"], "fingerprint": request["fingerprint"],
            "state": state, "done": done, "total": total, "directory": folder if receipt else None,
            "receipt": receipt, "problem": problem}

def publish(request):
    kind = request["work"]
    source = web / "sources" / (kind + "-" + request["fingerprint"])
    raw = (source / ("motionwright-" + kind + ".json")).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == request["manifest_sha256"]
    made = json.loads(raw)
    made = made["plan"] if kind == "cut" else made
    folder = web / "results" / ("%s-%s-%s" % (kind, request["fingerprint"], LOCK[:16]))
    folder.mkdir(parents=True, exist_ok=True)
    if kind == "look":
        files = []
        for index, at in enumerate(made["seconds"]):
            data = b"picture at %f" % at
            (folder / ("still-%02d.jpg" % (index + 1))).write_bytes(data)
            files.append({"path": "still-%02d.jpg" % (index + 1), "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)})
        receipt = {"schema": "test", "fingerprint": request["fingerprint"], "manifest_sha256": request["manifest_sha256"],
                   "runtime_lock_sha256": LOCK, "width": 1280, "height": 720, "frames": len(files), "fps_num": 30, "fps_den": 1,
                   "has_sound": False, "problems": ["title is not defined"], "files": files}
        (folder / "receipt.json").write_text(json.dumps(receipt))
        return view(request, "succeeded", len(files), len(files), receipt)
    file, data = ("video.mp4" if kind == "cut" else "picture.mp4"), request["fingerprint"].encode()
    (folder / file).write_bytes(data)
    receipt = {"schema": "test", "fingerprint": request["fingerprint"], "manifest_sha256": request["manifest_sha256"],
               "runtime_lock_sha256": LOCK, "width": made["width"], "height": made["height"], "frames": made["frames"],
               "fps_num": made["fps_num"], "fps_den": made["fps_den"], "has_sound": False,
               "files": [{"path": file, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}]}
    (folder / "receipt.json").write_text(json.dumps(receipt))
    return view(request, "succeeded", made["frames"], made["frames"], receipt)

def trouble(request):
    known = json.loads((root / "trouble.json").read_text())
    return known.get(request["fingerprint"])

if name == "runtime":
    data = {"runtime_lock_sha256": LOCK, "engine_version": "1", "browser_version": "1", "ffmpeg_version": "1"}
elif name == "start":
    folder = web / "results" / ("%s-%s-%s" % (args["work"], args["fingerprint"], LOCK[:16]))
    if folder.is_dir():
        receipt = json.loads((folder / "receipt.json").read_text())
        data = view(args, "succeeded", receipt["frames"], receipt["frames"], receipt)
    else:
        job(args["attempt_id"]).write_text(json.dumps({"request": args, "looks": 0}))
        data = view(args, "running")
elif name == "status":
    saved = json.loads(job(args["job_ref"]).read_text())
    saved["looks"] += 1
    job(args["job_ref"]).write_text(json.dumps(saved))
    request, wrong = saved["request"], trouble(saved["request"])
    if saved["looks"] == 1:
        data = view(request, "running", 5, 10)
    elif wrong == "fails":
        data = view(request, "failed", problem={"code": "scene_did_not_render", "detail": "title is not defined"})
    elif wrong == "stops":
        (root / "trouble.json").write_text("{}")
        data = view(request, "interrupted", 7, 10)
    else:
        data = publish(request)
else:
    data = view(json.loads(job(args["job_ref"]).read_text())["request"], "cancelled")
print(json.dumps({"ok": True, "request_id": "r", "command": command, "data": data, "error": None, "warnings": [],
    "execution": {"backend": "driver:hyperframes", "duration_ms": 1, "policy_decision": "allow",
        "fallbacks_attempted": [], "dry_run": False, "provenance": {"provider": "driver:hyperframes",
        "source": "driver", "provider_version": "test", "capability_version": "1",
        "descriptor_sha256": "ab" * 32, "untrusted_metadata": False, "catalog_revision": 1,
        "execution_provider": "driver:hyperframes", "provider_generation": 1}}}))
"#;

    struct Fixture {
        root: tempfile::TempDir,
        client: ProductionClient,
        project: Project,
    }

    fn fixture() -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().canonicalize().unwrap();
        fs::create_dir(path.join("output")).unwrap();
        for (name, body) in [
            ("engine", ENGINE.as_bytes()),
            ("broker.sock", b"".as_slice()),
            ("session.json", b"{}"),
            ("trouble.json", b"{}"),
        ] {
            fs::write(path.join(name), body).unwrap();
        }
        for (name, mode) in [
            ("engine", 0o700),
            ("session.json", 0o600),
            ("output", 0o700),
        ] {
            fs::set_permissions(path.join(name), fs::Permissions::from_mode(mode)).unwrap();
        }
        let mut project = Project::new("Launch").unwrap();
        for name in ["Opening", "Product", "Closing"] {
            project
                .apply_change(&Change::AddScene {
                    name: name.into(),
                    objective: String::new(),
                    duration_seconds: 2,
                })
                .unwrap();
        }
        let client = ProductionClient::new(ProductionConnection {
            schema: CONNECTION_SCHEMA.into(),
            executable: path.join("engine"),
            executable_sha256: hex::encode(Sha256::digest(ENGINE)),
            socket: path.join("broker.sock"),
            session_file: path.join("session.json"),
            output_root: path.join("output"),
            resource: project.resource_key(),
        })
        .unwrap();
        Fixture {
            root,
            client,
            project,
        }
    }

    impl Fixture {
        fn cut(&self) -> Cut {
            compile_cut(&self.project, self.project.deliverables[0].id).unwrap()
        }
        fn trouble(&self, scene: usize, kind: &str) {
            let cut = self.cut();
            fs::write(
                self.root.path().join("trouble.json"),
                json!({cut.scenes[scene].fingerprint.clone(): kind}).to_string(),
            )
            .unwrap();
        }
        fn calls(&self, name: &str) -> usize {
            let calls = fs::read_to_string(self.root.path().join("calls")).unwrap();
            calls.lines().filter(|line| *line == name).count()
        }
        async fn make(&self) -> (Outcome<WebVideo>, Vec<WebCutProgress>) {
            let seen = RefCell::new(Vec::new());
            let made = self
                .client
                .make_web_cut(
                    &self.cut(),
                    |_| Ok(io::empty()),
                    2,
                    |progress| seen.borrow_mut().push(progress.clone()),
                    || false,
                )
                .await;
            (made, seen.into_inner())
        }
    }

    #[tokio::test]
    async fn a_video_without_voice_is_made_and_only_changed_scenes_are_recorded_again() {
        let mut fixture = fixture();
        let (video, progress) = fixture.make().await;
        let video = video.unwrap();
        assert_eq!((video.frames, video.has_sound), (180, false));
        assert!(
            fixture
                .client
                .connection
                .output_root
                .join(&video.path)
                .is_file()
        );
        assert_eq!(fixture.calls("start"), 4);
        let last = progress.last().unwrap();
        assert!(
            last.clips
                .iter()
                .all(|clip| clip.state == WebClipState::Ready)
        );
        assert_eq!((last.joined, last.total), (180, 180));
        assert!(
            progress
                .iter()
                .any(|step| { step.clips.iter().filter(|clip| clip.done == 5).count() == 2 })
        );

        // The same video again, without recording anything.
        let looks = fixture.calls("status");
        assert_eq!(fixture.make().await.0.unwrap(), video);
        assert_eq!(fixture.calls("status"), looks);

        let scene_id = fixture.project.scenes[1].id;
        fixture
            .project
            .apply_change(&Change::SetFreeSceneSource {
                scene_id,
                author: motionwright_domain::FreeSceneAuthor::Person,
                note: String::new(),
                source: Box::new(motionwright_domain::FreeSceneSource {
                    engine: motionwright_domain::FreeSceneEngine::Html,
                    entry: "index.html".into(),
                    files: vec![motionwright_domain::FreeSceneFile {
                        path: "index.html".into(),
                        text: "<h1>New</h1>".into(),
                    }],
                    assets: vec![],
                    parts: vec![],
                    controls: vec![],
                }),
            })
            .unwrap();
        let changed = fixture.make().await.0.unwrap();
        assert_ne!(changed.fingerprint, video.fingerprint);
        // One scene and the joined video, two looks each.
        assert_eq!(fixture.calls("status"), looks + 4);
    }

    #[tokio::test]
    async fn an_interrupted_scene_continues_and_a_broken_one_is_named() {
        let fixture = fixture();
        fixture.trouble(0, "stops");
        fixture.make().await.0.unwrap();
        assert_eq!(fixture.calls("start"), 5);

        let fixture = self::fixture();
        fixture.trouble(1, "fails");
        let WebCutError::Scene { scene_id, problem } = fixture.make().await.0.unwrap_err() else {
            panic!("the scene that cannot render must be named");
        };
        assert_eq!(scene_id, fixture.project.scenes[1].id);
        assert_eq!(problem.detail, "title is not defined");
    }

    #[tokio::test]
    async fn a_scene_is_looked_at_with_the_problems_its_page_reported() {
        let fixture = fixture();
        let project = &fixture.project;
        let look = compile_look(
            project,
            project.deliverables[0].id,
            project.scenes[0].id,
            Moments::At(&[1.0, 0.0, 99.0]),
        )
        .unwrap();
        let seen = fixture
            .client
            .look_at_web_scene(&look, |_| Ok(io::empty()), || false)
            .await
            .unwrap();
        // In order, and never past the last frame of a two second scene.
        assert_eq!(
            seen.stills
                .iter()
                .map(|still| still.seconds)
                .collect::<Vec<_>>(),
            [0.0, 1.0, 1.967]
        );
        assert_eq!(seen.stills[1].jpeg, b"picture at 1.000000");
        assert_eq!(seen.problems, ["title is not defined"]);
    }

    #[tokio::test]
    async fn stopping_ends_every_job() {
        let fixture = fixture();
        let looks = std::cell::Cell::new(0);
        let stopped = fixture
            .client
            .make_web_cut(
                &fixture.cut(),
                |_| Ok(io::empty()),
                2,
                |_| looks.set(looks.get() + 1),
                || looks.get() > 3,
            )
            .await;
        assert!(matches!(stopped, Err(WebCutError::Cancelled)));
        assert_eq!(fixture.calls("cancel"), 2);
    }
}
