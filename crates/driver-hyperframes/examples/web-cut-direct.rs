//! Makes one prepared web cut through the real Driver Host and its sandbox.
//!
//! web-cut-direct <driver> <node> <sandbox helper> <runtime> <output> <state> <cut fingerprint>
//!
//! `<output>/web/sources` holds the folders `motionwright-web-scene` writes.
//! With `look` in place of the cut it takes the prepared still pictures.
#[cfg(target_os = "linux")]
mod linux {
    use motionwright_driver_hyperframes::model::{
        sha,
        web::{SOURCES, WebJobView, WebState},
    };
    use semwright_backend_api::{Context, ProvidedCapability, Provider};
    use semwright_driver_host::DriverProvider;
    use semwright_driver_sdk::Manifest;
    use semwright_policy::FilesystemGrant;
    use serde_json::{Value, json};
    use std::{
        fs,
        path::{Path, PathBuf},
        sync::Arc,
        time::{Duration, Instant},
    };
    use tokio_util::sync::CancellationToken;

    pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
    const TOGETHER: usize = 2;

    fn manifest(driver: &Path, node: &Path) -> Result<Manifest> {
        Ok(serde_json::from_value(json!({
            "manifest_version":1,"protocol":7,"id":"hyperframes","version":"0.1.0",
            "publisher":"motionwright","executable":driver,"sha256":sha(&fs::read(driver)?),
            "application":{"desktop_id":null,"process_names":["node"],
                "supported_versions":["HyperFrames 0.8.181 (owner installed)"]},
            "transport":"stdio_v1",
            "mounts":[
                {"root":"runtime","read_only":true,"execute":true},
                {"root":"project","read_only":false,"execute":false},
                {"root":"output","read_only":false,"execute":false}],
            "system_config":[],"secrets":[],
            "tools":[{"root":"hyperframes-node-tool","name":"hyperframes-node",
                "sha256":sha(&fs::read(node)?),"mounts":["runtime","project","output"],
                "system_config":[],"dependencies":[],
                "resources":{"open_files":1024,"processes":256,"cpu_seconds":86400,
                    "address_space_bytes":274877906944u64,"file_size_bytes":68719476736u64}}],
            "network":false,"nvidia_gpu":false,"loopback_port":null,
            "resources":{"open_files":1024,"processes":256,"cpu_seconds":300,
                "address_space_bytes":4294967296u64,"file_size_bytes":1073741824u64},
            "request_timeout_ms":300000,
            "interfaces":{"dynamic_capabilities":false,"cooperative_cancellation":false,
                "events":false,"health":true,"progress":false,"artifacts":false,
                "native_refs":false,"host_tools":true}}))?)
    }

    struct Host {
        provider: Arc<DriverProvider>,
        capabilities: Vec<ProvidedCapability>,
    }
    impl Host {
        async fn call(&self, command: &str, args: Value) -> Result<WebJobView> {
            let capability = self
                .capabilities
                .iter()
                .find(|found| found.descriptor.name == command)
                .ok_or("the driver does not offer this command")?;
            let context = Context {
                session: "web-cut-direct".into(),
                request_id: semwright_types::unique_id(),
                cancellation: CancellationToken::new(),
            };
            let value = Provider::execute(
                self.provider.as_ref(),
                &context,
                &capability.descriptor,
                &args,
            )
            .await?;
            Ok(serde_json::from_value(value)?)
        }

        async fn make(&self, output: &Path, lock: &str, work: &str, name: &str) -> Result<()> {
            let (began, short) = (Instant::now(), &name[..8]);
            let folder = output.join(SOURCES).join(format!("{work}-{name}"));
            let manifest = fs::read(folder.join(format!("motionwright-{work}.json")))?;
            let mut view = self
                .call(
                    "driver.hyperframes.web.start",
                    json!({"work":work,"fingerprint":name,"manifest_sha256":sha(&manifest),
                        "runtime_lock_sha256":lock,
                        "attempt_id":format!("{work}-{}", semwright_types::unique_id().to_lowercase())}),
                )
                .await?;
            while view.state == WebState::Running {
                tokio::time::sleep(Duration::from_millis(500)).await;
                view = self
                    .call(
                        "driver.hyperframes.web.status",
                        json!({"job_ref":view.job_ref}),
                    )
                    .await?;
            }
            println!(
                "{work} {short} {:?} {}/{} {:.1}s {}",
                view.state,
                view.done,
                view.total,
                began.elapsed().as_secs_f64(),
                view.directory.as_deref().unwrap_or_default()
            );
            for problem in view.receipt.iter().flat_map(|receipt| &receipt.problems) {
                println!("  {problem}");
            }
            if view.state == WebState::Succeeded {
                Ok(())
            } else {
                Err(format!("{:?}", view.problem).into())
            }
        }
    }

    pub async fn run() -> Result<()> {
        let args = std::env::args().skip(1).collect::<Vec<_>>();
        let [driver, node, helper, runtime, output, state, cut] = args.as_slice() else {
            return Err(
                "usage: <driver> <node> <sandbox helper> <runtime> <output> <state> <cut>".into(),
            );
        };
        let path = |value: &String| PathBuf::from(value).canonicalize();
        let (driver, node, output, runtime) =
            (path(driver)?, path(node)?, path(output)?, path(runtime)?);
        let state = path(state)?;
        let unused = tempfile::tempdir()?;
        let project = unused.path().canonicalize()?;
        let grants = [
            ("runtime", &runtime, false),
            ("project", &project, true),
            ("output", &output, true),
            ("hyperframes-node-tool", &node, false),
        ]
        .map(|(name, path, write)| FilesystemGrant {
            name: name.into(),
            path: path.clone(),
            read: true,
            write,
        });
        let provider = DriverProvider::connect(
            manifest(&driver, &node)?,
            &state,
            &path(helper)?,
            &grants,
            false,
        )
        .await?;
        let host = Host {
            capabilities: Provider::capabilities(provider.as_ref()).await?,
            provider,
        };
        let lock = sha(&fs::read(runtime.join("runtime-lock.json"))?);
        if cut == "look" {
            for entry in fs::read_dir(output.join(SOURCES))? {
                let name = entry?.file_name();
                if let Some(name) = name.to_str().and_then(|name| name.strip_prefix("look-")) {
                    host.make(&output, &lock, "look", name).await?;
                }
            }
            Provider::shutdown(host.provider.as_ref()).await?;
            return Ok(());
        }
        let plan: Value = serde_json::from_slice(&fs::read(
            output
                .join(SOURCES)
                .join(format!("cut-{cut}/motionwright-cut.json")),
        )?)?;
        let scenes = plan["plan"]["clips"]
            .as_array()
            .ok_or("the cut has no scenes")?
            .iter()
            .filter_map(|clip| clip["fingerprint"].as_str())
            .collect::<Vec<_>>();
        for group in scenes.chunks(TOGETHER) {
            let mut work = group
                .iter()
                .map(|name| Box::pin(host.make(&output, &lock, "scene", name)));
            match (work.next(), work.next()) {
                (Some(one), Some(two)) => {
                    let (one, two) = tokio::join!(one, two);
                    one.and(two)?;
                }
                (Some(one), None) => one.await?,
                _ => {}
            }
        }
        host.make(&output, &lock, "cut", cut).await?;
        Provider::shutdown(host.provider.as_ref()).await?;
        Ok(())
    }
}

#[cfg(target_os = "linux")]
#[tokio::main(flavor = "current_thread")]
async fn main() -> linux::Result<()> {
    linux::run().await
}

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("This reference needs the Linux sandbox");
    std::process::exit(2);
}
