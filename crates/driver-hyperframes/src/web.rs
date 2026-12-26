//! Clips of web scenes and the video that joins them, as Host-owned jobs.
//!
//! The application writes content-addressed folders under the output grant and
//! names them here. The adapter in the sealed runtime does the work: it checks
//! every byte, records or joins, and publishes a finished folder at once.
use crate::{
    Error, ErrorCode, Result,
    driver::{literal, node_arguments},
    model::{
        self,
        web::{
            ADAPTER, RESULTS, SOURCES, WebJobView, WebProblem, WebReceipt, WebRuntime,
            WebStartArgs, WebState,
        },
    },
    store::{self, relative},
};
use semwright_driver_sdk::{
    DriverExecutionContext, RuntimeToolArg, RuntimeToolCwd, RuntimeToolJob, RuntimeToolJobStatus,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

pub const LAUNCH_SOURCE: &str = "import{pathToFileURL}from'node:url';import{join}from'node:path';await(await import(pathToFileURL(join(process.argv[1],'motionwright-web-cut.mjs')).href)).main()";
const JOBS: &str = "web/jobs";
/// The longest a Host job may last. A longer scene continues in the next one.
const JOB_LIMIT: Duration = Duration::from_secs(3_600);
const BINDING_SCHEMA: &str = "motionwright.web-job-binding/1";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Binding {
    schema: String,
    session_sha256: String,
    request: WebStartArgs,
    /// Absent when the work was already finished.
    job: Option<RuntimeToolJob>,
}

/// What the adapter reports while it works.
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Progress {
    #[serde(rename = "state")]
    _state: String,
    done: u64,
    total: u64,
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    detail: String,
}

fn attempt(value: &str) -> bool {
    (1..=96).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn result_directory(request: &WebStartArgs) -> String {
    format!(
        "{RESULTS}/{}-{}-{}",
        request.work.name(),
        request.fingerprint,
        &request.runtime_lock_sha256[..16]
    )
}

/// The jobs one driver starts in its output grant.
pub(crate) struct WebJobs<'a> {
    pub runtime: &'a Path,
    pub output: &'a Path,
}

impl WebJobs<'_> {
    fn directory(&self, name: &str) -> Result<PathBuf> {
        let path = store::join_relative(self.output, name);
        fs::create_dir_all(&path).map_err(|_| {
            Error::new(
                ErrorCode::Unavailable,
                "The video work folder could not be prepared",
            )
        })?;
        store::canonical_root(path)
    }

    /// A finished folder, or nothing. Its receipt is written last, so a folder
    /// without a matching one is never reported as done.
    fn finished(&self, request: &WebStartArgs) -> Result<Option<WebReceipt>> {
        let folder = store::join_relative(self.output, &result_directory(request));
        if !folder.is_dir() {
            return Ok(None);
        }
        let receipt: WebReceipt =
            serde_json::from_slice(&store::regular(&folder.join("receipt.json"), 1024 * 1024)?)?;
        let whole = receipt.schema == request.work.receipt_schema()
            && receipt.fingerprint == request.fingerprint
            && receipt.runtime_lock_sha256 == request.runtime_lock_sha256
            && receipt.frames > 0
            && !receipt.files.is_empty()
            && receipt.files.iter().all(|file| {
                relative(&file.path)
                    && model::sha_valid(&file.sha256)
                    && fs::symlink_metadata(store::join_relative(&folder, &file.path))
                        .is_ok_and(|found| found.is_file() && found.len() == file.bytes)
            });
        if !whole {
            return Err(Error::new(
                ErrorCode::Conflict,
                "A finished clip or video is no longer complete",
            ));
        }
        Ok(Some(receipt))
    }

    fn view(&self, request: &WebStartArgs, state: WebState) -> WebJobView {
        WebJobView {
            job_ref: request.attempt_id.clone(),
            work: request.work,
            fingerprint: request.fingerprint.clone(),
            state,
            done: 0,
            total: 0,
            directory: None,
            receipt: None,
            problem: None,
        }
    }

    fn succeeded(&self, request: &WebStartArgs, receipt: WebReceipt) -> WebJobView {
        WebJobView {
            done: receipt.frames,
            total: receipt.frames,
            directory: Some(result_directory(request)),
            receipt: Some(receipt),
            ..self.view(request, WebState::Succeeded)
        }
    }

    fn binding_path(&self, id: &str) -> Result<PathBuf> {
        if !attempt(id) {
            return Err(Error::invalid("Video work identity is not a bounded slug"));
        }
        Ok(self.directory(JOBS)?.join(format!("{id}.json")))
    }

    pub fn describe(&self) -> Result<WebRuntime> {
        let bytes = store::regular(&self.runtime.join("runtime-lock.json"), 8 * 1024 * 1024)?;
        let lock: store::RuntimeLock = serde_json::from_slice(&bytes)?;
        lock.validate()?;
        if !lock.files.iter().any(|file| file.path == ADAPTER) {
            return Err(Error::new(
                ErrorCode::Unsupported,
                "The installed renderer is older than free scenes",
            ));
        }
        Ok(WebRuntime {
            runtime_lock_sha256: model::sha(&bytes),
            engine_version: lock.hyperframes_version,
            browser_version: lock.browser_version,
            ffmpeg_version: lock.ffmpeg_version,
        })
    }

    pub async fn start(
        &self,
        request: WebStartArgs,
        context: &DriverExecutionContext,
    ) -> Result<WebJobView> {
        if !model::sha_valid(&request.fingerprint)
            || !model::sha_valid(&request.manifest_sha256)
            || !model::sha_valid(&request.runtime_lock_sha256)
        {
            return Err(Error::invalid("Video work digests are not valid"));
        }
        let binding_path = self.binding_path(&request.attempt_id)?;
        let session_sha256 = model::sha(context.session().as_bytes());
        // The adapter verifies the whole closure. This only refuses early.
        let lock = store::regular(&self.runtime.join("runtime-lock.json"), 8 * 1024 * 1024)?;
        if model::sha(&lock) != request.runtime_lock_sha256 {
            return Err(Error::new(
                ErrorCode::Unsupported,
                "Exact admitted HyperFrames runtime lock is absent",
            ));
        }
        if let Some(receipt) = self.finished(&request)? {
            let view = self.succeeded(&request, receipt);
            store::fresh_json(
                &binding_path,
                &Binding {
                    schema: BINDING_SCHEMA.into(),
                    session_sha256,
                    request,
                    job: None,
                },
            )?;
            return Ok(view);
        }
        self.directory(SOURCES)?;
        self.directory(RESULTS)?;
        context.check_cancelled()?;
        let mount = |mount: &str| RuntimeToolArg::MountPath {
            mount: mount.into(),
            relative: String::new(),
        };
        let input = serde_json::to_vec(&json!({
            "schema": request.work.request_schema(),
            "fingerprint": request.fingerprint,
            "manifest_sha256": request.manifest_sha256,
            "runtime_lock_sha256": request.runtime_lock_sha256,
            "attempt_id": request.attempt_id,
        }))?;
        let job = context
            .start_runtime_tool_job_args(
                "hyperframes-node",
                node_arguments(vec![
                    literal("--input-type=module"),
                    literal("--eval"),
                    literal(LAUNCH_SOURCE),
                    mount("runtime"),
                    mount("output"),
                ]),
                input,
                JOB_LIMIT,
                Some(RuntimeToolCwd {
                    mount: "output".into(),
                    relative: String::new(),
                }),
            )
            .await
            .map_err(Error::uncertain)?;
        let view = self.view(&request, WebState::Running);
        store::fresh_json(
            &binding_path,
            &Binding {
                schema: BINDING_SCHEMA.into(),
                session_sha256,
                request,
                job: Some(job),
            },
        )
        .map_err(Error::uncertain)?;
        Ok(view)
    }

    fn binding(&self, id: &str, context: &DriverExecutionContext) -> Result<Binding> {
        let binding: Binding =
            serde_json::from_slice(&store::regular(&self.binding_path(id)?, 64 * 1024)?)?;
        if binding.schema != BINDING_SCHEMA
            || binding.request.attempt_id != id
            || binding.session_sha256 != model::sha(context.session().as_bytes())
        {
            return Err(Error::new(
                ErrorCode::PermissionDenied,
                "Video work belongs to another owner session",
            ));
        }
        Ok(binding)
    }

    fn progress(&self, id: &str) -> Progress {
        let path = store::join_relative(self.output, RESULTS)
            .join(format!("attempt-{id}"))
            .join("progress.json");
        store::regular(&path, 64 * 1024)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn observe(&self, binding: &Binding, status: RuntimeToolJobStatus) -> Result<WebJobView> {
        let request = &binding.request;
        // The folder is the truth: another attempt may have finished it.
        if status.terminal()
            && let Some(receipt) = self.finished(request)?
        {
            return Ok(self.succeeded(request, receipt));
        }
        let progress = self.progress(&request.attempt_id);
        let state = match status {
            RuntimeToolJobStatus::Running | RuntimeToolJobStatus::Cancelling => WebState::Running,
            RuntimeToolJobStatus::Cancelled => WebState::Cancelled,
            RuntimeToolJobStatus::Succeeded { .. } if progress.code.is_some() => WebState::Failed,
            RuntimeToolJobStatus::Succeeded { .. } | RuntimeToolJobStatus::Failed { .. } => {
                WebState::Interrupted
            }
        };
        Ok(WebJobView {
            done: progress.done,
            total: progress.total,
            problem: progress
                .code
                .filter(|_| state == WebState::Failed)
                .map(|code| WebProblem {
                    code,
                    detail: progress.detail,
                }),
            ..self.view(request, state)
        })
    }

    pub async fn status(&self, id: &str, context: &DriverExecutionContext) -> Result<WebJobView> {
        let binding = self.binding(id, context)?;
        let Some(job) = &binding.job else {
            return self.finished(&binding.request)?.map_or_else(
                || {
                    Err(Error::new(
                        ErrorCode::NotFound,
                        "A finished clip or video was removed",
                    ))
                },
                |receipt| Ok(self.succeeded(&binding.request, receipt)),
            );
        };
        match context.runtime_tool_job_status(job).await {
            Ok(status) => self.observe(&binding, status),
            // The Host reports an ended job once.
            Err(error) if error.code == ErrorCode::NotFound => {
                self.observe(&binding, RuntimeToolJobStatus::Failed { error })
            }
            Err(error) => Err(error),
        }
    }

    pub async fn cancel(&self, id: &str, context: &DriverExecutionContext) -> Result<WebJobView> {
        let binding = self.binding(id, context)?;
        match &binding.job {
            Some(job) => {
                let status = context.cancel_runtime_tool_job(job).await?;
                self.observe(&binding, status)
            }
            None => self.status(id, context).await,
        }
    }
}

pub(crate) fn value(view: impl Serialize) -> Result<Value> {
    Ok(serde_json::to_value(view)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use model::web::{WebFile, WebWork};

    fn request() -> WebStartArgs {
        WebStartArgs {
            work: WebWork::Scene,
            fingerprint: "a".repeat(64),
            manifest_sha256: "b".repeat(64),
            runtime_lock_sha256: "c".repeat(64),
            attempt_id: "scene-1".into(),
        }
    }

    fn binding() -> Binding {
        Binding {
            schema: BINDING_SCHEMA.into(),
            session_sha256: "d".repeat(64),
            request: request(),
            job: None,
        }
    }

    fn finish(output: &Path, picture: &[u8]) {
        let folder = output.join(result_directory(&request()));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("picture.mp4"), picture).unwrap();
        let receipt = WebReceipt {
            schema: WebWork::Scene.receipt_schema().into(),
            fingerprint: request().fingerprint,
            manifest_sha256: request().manifest_sha256,
            runtime_lock_sha256: request().runtime_lock_sha256,
            width: 1920,
            height: 1080,
            frames: 90,
            fps_num: 30,
            fps_den: 1,
            has_sound: false,
            problems: Vec::new(),
            files: vec![WebFile {
                path: "picture.mp4".into(),
                sha256: model::sha(b"picture"),
                bytes: 7,
            }],
        };
        fs::write(
            folder.join("receipt.json"),
            serde_json::to_vec(&receipt).unwrap(),
        )
        .unwrap();
    }

    fn report(output: &Path, progress: Value) {
        let folder = output.join(RESULTS).join("attempt-scene-1");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("progress.json"), progress.to_string()).unwrap();
    }

    fn ended() -> RuntimeToolJobStatus {
        RuntimeToolJobStatus::Failed {
            error: Error::new(ErrorCode::Timeout, "deadline"),
        }
    }

    #[test]
    fn a_job_is_done_only_when_its_whole_folder_is() {
        let root = tempfile::tempdir().unwrap();
        let output = root.path().canonicalize().unwrap();
        let jobs = WebJobs {
            runtime: &output,
            output: &output,
        };
        report(&output, json!({"state":"rendering","done":40,"total":90}));
        let view = jobs
            .observe(&binding(), RuntimeToolJobStatus::Running)
            .unwrap();
        assert_eq!(
            (view.state, view.done, view.total),
            (WebState::Running, 40, 90)
        );
        // Stopped by the deadline: the same work can continue.
        let view = jobs.observe(&binding(), ended()).unwrap();
        assert_eq!((view.state, view.problem), (WebState::Interrupted, None));

        finish(&output, b"picture");
        let view = jobs.observe(&binding(), ended()).unwrap();
        assert_eq!((view.state, view.done), (WebState::Succeeded, 90));
        assert_eq!(view.directory.unwrap(), result_directory(&request()));

        finish(&output, b"changed!");
        assert_eq!(
            jobs.finished(&request()).unwrap_err().code,
            ErrorCode::Conflict
        );
    }

    #[test]
    fn a_scene_that_cannot_render_says_why() {
        let root = tempfile::tempdir().unwrap();
        let output = root.path().canonicalize().unwrap();
        let jobs = WebJobs {
            runtime: &output,
            output: &output,
        };
        report(
            &output,
            json!({"state":"failed","done":0,"total":0,"code":"scene_did_not_render","detail":"x is not defined"}),
        );
        let output = semwright_driver_sdk::ToolExecutionOutput {
            exit_code: 1,
            stdout: Vec::new(),
            stderr: Vec::new(),
        };
        let view = jobs
            .observe(&binding(), RuntimeToolJobStatus::Succeeded { output })
            .unwrap();
        assert_eq!(view.state, WebState::Failed);
        assert_eq!(view.problem.unwrap().detail, "x is not defined");
    }

    #[test]
    fn work_names_stay_inside_their_folder() {
        for id in ["", "../x", "A", "a/b", "a.json"] {
            assert!(!attempt(id), "{id}");
        }
        assert!(attempt("cut-0199-a"));
    }
}
