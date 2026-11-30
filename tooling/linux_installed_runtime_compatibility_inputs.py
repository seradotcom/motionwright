"""Authenticate the inputs for the installed Linux runtime version probe."""
from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
import stat
import subprocess
import zipfile

from source_checkout_observation import regular_file


REPO = "seradotcom/motionwright"
PRODUCT = "0786afcd684f88b64a4a71d4ad06fb2b45ddb966"
SDK = "79b26b4164408356a53d1257765c2c2c0b344b25"
ZIP_CAP = 256 * 1024 * 1024
IMAGE_MEMBER = (
    "target/linux-captured/x86_64-unknown-linux-gnu/release/bundle/appimage/"
    "Motionwright_0.1.0_amd64.AppImage"
)
RECEIPT_MEMBER = "ci-evidence/linux-candidate.json"
CLI_SHA = "c327df7f98bcd01295be997e365fc174a599fb95fa10d9e35db27b8444cb1a97"


@dataclass(frozen=True)
class Original:
    artifact: int
    run: int
    source: str
    name: str
    bytes: int
    sha256: str


PACKAGE = Original(
    15353206286, 46365121114, PRODUCT, "motionwright-linux-candidate",
    215519733, "150943be00c8c910379edf90d3658f722e609e7c8a64c5b0acab44b9bf790276",
)
CLI = Original(
    15335772864, 46325583784, "f8a0917ceef52a7ae4e2aeda2911f237438ff496",
    "semwright-observation-cli-46325583784-1-f8a0917ceef52a7ae4e2aeda2911f237438ff496",
    29349813, "04794bf57e570e9c3b0fd916c3314185070da1427ffa87dc91119db61118dfc4",
)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def check_origin(original, run, artifact):
    require(run["id"] == original.run and run["head_sha"] == original.source
            and run["status"] == "completed" and run["conclusion"] == "success"
            and run["run_attempt"] == 1,
            "RUNTIME_PROBE_PRODUCER_MISMATCH")
    origin = artifact["workflow_run"]
    require(artifact["id"] == original.artifact and artifact["name"] == original.name
            and artifact["expired"] is False
            and origin["id"] == original.run and origin["head_sha"] == original.source
            and artifact["size_in_bytes"] == original.bytes
            and artifact["digest"] == "sha256:" + original.sha256,
            "RUNTIME_PROBE_ARTIFACT_MISMATCH")


def download_original(original, destination):
    prefix = f"repos/{REPO}/actions"
    run = json.loads(subprocess.check_output(
        ["gh", "api", f"{prefix}/runs/{original.run}"], timeout=30))
    artifact = json.loads(subprocess.check_output(
        ["gh", "api", f"{prefix}/artifacts/{original.artifact}"], timeout=30))
    check_origin(original, run, artifact)
    require(0 < original.bytes <= ZIP_CAP, "RUNTIME_PROBE_ARCHIVE_BUDGET")
    command = ["gh", "api", f"{prefix}/artifacts/{original.artifact}/zip"]
    with destination.open("xb") as output:
        subprocess.run(command, stdin=subprocess.DEVNULL, stdout=output,
                       timeout=240, check=True)
    verified_archive(destination, original)


def verified_archive(path, original):
    require(regular_file(path, original.bytes) == {
        "bytes": original.bytes, "sha256": original.sha256,
    }, "RUNTIME_PROBE_ARCHIVE_CHANGED")


def member(bundle, name, maximum):
    matches = [entry for entry in bundle.infolist() if entry.filename == name]
    require(len(matches) == 1, "RUNTIME_PROBE_MEMBER_IDENTITY")
    entry = matches[0]
    require(not entry.is_dir() and not stat.S_ISLNK(entry.external_attr >> 16)
            and 0 < entry.file_size <= maximum, "RUNTIME_PROBE_MEMBER_BOUNDARY")
    return entry


def copy_member(bundle, name, target, expected_sha, maximum, *, expected_bytes=None):
    contents = member(bundle, name, maximum)
    require(expected_bytes is None or contents.file_size == expected_bytes,
            "RUNTIME_PROBE_MEMBER_BOUNDARY")
    with bundle.open(contents) as stream, target.open("xb") as output:
        size = 0
        while block := stream.read(1024 * 1024):
            size += len(block)
            require(size <= contents.file_size, "RUNTIME_PROBE_MEMBER_BOUNDARY")
            output.write(block)
    require(regular_file(target, contents.file_size) == {
        "bytes": contents.file_size, "sha256": expected_sha,
    }, "RUNTIME_PROBE_MEMBER_CHANGED")


def extract_inputs(directory):
    package_path, cli_path = directory / "package.zip", directory / "cli.zip"
    verified_archive(package_path, PACKAGE)
    verified_archive(cli_path, CLI)
    image = directory / Path(IMAGE_MEMBER).name
    receipt = directory / Path(RECEIPT_MEMBER).name
    cli = directory / "semwright"
    with zipfile.ZipFile(package_path) as package:
        copy_member(package, IMAGE_MEMBER, image,
                    "e9af700acd610dcf9a1d1a00aa593c21dec10e8006b6c1a387486f6b47892da1",
                    ZIP_CAP, expected_bytes=187124216)
        copy_member(package, RECEIPT_MEMBER, receipt,
                    "a48c30be849a4ecfbd3494e7af70a5178357fb0dd3a614c0fc06a5a2235d3604",
                    4096, expected_bytes=1668)
    with zipfile.ZipFile(cli_path) as commands:
        require(sorted(commands.namelist()) == ["SHA256SUMS", "semwright", "semwright-revision", "semwrightd"],
                "RUNTIME_PROBE_CLI_ROSTER_MISMATCH")
        revision = member(commands, "semwright-revision", 64)
        hashes = member(commands, "SHA256SUMS", 1024)
        require(commands.read(revision) == (SDK + "\n").encode()
                and CLI_SHA + "  semwright" in commands.read(hashes).decode("ascii").splitlines(),
                "RUNTIME_PROBE_CLI_SOURCE_MISMATCH")
        # The daemon is purposefully not materialized in the version-only case.
        copy_member(commands, "semwright", cli, CLI_SHA, 64 * 1024 * 1024)
    image.chmod(0o700)
    cli.chmod(0o700)
    return image, receipt, cli
