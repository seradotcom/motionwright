#![cfg(target_os = "windows")]
//! Real HyperFrames render through the Windows Driver Host sandbox
//! (AppContainer/LPAC + Job): sealed driver, Host-mediated Node tool, pinned
//! runtime closure with Chromium and FFmpeg, PNG frames in the granted output.
use motionwright_driver_hyperframes::{model, store};
use semwright_backend_api::{Context, ProvidedCapability, Provider};
use semwright_driver_host::DriverProvider;
use semwright_driver_sdk_windows::Manifest;
use semwright_policy::FilesystemGrant;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;

fn digest(path: &Path) -> String {
    hex::encode(Sha256::digest(std::fs::read(path).unwrap()))
}

/// The Host refuses executables whose DACL lets other principals change them.
/// One inherited owner entry over the whole tree keeps the sandbox grant that
/// the Host adds later; a per-file `/inheritance:r` would drop it.
fn harden(path: &Path) {
    let user = std::env::var("USERNAME").expect("Windows USERNAME");
    let principal = match std::env::var("USERDOMAIN") {
        Ok(domain) if !domain.is_empty() => format!(r"{domain}\{user}"),
        _ => user,
    };
    let inherit = if path.is_dir() { "(OI)(CI)(F)" } else { "(F)" };
    let status = std::process::Command::new("icacls")
        .arg(path)
        .arg("/inheritance:r")
        .arg("/grant:r")
        .arg(format!("{principal}:{inherit}"))
        .status()
        .expect("run icacls");
    assert!(status.success(), "executable DACL hardening must succeed");
}

fn grant(name: &str, path: &Path, write: bool) -> FilesystemGrant {
    FilesystemGrant {
        name: name.into(),
        path: store::canonical(path).unwrap(),
        read: true,
        write,
    }
}

fn manifest(executable: &Path, node_sha256: &str) -> Manifest {
    serde_json::from_value(json!({
        "manifest_version":1,"protocol":7,"id":"hyperframes","version":"0.1.0",
        "publisher":"motionwright","executable":executable,
        "sha256":digest(executable),
        "application":{"desktop_id":null,"process_names":["node"],
            "supported_versions":["HyperFrames 0.8.181 (owner installed)"]},
        "transport":"stdio_v1",
        "mounts":[
            {"root":"runtime","read_only":true,"execute":true},
            {"root":"project","read_only":false,"execute":false},
            {"root":"output","read_only":false,"execute":false}],
        "system_config":[],"secrets":[],
        "tools":[{"root":"hyperframes-node-tool","name":"hyperframes-node",
            "sha256":node_sha256,"mounts":["runtime","project","output"],
            "system_config":[],"dependencies":["hyperframes-node-child"]},
            {"root":"hyperframes-node-child-tool","name":"hyperframes-node-child",
            "sha256":node_sha256,"mounts":[],"system_config":[],"dependencies":[]}],
        "network":false,"nvidia_gpu":false,"loopback_port":null,
        "resources":{"open_files":512,"processes":256,"cpu_seconds":300,
            "operation_cpu_seconds":0,"address_space_bytes":4294967296u64,
            "file_size_bytes":1073741824u64},
        "request_timeout_ms":300000,
        "interfaces":{"dynamic_capabilities":false,"cooperative_cancellation":false,
            "events":false,"health":true,"progress":false,"artifacts":false,
            "native_refs":false,"host_tools":true}}))
    .expect("HyperFrames Windows manifest")
}

async fn call(
    provider: &DriverProvider,
    caps: &[ProvidedCapability],
    name: &str,
    args: Value,
) -> semwright_types_windows::Result<Value> {
    let capability = caps
        .iter()
        .find(|cap| cap.descriptor.name == name)
        .unwrap_or_else(|| panic!("missing capability {name}"));
    Provider::execute(
        provider,
        &Context {
            session: "hyperframes-windows-live".into(),
            request_id: semwright_types_windows::unique_id(),
            cancellation: CancellationToken::new(),
        },
        &capability.descriptor,
        &args,
    )
    .await
}

fn composition() -> Value {
    let clips = [
        (0, 30, 40, 40, 240, 120, "#E53935", 1000, 0),
        (0, 30, 100, 70, 120, 60, "#FFFFFF", 500, 1),
        (30, 60, 320, 180, 240, 120, "#1E88E5", 1000, 0),
        (30, 60, 380, 210, 120, 60, "#FFFFFF", 500, 1),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, (start, end, x, y, width, height, fill, opacity, z))| {
        json!({"id":format!("node-{:032x}",i+1),"start_frame":start,
            "end_frame_exclusive":end,"x":x,"y":y,"width":width,"height":height,
            "fill":fill,"opacity_milli":opacity,"z_index":z})
    })
    .collect::<Vec<_>>();
    json!({"schema":"semwright.hyperframes.composition/1",
        "binding":{"project_resource":"project:00000000-0000-4000-8000-000000000001",
            "generation":"00000000-0000-4000-8000-000000000002",
            "revision":4,"deliverable_id":"00000000-0000-4000-8000-000000000003"},
        "width":640,"height":360,"fps":30,"frame_count":60,
        "background":"#101820","clips":clips})
}

