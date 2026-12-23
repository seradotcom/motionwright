//! Runs the render engine that comes with the application.
//!
//! Nobody has to set up a connection by hand: the application keeps the engine
//! in its own private folder, starts one private broker per open project and
//! writes the connection the rest of Motionwright already knows how to use.
//! The broker still decides what may run, inside the same sandbox as always.
mod broker;
mod config;
mod download;
mod install;
pub mod pack;

pub use install::{Progress, Stage};
pub use pack::Pack;

use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use uuid::Uuid;

/// A slow disk reads the whole engine once before the broker answers.
const START_LIMIT: Duration = Duration::from_secs(180);
const POLL: Duration = Duration::from_millis(100);
/// Held by whoever uses a session folder, for as long as it does.
const IN_USE: &str = "in-use";
const READY_COMMAND: &str = "driver.hyperframes.project.inspect";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Making videos on this system is not available yet.")]
    Unsupported,
    #[error("The render engine is incomplete: {0} is missing.")]
    Missing(&'static str),
    #[error("The render engine does not match this version of the application.")]
    Changed,
    #[error("The render engine did not start. {0}")]
    NotStarted(String),
    #[error("The download could not continue. Check the connection and try again.")]
    Offline,
    #[error("The download is paused.")]
    Stopped,
    #[error("Another Motionwright window is already downloading it.")]
    Busy,
    #[error("There is not enough free space on this computer.")]
    Full,
    #[error("The render engine folder could not be prepared.")]
    Folder(#[source] io::Error),
    #[error("The render engine folder could not be made private.")]
    Private,
}
impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Self::Full,
            _ => Self::Folder(error),
        }
    }
}
type Result<T> = std::result::Result<T, Error>;

/// The programs that ship inside the application.
#[derive(Debug, Clone)]
pub struct Programs {
    broker: PathBuf,
    client: PathBuf,
    driver: PathBuf,
    sandbox: Option<PathBuf>,
}

fn program(name: &str) -> String {
    format!("{name}{}", std::env::consts::EXE_SUFFIX)
}

fn regular(path: PathBuf, what: &'static str) -> Result<PathBuf> {
    match fs::symlink_metadata(&path) {
        Ok(found) if found.is_file() => Ok(path),
        _ => Err(Error::Missing(what)),
    }
}

impl Programs {
    pub fn in_folder(folder: &Path) -> Result<Self> {
        Ok(Self {
            broker: regular(folder.join(program("semwrightd")), "the broker")?,
            client: regular(folder.join(program("semwright")), "the broker client")?,
            driver: regular(
                folder.join(program("semwright-hyperframes-driver")),
                "the scene driver",
            )?,
            sandbox: if cfg!(target_os = "linux") {
                Some(regular(folder.join("semwright-sandbox"), "the sandbox")?)
            } else {
                None
            },
        })
    }

    fn each(&self) -> impl Iterator<Item = &PathBuf> {
        [&self.broker, &self.client, &self.driver]
            .into_iter()
            .chain(&self.sandbox)
    }
}

/// What an installed application carries: the programs, what the engine is made
/// of, and the parts too small to be worth a download.
#[derive(Debug, Clone)]
pub struct Shipped {
    pub programs: Programs,
    pub pack: Pack,
    pub parts: PathBuf,
}

impl Shipped {
    pub fn in_folder(folder: &Path) -> Result<Self> {
        let pack = regular(folder.join("scenes.json"), "its description")?;
        Ok(Self {
            programs: Programs::in_folder(folder)?,
            pack: Pack::read(&fs::read(pack)?)?,
            parts: folder.join("parts"),
        })
    }
}

/// An installed engine: the sealed runtime and the Node that runs it.
#[derive(Debug, Clone)]
pub struct Engine {
    runtime: PathBuf,
    node: PathBuf,
    lock: serde_json::Value,
}

