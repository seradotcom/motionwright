//! What the broker is told: which program it may run and which folders it sees.
use crate::{Error, Result};
use serde_json::{Value, json};
use std::{fmt::Write, path::Path};

/// A browser reserves address space it never uses, and a long video is one large
/// file. The broker still limits the memory each tool really takes.
fn workload() -> Value {
    json!({"open_files": 512, "processes": 256, "cpu_seconds": 86_400,
        "address_space_bytes": 274_877_906_944u64, "file_size_bytes": 68_719_476_736u64})
}

pub fn manifest(
    driver: &Path,
    driver_sha256: &str,
    node_sha256: &str,
    separate_child: bool,
) -> Value {
    let mut tools = vec![json!({
        "root": "hyperframes-node-tool", "name": "hyperframes-node", "sha256": node_sha256,
        "mounts": ["runtime", "project", "output"], "system_config": [],
        "dependencies": [], "resources": workload(),
    })];
    if separate_child {
        tools[0]["dependencies"] = json!(["hyperframes-node-child"]);
        // The browser reads network settings from the registry and starts system
        // components, even when it never opens a connection.
        tools[0]["windows_lpac"] = json!(["registry_read", "com_activation"]);
        tools.push(json!({
            "root": "hyperframes-node-child-tool", "name": "hyperframes-node-child",
            "sha256": node_sha256, "mounts": [], "system_config": [],
            "dependencies": [], "resources": workload(),
        }));
    }
    json!({
        "manifest_version": 1, "protocol": 7, "id": "hyperframes", "version": "0.1.0",
        "publisher": "motionwright", "executable": driver, "sha256": driver_sha256,
        "application": {"desktop_id": null, "process_names": ["node"],
            "supported_versions": ["HyperFrames 0.8.181 (owner installed)"]},
        "transport": "stdio_v1",
        "mounts": [
            {"root": "runtime", "read_only": true, "execute": true},
            {"root": "project", "read_only": false, "execute": false},
            {"root": "output", "read_only": false, "execute": false}],
        "system_config": [], "secrets": [], "tools": tools,
        "network": false, "nvidia_gpu": false, "loopback_port": null,
        "resources": {"open_files": 512, "processes": 256, "cpu_seconds": 300,
            "operation_cpu_seconds": 0, "address_space_bytes": 4_294_967_296u64,
            "file_size_bytes": 1_073_741_824u64},
        "request_timeout_ms": 300_000,
        "interfaces": {"dynamic_capabilities": false, "cooperative_cancellation": false,
            "events": false, "health": true, "progress": false, "artifacts": false,
            "native_refs": false, "host_tools": true},
    })
}

pub struct Folder<'a> {
    name: &'static str,
    path: &'a Path,
    write: bool,
}
impl<'a> Folder<'a> {
    pub fn read(name: &'static str, path: &'a Path) -> Self {
        Self {
            name,
            path,
            write: false,
        }
    }
    pub fn write(name: &'static str, path: &'a Path) -> Self {
        Self {
            name,
            path,
            write: true,
        }
    }
}

/// Every JSON string is also a TOML string.
fn quoted(path: &Path) -> Result<String> {
    path.to_str()
        .map(|text| Value::from(text).to_string())
        .ok_or(Error::Missing("a readable folder name"))
}

/// Only this driver, only these folders, and no network.
pub fn owner(manifest: &Path, folders: &[Folder]) -> Result<String> {
    let mut text = format!(
        "drivers = [{}]\ndriver_network = false\n\n[policy]\nprofile = \"workspace\"\nallow = [\"driver:hyperframes\"]\n",
        quoted(manifest)?
    );
    for folder in folders {
        write!(
            text,
            "\n[[policy.filesystem]]\nname = \"{}\"\npath = {}\nread = true\nwrite = {}\n",
            folder.name,
            quoted(folder.path)?,
            folder.write
        )
        .expect("a String takes any text");
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_broker_gets_one_driver_its_folders_and_no_network() {
        let text = owner(
            Path::new("/home/ana \"a\"/driver.json"),
            &[
                Folder::read("runtime", Path::new(r"C:\Engine\runtime")),
                Folder::write("output", Path::new("/work/output")),
            ],
        )
        .unwrap();
        assert!(text.starts_with(r#"drivers = ["/home/ana \"a\"/driver.json"]"#));
        assert!(text.contains("driver_network = false"));
        assert!(text.contains(r#"allow = ["driver:hyperframes"]"#));
        assert!(text.contains(
            "name = \"runtime\"\npath = \"C:\\\\Engine\\\\runtime\"\nread = true\nwrite = false"
        ));
        assert!(text.contains("path = \"/work/output\"\nread = true\nwrite = true"));
    }

    #[test]
    fn a_separate_node_copy_is_a_tool_of_the_first_one() {
        let one = manifest(Path::new("/driver"), "d", "n", false);
        assert_eq!(one["tools"].as_array().unwrap().len(), 1);
        assert_eq!(one["tools"][0]["dependencies"], json!([]));
        let two = manifest(Path::new("/driver"), "d", "n", true);
        assert_eq!(
            two["tools"][0]["dependencies"],
            json!(["hyperframes-node-child"])
        );
        // The broker refuses a tool that asks for other counts than its driver.
        for tool in two["tools"].as_array().unwrap() {
            for count in ["open_files", "processes"] {
                assert_eq!(tool["resources"][count], two["resources"][count]);
            }
        }
        assert_eq!(two["network"], false);
    }
}
