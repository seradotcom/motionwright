//! Finds agents installed on this computer.
//!
//! Detection looks for executables on PATH and in a few known user folders and
//! asks each for its version with fixed arguments, no shell and a short
//! timeout. It never reads credentials, configuration or tokens, never
//! installs anything, and sends nothing over the network.

use serde::Serialize;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CatalogAgent {
    pub id: &'static str,
    pub label: &'static str,
    pub executable: &'static str,
    /// How the Studio would start it over ACP: program and fixed arguments.
    pub acp_program: &'static str,
    pub acp_args: &'static [&'static str],
    /// Package that provides the ACP adapter, when the agent needs one.
    pub adapter_package: Option<&'static str>,
}

/// Data, not per-agent code. Adapter packages as listed in the ACP registry
/// (agentclientprotocol.com) in December 2026.
pub const CATALOG: &[CatalogAgent] = &[
    CatalogAgent {
        id: "claude-code",
        label: "Claude Code",
        executable: "claude",
        acp_program: "claude-agent-acp",
        acp_args: &[],
        adapter_package: Some("@agentclientprotocol/claude-agent-acp"),
    },
    CatalogAgent {
        id: "codex",
        label: "Codex",
        executable: "codex",
        acp_program: "codex-acp",
        acp_args: &[],
        adapter_package: Some("@agentclientprotocol/codex-acp"),
    },
    CatalogAgent {
        id: "gemini-cli",
        label: "Gemini CLI",
        executable: "gemini",
        acp_program: "gemini",
        acp_args: &["--acp"],
        adapter_package: None,
    },
    CatalogAgent {
        id: "opencode",
        label: "opencode",
        executable: "opencode",
        acp_program: "opencode",
        acp_args: &["acp"],
        adapter_package: None,
    },
    CatalogAgent {
        id: "copilot-cli",
        label: "Copilot CLI",
        executable: "copilot",
        acp_program: "copilot",
        acp_args: &["--acp"],
        adapter_package: None,
    },
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DetectedAgent {
    pub id: &'static str,
    pub label: &'static str,
    pub found: bool,
    pub path: Option<PathBuf>,
    pub version: Option<String>,
    /// Whether the ACP adapter (or the agent itself, when native) is present.
    pub acp_ready: bool,
    pub adapter_package: Option<&'static str>,
    pub adapter_install_command: Option<String>,
}

/// What detection may look at. Injected so tests can use fake executables.
pub trait DetectEnv {
    fn path_dirs(&self) -> Vec<PathBuf>;
    /// Executable suffixes to try, e.g. `[".exe", ".cmd", ".bat"]` on Windows
    /// or `[""]` elsewhere.
    fn suffixes(&self) -> Vec<String>;
    fn is_executable(&self, path: &Path) -> bool;
    fn version(&self, path: &Path) -> Option<String>;
}

pub fn find_executable(env: &dyn DetectEnv, name: &str) -> Option<PathBuf> {
    let suffixes = env.suffixes();
    env.path_dirs().into_iter().find_map(|dir| {
        suffixes
            .iter()
            .map(|suffix| dir.join(format!("{name}{suffix}")))
            .find(|candidate| env.is_executable(candidate))
    })
}

pub fn detect(env: &dyn DetectEnv) -> Vec<DetectedAgent> {
    CATALOG
        .iter()
        .map(|agent| {
            let path = find_executable(env, agent.executable);
            let version = path.as_deref().and_then(|path| env.version(path));
            let acp_ready = match agent.adapter_package {
                Some(_) => path.is_some() && find_executable(env, agent.acp_program).is_some(),
                None => path.is_some(),
            };
            DetectedAgent {
                id: agent.id,
                label: agent.label,
                found: path.is_some(),
                path,
                version,
                acp_ready,
                adapter_package: agent.adapter_package,
                adapter_install_command: agent
                    .adapter_package
                    .map(|package| format!("npm install -g {package}")),
            }
        })
        .collect()
}

/// The real computer.
pub struct SystemEnv {
    pub path: Option<OsString>,
    pub extra_dirs: Vec<PathBuf>,
}

impl SystemEnv {
    pub fn current() -> Self {
        let mut extra_dirs = Vec::new();
        let var = |name: &str| {
            std::env::var_os(name)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
        };
        if cfg!(windows) {
            if let Some(appdata) = var("APPDATA") {
                extra_dirs.push(appdata.join("npm"));
            }
            if let Some(local) = var("LOCALAPPDATA") {
                extra_dirs.push(local.join("Programs"));
            }
        } else if let Some(home) = var("HOME") {
            extra_dirs.push(home.join(".local/bin"));
            extra_dirs.push(home.join(".npm-global/bin"));
            extra_dirs.push(home.join(".opencode/bin"));
        }
        Self {
            path: std::env::var_os("PATH"),
            extra_dirs,
        }
    }
}

impl DetectEnv for SystemEnv {
    fn path_dirs(&self) -> Vec<PathBuf> {
        let mut dirs: Vec<PathBuf> = self
            .path
            .as_ref()
            .map(|path| std::env::split_paths(path).collect())
            .unwrap_or_default();
        dirs.extend(self.extra_dirs.iter().cloned());
        dirs.retain(|dir| dir.is_absolute());
        dirs
    }

    fn suffixes(&self) -> Vec<String> {
        if cfg!(windows) {
            vec![".exe".into(), ".cmd".into(), ".bat".into()]
        } else {
            vec![String::new()]
        }
    }

    fn is_executable(&self, path: &Path) -> bool {
        let Ok(metadata) = std::fs::metadata(path) else {
            return false;
        };
        if !metadata.is_file() {
            return false;
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            metadata.permissions().mode() & 0o111 != 0
        }
        #[cfg(not(unix))]
        {
            true
        }
    }

    fn version(&self, path: &Path) -> Option<String> {
        probe_version(path, Duration::from_secs(3))
    }
}

/// Runs `<path> --version` without a shell, stdin closed, and keeps the first
/// non-empty line of output (at most 4 KiB read, 120 characters kept).
pub fn probe_version(path: &Path, timeout: Duration) -> Option<String> {
    let mut child = Command::new(path)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(25))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut output = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        use std::io::Read;
        let _ = stdout.take(4096).read_to_end(&mut output);
    }
    let text = String::from_utf8_lossy(&output);
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| line.chars().filter(|c| !c.is_control()).take(120).collect())
}