impl Engine {
    /// `runtime/` and `tools/node`, as the runtime profile packages hold them.
    pub fn in_folder(folder: &Path) -> Result<Self> {
        let runtime = folder.join("runtime");
        let lock = regular(runtime.join("runtime-lock.json"), "the runtime list")?;
        let node = regular(folder.join("tools").join(program("node")), "Node")?;
        let lock = serde_json::from_slice::<serde_json::Value>(&fs::read(lock)?)
            .map_err(|_| Error::Changed)?;
        Ok(Self {
            runtime,
            node,
            lock,
        })
    }

    /// Whether every file is here and complete. The broker checks each one by
    /// digest before using it; this tells apart an engine to bring again, such as
    /// one that lost a program to an antivirus.
    fn is_whole(&self) -> Result<()> {
        let files = self.lock["files"].as_array().ok_or(Error::Changed)?;
        for file in files {
            let path = file["path"].as_str().ok_or(Error::Changed)?;
            let found = fs::symlink_metadata(self.runtime.join(path))
                .map_err(|_| Error::Missing("a file"))?;
            if !found.is_file() || Some(found.len()) != file["bytes"].as_u64() {
                return Err(Error::Changed);
            }
        }
        Ok(())
    }

    fn node_sha256(&self) -> Result<&str> {
        self.lock["node_sha256"].as_str().ok_or(Error::Changed)
    }
}

/// The private folder that holds everything the engine writes on this computer.
#[derive(Debug, Clone)]
pub struct Home {
    root: PathBuf,
}

/// A project's engine while it runs. Dropping it stops the broker and whatever
/// the broker was running; finished scenes stay on disk.
#[derive(Debug)]
pub struct Running {
    // The order matters: the broker closes before its folder is given up.
    broker: broker::Broker,
    _in_use: fs::File,
    connection: PathBuf,
}

impl Running {
    /// The connection file the rest of the application uses.
    pub fn connection(&self) -> &Path {
        &self.connection
    }

    pub fn is_alive(&self) -> bool {
        self.broker.is_alive()
    }
}

fn private(folder: &Path) -> Result<()> {
    if let Some(parent) = folder.parent() {
        fs::create_dir_all(parent)?;
    }
    semwright_platform_services::private_data_directory(folder).map_err(|_| Error::Private)
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    Ok(file.sync_all()?)
}

/// Copies a program into the private folder, where only this person can change it.
fn place(program: &Path, destination: &Path) -> Result<String> {
    fs::copy(program, destination)?;
    #[cfg(unix)]
    fs::set_permissions(
        destination,
        std::os::unix::fs::PermissionsExt::from_mode(0o500),
    )?;
    Ok(pack::sha256(destination)?)
}

impl Home {
    /// Outside of roaming folders: an engine is large and belongs to one computer.
    pub fn open(folder: &Path) -> Result<Self> {
        if !cfg!(any(target_os = "linux", target_os = "windows")) {
            return Err(Error::Unsupported);
        }
        private(folder)?;
        Ok(Self {
            root: plain(&fs::canonicalize(folder)?),
        })
    }

    /// The scenes and videos of a project stay here between sessions.
    fn work(&self, project: Uuid) -> PathBuf {
        self.root.join("work").join(project.simple().to_string())
    }