/// Copy the attempt's own records (never the frames) for the workflow artifact.
fn keep_evidence(output: &Path) {
    let Some(target) = std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_EVIDENCE") else {
        return;
    };
    let target = PathBuf::from(target);
    std::fs::create_dir_all(&target).unwrap();
    for attempt in std::fs::read_dir(output).into_iter().flatten().flatten() {
        for entry in std::fs::read_dir(attempt.path())
            .into_iter()
            .flatten()
            .flatten()
        {
            let path = entry.path();
            if path.is_file() {
                let name = format!(
                    "{}-{}",
                    attempt.file_name().to_string_lossy(),
                    entry.file_name().to_string_lossy()
                );
                let _ = std::fs::copy(&path, target.join(name.as_str()));
                // Small records and logs go to the job log too, so a failed
                // attempt can be read without downloading the artifact.
                if let Ok(bytes) = std::fs::read(&path)
                    && bytes.len() <= 16 * 1024
                {
                    println!(
                        "--- evidence {name} ({} bytes)\n{}",
                        bytes.len(),
                        String::from_utf8_lossy(&bytes)
                    );
                }
            }
        }
    }
}

#[tokio::test]
#[ignore = "requires the pinned HyperFrames runtime closure on a Windows host"]
async fn real_hyperframes_render_runs_inside_windows_sandbox() {
    let runtime = PathBuf::from(
        std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_RUNTIME").expect("runtime root env"),
    );
    let node = PathBuf::from(
        std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_NODE").expect("Node tool env"),
    );
    harden(&node);
    harden(&runtime);
    let lock_sha256 = digest(&runtime.join("runtime-lock.json"));
    let binary = tempfile::tempdir().unwrap();
    let project = tempfile::tempdir().unwrap();
    let output = tempfile::tempdir().unwrap();
    let state = tempfile::tempdir().unwrap();
    let executable = binary.path().join("semwright-hyperframes-driver.exe");
    std::fs::copy(
        PathBuf::from(
            std::env::var_os("MOTIONWRIGHT_TEST_HYPERFRAMES_DRIVER").expect("driver binary env"),
        ),
        &executable,
    )
    .unwrap();
    harden(&executable);
    // The CLI child runs from its own sealed copy of the same Node: a Windows Host tool
    // cannot read or start its own image.
    let node_child = binary.path().join("hyperframes-node-child.exe");
    std::fs::copy(&node, &node_child).unwrap();
    harden(&node_child);

    let grants = vec![
        grant("project", project.path(), true),
        grant("output", output.path(), true),
        grant("runtime", &runtime, false),
        grant("hyperframes-node-tool", &node, false),
        grant("hyperframes-node-child-tool", &node_child, false),
    ];
    let helper = std::env::current_exe().expect("current test executable");
    let provider = DriverProvider::connect(
        manifest(&executable, &digest(&node)),
        state.path(),
        &helper,
        &grants,
        false,
    )
    .await
    .expect("Windows Driver Host connection");
    let caps = Provider::capabilities(provider.as_ref()).await.unwrap();
    let doctor = call(
        provider.as_ref(),
        &caps,
        "driver.hyperframes.doctor",
        json!({"runtime_lock_sha256":lock_sha256}),
    )
    .await
    .expect("doctor");
    println!("doctor: {doctor:#}");
    assert_eq!(doctor["runtime_lock_sha256"], lock_sha256);

    let composition = composition();
    let expected = model::compile(&serde_json::from_value(composition.clone()).unwrap())
        .unwrap()
        .inventory();
    let applied = call(
        provider.as_ref(),
        &caps,
        "driver.hyperframes.project.apply",
        json!({"composition":composition,"expected_fingerprint":null,"dry_run":false}),
    )
    .await
    .expect("apply");
    assert_eq!(applied["source"], serde_json::to_value(&expected).unwrap());

    let attempt = format!("windows-live-{}", &expected.fingerprint[..16]);
    let started = call(
        provider.as_ref(),
        &caps,
        "driver.hyperframes.render.start",
        json!({"fingerprint":expected.fingerprint,"runtime_lock_sha256":lock_sha256,
            "attempt_id":attempt}),
    )
    .await
    .expect("render start");
    let job = started["job_ref"].as_str().unwrap().to_owned();
    let deadline = Instant::now() + Duration::from_secs(360);
    let terminal = loop {
        assert!(Instant::now() < deadline, "HyperFrames job deadline");
        let status = call(
            provider.as_ref(),
            &caps,
            "driver.hyperframes.render.status",
            json!({"job_ref":job}),
        )
        .await;
        match status {
            Ok(status) if status["state"] == "running" || status["state"] == "cancelling" => {
                tokio::time::sleep(Duration::from_secs(1)).await
            }
            other => break other,
        }
    };
    keep_evidence(output.path());
    println!("terminal: {terminal:#?}");
    let terminal = terminal.expect("render status");
    assert_eq!(terminal["state"], "succeeded", "terminal: {terminal:#}");
    let frames = std::fs::read_dir(
        output
            .path()
            .join(format!("render-{attempt}"))
            .join("frames"),
    )
    .unwrap()
    .count();
    assert_eq!(frames, 60, "one PNG per frame");
    Provider::shutdown(provider.as_ref()).await.unwrap();
}
