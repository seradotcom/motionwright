use motionwright_agent_bridge::detect::{DetectEnv, detect, probe_version};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

struct FakeEnv {
    dirs: Vec<PathBuf>,
    suffixes: Vec<String>,
    files: HashMap<PathBuf, &'static str>,
}

impl DetectEnv for FakeEnv {
    fn path_dirs(&self) -> Vec<PathBuf> {
        self.dirs.clone()
    }
    fn suffixes(&self) -> Vec<String> {
        self.suffixes.clone()
    }
    fn is_executable(&self, path: &Path) -> bool {
        self.files.contains_key(path)
    }
    fn version(&self, path: &Path) -> Option<String> {
        self.files.get(path).map(|version| (*version).to_owned())
    }
}

#[test]
fn windows_command_shims_are_found_and_missing_adapters_are_reported() {
    let npm = PathBuf::from(r"C:\Users\me\AppData\Roaming\npm");
    let env = FakeEnv {
        dirs: vec![PathBuf::from(r"C:\Windows"), npm.clone()],
        suffixes: vec![".exe".into(), ".cmd".into(), ".bat".into()],
        files: HashMap::from([
            (npm.join("claude.cmd"), "2.4.1 (Claude Code)"),
            (npm.join("gemini.cmd"), "0.58.0"),
            (npm.join("codex.cmd"), "codex-cli 1.2.0"),
            (npm.join("codex-acp.cmd"), "1.10.0"),
        ]),
    };
    let agents = detect(&env);
    let by_id = |id: &str| agents.iter().find(|agent| agent.id == id).unwrap();
    let claude = by_id("claude-code");
    assert!(
        claude.found && !claude.acp_ready,
        "Claude Code needs its adapter"
    );
    assert_eq!(claude.version.as_deref(), Some("2.4.1 (Claude Code)"));
    assert_eq!(
        claude.adapter_install_command.as_deref(),
        Some("npm install -g @agentclientprotocol/claude-agent-acp")
    );
    assert!(by_id("codex").acp_ready);
    assert!(by_id("gemini-cli").acp_ready, "native ACP needs no adapter");
    assert!(!by_id("opencode").found);
    assert_eq!(by_id("opencode").path, None);
}

#[cfg(unix)]
#[test]
fn the_version_probe_reads_one_line_and_gives_up_on_a_hanging_program() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let write = |name: &str, body: &str| {
        let path = dir.path().join(name);
        std::fs::write(&path, body).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    };
    let quick = write(
        "quick",
        "#!/bin/sh\nprintf '\\n  opencode 1.18.29\\nmore\\n'\n",
    );
    let slow = write("slow", "#!/bin/sh\nsleep 5\n");
    assert_eq!(
        probe_version(&quick, Duration::from_secs(3)).as_deref(),
        Some("opencode 1.18.29")
    );
    let started = std::time::Instant::now();
    assert_eq!(probe_version(&slow, Duration::from_millis(300)), None);
    assert!(started.elapsed() < Duration::from_secs(3));
}
