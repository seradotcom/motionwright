//! The broker process: started without a window, reachable only by this person,
//! and gone when the application is, however the application ends.
use crate::{Error, Result};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread::JoinHandle,
    time::Duration,
};

const GOODBYE: Duration = Duration::from_secs(5);

fn without_window(command: &mut Command) {
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(
        command,
        windows_sys::Win32::System::Threading::CREATE_NO_WINDOW,
    );
    #[cfg(not(windows))]
    let _ = command;
}

/// Asks the broker one thing through its own client and tells whether it answered.
pub fn ask(client: &Path, endpoint: &Path, ticket: &Path, words: &[&str]) -> Result<bool> {
    let mut command = Command::new(client);
    command
        .arg("--socket")
        .arg(endpoint)
        .arg("--session-file")
        .arg(ticket)
        .args(words)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    without_window(&mut command);
    Ok(command.status()?.success())
}

/// Where the broker listens. The name of a Linux socket must stay short, so it
/// goes in this login's runtime folder, or in a private temporary one.
pub fn endpoint(session: &Path) -> Result<PathBuf> {
    #[cfg(windows)]
    {
        let name = session.file_name().unwrap_or_default().to_string_lossy();
        Ok(PathBuf::from(format!(
            r"\\.\pipe\semwright-motionwright-{name}"
        )))
    }
    #[cfg(not(windows))]
    {
        let name = session.file_name().unwrap_or_default().to_string_lossy();
        let base = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .filter(|folder| folder.is_absolute() && folder.is_dir())
            .unwrap_or_else(std::env::temp_dir);
        // The end of a session's name is its random part.
        let folder = base.join(format!(
            "motionwright-{}",
            &name[name.len().saturating_sub(12)..]
        ));
        crate::private(&folder)?;
        let socket = folder.join("broker.sock");
        if socket.as_os_str().len() > 100 {
            return Err(Error::Missing("a short enough runtime folder"));
        }
        Ok(socket)
    }
}

/// A pipe has no file to look at: asking is the only way to know.
pub fn is_open(endpoint: &Path) -> bool {
    cfg!(windows) || endpoint.exists()
}

#[derive(Debug)]
pub struct Broker {
    alive: Arc<Mutex<bool>>,
    endpoint: PathBuf,
    /// Dropping it is the order to stop.
    stop: Option<mpsc::Sender<()>>,
    keeper: Option<JoinHandle<()>>,
}

impl Broker {
    pub fn start(
        program: &Path,
        owner: &Path,
        endpoint: &Path,
        state: &Path,
        log: &Path,
    ) -> Result<Self> {
        let output = fs::File::create(log)?;
        let mut command = Command::new(program);
        command
            .arg("--config")
            .arg(owner)
            .arg("--socket")
            .arg(endpoint)
            .stdin(Stdio::null())
            .stdout(output.try_clone()?)
            .stderr(output)
            // The broker of this application never touches the desktop.
            .env_remove("DISPLAY")
            .env_remove("WAYLAND_DISPLAY")
            .env_remove("DBUS_SESSION_BUS_ADDRESS")
            .env_remove("SEMWRIGHT_MCP_UPSTREAMS");
        without_window(&mut command);
        #[cfg(windows)]
        command.env("SEMWRIGHT_DATA_DIR", state);
        #[cfg(unix)]
        {
            let runtime = endpoint
                .parent()
                .ok_or(Error::Missing("a runtime folder"))?;
            command
                .env("XDG_RUNTIME_DIR", runtime)
                .env("XDG_STATE_HOME", state);
        }
        let (alive, (stop, ordered), (told, started)) = (
            Arc::new(Mutex::new(true)),
            mpsc::channel::<()>(),
            mpsc::channel(),
        );
        let watched = alive.clone();
        // Linux ties a child to the thread that started it, so one thread keeps
        // the broker for as long as it lives.
        let keeper = std::thread::Builder::new()
            .name("local-engine".into())
            .spawn(move || {
                let kept = spawn(command);
                let kept = match kept {
                    Ok(kept) => {
                        let _ = told.send(Ok(()));
                        kept
                    }
                    Err(error) => {
                        let _ = told.send(Err(error));
                        return;
                    }
                };
                keep(kept, &ordered);
                *watched
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner()) = false;
            })?;
        started
            .recv()
            .map_err(|_| Error::NotStarted("It closed at once.".into()))??;
        Ok(Self {
            alive,
            endpoint: endpoint.to_path_buf(),
            stop: Some(stop),
            keeper: Some(keeper),
        })
    }

    pub fn is_alive(&self) -> bool {
        *self
            .alive
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl Drop for Broker {
    fn drop(&mut self) {
        drop(self.stop.take());
        if let Some(keeper) = self.keeper.take() {
            let _ = keeper.join();
        }
        #[cfg(unix)]
        if let Some(folder) = self.endpoint.parent() {
            let _ = fs::remove_dir_all(folder);
        }
        #[cfg(not(unix))]
        let _ = &self.endpoint;
    }
}

struct Kept {
    child: Child,
    /// Closing the job ends the broker and everything it started.
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}

#[cfg(unix)]
fn spawn(mut command: Command) -> std::io::Result<Kept> {
    #[cfg(target_os = "linux")]
    {
        let parent = std::process::id();
        // SAFETY: prctl, getppid and _exit are async-signal-safe and touch no
        // memory shared with the parent.
        unsafe {
            std::os::unix::process::CommandExt::pre_exec(&mut command, move || {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGTERM) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                if libc::getppid() as u32 != parent {
                    libc::_exit(1);
                }
                Ok(())
            });
        }
    }
    Ok(Kept {
        child: command.spawn()?,
    })
}

#[cfg(windows)]
fn spawn(mut command: Command) -> std::io::Result<Kept> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };
    // SAFETY: a new unnamed job; the handle is owned at once when it is valid.
    let job = unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        OwnedHandle::from_raw_handle(job)
    };
    // SAFETY: an all-zero limit structure is valid, and it outlives the call.
    let limited = unsafe {
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            std::mem::size_of_val(&limits) as u32,
        )
    };
    if limited == 0 {
        return Err(std::io::Error::last_os_error());
    }
    let mut child = command.spawn()?;
    // SAFETY: both handles are open and owned here. The broker starts nothing
    // before it has read its settings, so its children are born inside the job.
    if unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) } == 0 {
        let error = std::io::Error::last_os_error();
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok(Kept { child, _job: job })
}

/// Waits until the broker ends or the application asks it to.
fn keep(mut kept: Kept, ordered: &mpsc::Receiver<()>) {
    loop {
        if !matches!(kept.child.try_wait(), Ok(None)) {
            return;
        }
        match ordered.recv_timeout(Duration::from_millis(200)) {
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            _ => break,
        }
    }
    // On Linux the broker closes its own sandboxes when it is asked nicely.
    #[cfg(unix)]
    {
        // SAFETY: the child has not been waited for, so its id is still its own.
        unsafe { libc::kill(kept.child.id() as libc::pid_t, libc::SIGTERM) };
        let asked = std::time::Instant::now();
        while asked.elapsed() < GOODBYE {
            if !matches!(kept.child.try_wait(), Ok(None)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    #[cfg(not(unix))]
    let _ = GOODBYE;
    let _ = kept.child.kill();
    let _ = kept.child.wait();
}