    /// Starts the project's broker and waits until the engine answers.
    pub fn start(
        &self,
        programs: &Programs,
        engine: &Engine,
        project: Uuid,
        resource: &str,
    ) -> Result<Running> {
        engine.is_whole()?;
        // Each start has its own folder: a broker that stopped badly leaves
        // nothing the next one could trip over.
        let sessions = self
            .root
            .join("sessions")
            .join(project.simple().to_string());
        self.forget_old(&sessions);
        let session = sessions.join(Uuid::now_v7().simple().to_string());
        let (bin, settings, state) = (
            session.join("bin"),
            session.join("settings"),
            session.join("state"),
        );
        for folder in [&session, &bin, &settings, &state] {
            private(folder)?;
        }
        let in_use = fs::File::create(session.join(IN_USE))?;
        in_use.lock()?;
        let work = self.work(project);
        let (sources, output) = (work.join("project"), work.join("output"));
        for folder in [&work, &sources, &output] {
            private(folder)?;
        }

        let mut placed = Vec::new();
        for program in programs.each() {
            let name = program.file_name().ok_or(Error::Missing("a program"))?;
            let destination = bin.join(name);
            let digest = place(program, &destination)?;
            placed.push((destination, digest));
        }
        let [
            (broker, _),
            (client, client_sha256),
            (driver, driver_sha256),
            ..,
        ] = &placed[..]
        else {
            return Err(Error::Missing("a program"));
        };
        let node = bin.join(program("hyperframes-node"));
        let node_sha256 = place(&engine.node, &node)?;
        if node_sha256 != engine.node_sha256()? {
            return Err(Error::Changed);
        }
        // A sandboxed Windows tool cannot start its own file, so it starts this copy.
        let node_child = if cfg!(windows) {
            let copy = bin.join(program("hyperframes-node-child"));
            place(&engine.node, &copy)?;
            Some(copy)
        } else {
            None
        };

        let manifest = settings.join("hyperframes-driver.json");
        let written = config::manifest(driver, driver_sha256, &node_sha256, node_child.is_some());
        write_private(&manifest, written.to_string().as_bytes())?;
        let runtime = plain(&fs::canonicalize(&engine.runtime)?);
        let mut folders = vec![
            config::Folder::read("runtime", &runtime),
            config::Folder::write("project", &sources),
            config::Folder::write("output", &output),
            config::Folder::read("hyperframes-node-tool", &node),
        ];
        if let Some(copy) = &node_child {
            folders.push(config::Folder::read("hyperframes-node-child-tool", copy));
        }
        let owner = settings.join("owner.toml");
        write_private(&owner, config::owner(&manifest, &folders)?.as_bytes())?;

        let endpoint = broker::endpoint(&session)?;
        let log = session.join("broker.log");
        let running = broker::Broker::start(broker, &owner, &endpoint, &state, &log)?;
        let ticket = settings.join("client.session");
        wait_until_ready(&running, client, &endpoint, &ticket, &log)?;

        let connection = settings.join("connection.json");
        let described = serde_json::json!({
            "schema": "motionwright-semwright-connection/1",
            "executable": client, "executable_sha256": client_sha256,
            "socket": endpoint, "session_file": ticket,
            "output_root": output, "resource": resource,
        });
        write_private(&connection, described.to_string().as_bytes())?;
        motionwright_native::production::ProductionConnection::load(&connection)
            .map_err(|error| Error::NotStarted(error.message.to_string()))?;
        Ok(Running {
            broker: running,
            _in_use: in_use,
            connection,
        })
    }

    /// Leftovers of earlier starts. Another window may still be using one.
    fn forget_old(&self, sessions: &Path) {
        for entry in fs::read_dir(sessions).into_iter().flatten().flatten() {
            let folder = entry.path();
            let in_use = fs::File::open(folder.join(IN_USE))
                .is_ok_and(|file| matches!(file.try_lock(), Err(fs::TryLockError::WouldBlock)));
            if !in_use {
                let _ = fs::remove_dir_all(folder);
            }
        }
    }
}

/// Windows writes a canonical path with a prefix the broker does not take.
fn plain(path: &Path) -> PathBuf {
    match path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path.to_path_buf(),
    }
}

/// The last words of the broker, for whoever has to find out why.
fn last_words(log: &Path) -> String {
    let text = fs::read(log).map_or(String::new(), |bytes| {
        String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(2000)..]).into_owned()
    });
    text.lines()
        .rfind(|line| !line.trim().is_empty())
        .unwrap_or("It closed without saying why.")
        .to_owned()
}

fn wait_until_ready(
    running: &broker::Broker,
    client: &Path,
    endpoint: &Path,
    ticket: &Path,
    log: &Path,
) -> Result<()> {
    let started = Instant::now();
    loop {
        if !running.is_alive() {
            return Err(Error::NotStarted(last_words(log)));
        }
        if broker::is_open(endpoint) {
            let asked = ["--json", "execute", READY_COMMAND, "--args-json", "{}"];
            if broker::ask(client, endpoint, ticket, &asked)? {
                return Ok(());
            }
        }
        if started.elapsed() > START_LIMIT {
            return Err(Error::NotStarted("It took too long to answer.".into()));
        }
        std::thread::sleep(POLL);
    }
}
