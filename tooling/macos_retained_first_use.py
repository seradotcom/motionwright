"""Observe a retained verified macOS candidate in a fresh hosted session."""
import json
import os
from pathlib import Path
import plistlib
import platform
import re
import subprocess
import sys

from ci_macos_package_metadata import mounted_device, read_zip, readonly_mount_identity
from macos_installed_first_use import IDENTIFIER, REF, ROOT, observe_first_use, publish
from source_checkout_observation import SHA40, regular_file, require, source_observation

REPOSITORY = "seradotcom/motionwright"
REPOSITORY_ID = 1406314887
PRODUCT_SOURCE = "293b6699abe82289c7b47271dee1405e5f118f16"
PRODUCER_RUN, PRODUCER_JOB, ARTIFACT = 46839887440, 143318159512, 15584798491
ZIP_BYTES = 25575495
ZIP_SHA = "36991f050cc040556ed7e100407bb6bb02ea668c29d36a36654138a92fd38513"
PRIOR_OBSERVATION = 15583754360
PRIOR_ZIP_SHA = "76eec57f705b9f038ab4c0c64ede096a8484c029d29d35b735320dbf7204ced9"
PRIOR_MEMBERS = {
    "create-intent.json": (106, "de07d0554d039a3ddbf9504866bceb2fb8b64ad9d1e64882f2feb250cfb3ffd1"),
    "result.json": (1506, "b5a87f56a902463fb606f22d026e5ad46c590d5dfab14828c21835a41ac9f334"),
}
DMG = "target/macos-captured/aarch64-apple-darwin/release/bundle/dmg/Motionwright_0.1.0_aarch64.dmg"
CANDIDATE = "ci-evidence/macos-candidate.json"
SMOKE = "ci-evidence/macos-dmg-smoke.json"
MEMBERS = {
    DMG: (25676681, "c1b90dceb537ccb02e54afe934f7613729b342c8fb61c15a27ce90460307d45f"),
    CANDIDATE: (1122, "42405abf555f280b2c772edc3fb36d5d37efc483d60917366004eca1d42d8eaf"),
    SMOKE: (4179, "334479550324171f13e77bea098fb2c7f14d4202bc55cef3894d8ec1e80c7228"),
}
WORKFLOW = ".github/workflows/macos-package-metadata.yml"
VERIFIED_BINDING = "Verify the copied DMG executable against the original Cargo capture"
OBSERVED_FIRST_USE = "Observe installed macOS first use and cold reopen"


def admit_runner(env, system, arch):
    expected = {
        "GITHUB_ACTIONS": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_REPOSITORY": REPOSITORY, "GITHUB_REF": REF,
        "GITHUB_RUN_ATTEMPT": "1", "RUNNER_ENVIRONMENT": "github-hosted",
        "GITHUB_WORKFLOW_REF": f"{REPOSITORY}/{WORKFLOW}@{REF}",
        "GITHUB_JOB": "macos-retained-first-use", "MW_MAC_METADATA_SCOPE": "retained_first_use",
    }
    head, run = env.get("GITHUB_SHA", ""), env.get("GITHUB_RUN_ID", "")
    require(system == "Darwin" and arch == "arm64"
            and all(env.get(key) == value for key, value in expected.items())
            and SHA40.fullmatch(head) and env.get("GITHUB_WORKFLOW_SHA") == head
            and re.fullmatch(r"[1-9][0-9]*", run),
            "macos_retained_first_use_runner_not_admitted")
    return head, run


def verify_producer(artifact, run, job, prior):
    branch = REF.removeprefix("refs/heads/")
    require(artifact["id"] == ARTIFACT and artifact["name"] == "motionwright-macos-candidate"
            and artifact["digest"] == "sha256:" + ZIP_SHA and artifact["size_in_bytes"] == ZIP_BYTES
            and artifact["expired"] is False
            and artifact["workflow_run"] == {
                "id": PRODUCER_RUN, "head_sha": PRODUCT_SOURCE, "head_branch": branch,
                "repository_id": REPOSITORY_ID, "head_repository_id": REPOSITORY_ID,
            }, "macos_retained_original_artifact_differs")
    repository = run["repository"]
    require(run["id"] == PRODUCER_RUN and run["run_attempt"] == 1
            and run["head_sha"] == PRODUCT_SOURCE and run["head_branch"] == branch
            and run["event"] == "workflow_dispatch" and run["path"] == ".github/workflows/package-candidate.yml"
            and run["status"] == "completed" and run["conclusion"] == "failure"
            and repository["id"] == REPOSITORY_ID and repository["full_name"] == REPOSITORY,
            "macos_retained_original_run_differs")
    require(job["id"] == PRODUCER_JOB and job["run_id"] == PRODUCER_RUN and job["run_attempt"] == 1
            and job["head_sha"] == PRODUCT_SOURCE and job["name"] == "macos"
            and job["status"] == "completed" and job["conclusion"] == "failure"
            and [step["name"] for step in job["steps"] if step["conclusion"] == "failure"] == [OBSERVED_FIRST_USE]
            and [step["conclusion"] for step in job["steps"] if step["name"] == VERIFIED_BINDING] == ["success"],
            "macos_retained_original_job_differs")
    require(prior["source_sha"] == PRODUCT_SOURCE and prior["run_id"] == str(PRODUCER_RUN)
            and prior["run_attempt"] == 1 and prior["status"] == "NOT_VERIFIED"
            and prior["failed_stage"] == "observe_reopened_project" and prior["cold_phase"] == "find_entry"
            and prior["error_kind"] == "TimeoutError",
            "macos_retained_prior_outcome_not_admitted")


def prepare_app(members, work):
    dmg = work / Path(DMG).name
    dmg.write_bytes(members[DMG])
    mount = work / "mount"
    mount.mkdir(mode=0o700)
    mounted = subprocess.check_output(
        ["/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", str(mount), "-plist", str(dmg)],
        timeout=75)
    device = mounted_device(mounted, mount)
    try:
        mount_identity = readonly_mount_identity(mount, device)
        apps = [item for item in mount.iterdir() if item.suffix == ".app"
                and not item.is_symlink() and item.is_dir()]
        require(len(apps) == 1, "macos_retained_application_roster")
        app = work / "Motionwright.app"
        subprocess.run(["/usr/bin/ditto", str(apps[0]), str(app)], check=True, timeout=50)
        require(readonly_mount_identity(mount, device) == mount_identity, "macos_retained_mount_changed")
    finally:
        subprocess.run(["/usr/bin/hdiutil", "detach", device, "-quiet"], check=True, timeout=30)
    plist = app / "Contents/Info.plist"
    regular_file(plist, 1024 * 1024)
    info = plistlib.loads(plist.read_bytes())
    require(info["CFBundleIdentifier"] == IDENTIFIER
            and info["CFBundleExecutable"] == "motionwright-desktop",
            "macos_retained_bundle_identity")
    return app


def capture_window(probe, output, pid, guard):
    guard()
    image = output / "cold-window.png"
    pending = output / "cold-window.unverified.png"
    require(not os.path.lexists(image) and not os.path.lexists(pending), "macos_retained_window_image_exists")
    result = subprocess.run(
        [str(probe), str(pid), str(pending)], capture_output=True, timeout=15, check=False)
    guard()
    failures = {
        2: "macos_retained_screen_capture_unavailable",
        3: "macos_retained_visible_window_unavailable",
        4: "macos_retained_window_enumeration_failed",
        5: "macos_retained_window_geometry",
        6: "macos_retained_window_capture_failed",
        7: "macos_retained_window_changed",
        8: "macos_retained_window_image_failed",
    }
    require(result.returncode == 0, failures.get(result.returncode, "macos_retained_window_probe_failed"))
    require(0 < len(result.stdout) <= 4096, "macos_retained_window_response_size")
    receipt = json.loads(result.stdout)
    require(type(receipt) is dict and set(receipt) == {"pid", "window_id", "width", "height"}
            and type(receipt["pid"]) is int and receipt["pid"] == pid
            and type(receipt["window_id"]) is int and receipt["window_id"] > 0
            and all(type(receipt[key]) is int and 1 <= receipt[key] <= 1600
                    for key in ("width", "height")), "macos_retained_window_identity")
    identity = regular_file(pending, 8 * 1024 * 1024)
    with pending.open("rb") as stream:
        header = stream.read(24)
        require(header[:16] == bytes.fromhex("89504e470d0a1a0a0000000d49484452")
                and int.from_bytes(header[16:20], "big") == receipt["width"]
                and int.from_bytes(header[20:24], "big") == receipt["height"],
                "macos_retained_window_format")
    os.link(pending, image, follow_symlinks=False)
    pending.unlink()
    return {**receipt, "image": identity}


def main():
    head, run = admit_runner(os.environ, platform.system(), platform.machine())
    workspace = Path(os.environ["GITHUB_WORKSPACE"]).resolve(strict=True)
    require(ROOT == workspace / "observer", "macos_retained_observer_checkout_path")
    source_observation(ROOT, head, (WORKFLOW, "tooling/macos_retained_first_use.py",
                                    "tooling/macos_installed_first_use.py",
                                    "tooling/macos_candidate_window.swift"))
    product = workspace / "product"
    source_observation(product, PRODUCT_SOURCE, ("SOURCE_LOCK.json",))
    temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    output = temp / f"motionwright-macos-first-use-{run}-1"
    output.mkdir(mode=0o700)
    work = output / "work"
    work.mkdir(mode=0o700)
    provenance = {"original_run_id": PRODUCER_RUN, "original_artifact_id": ARTIFACT,
                  "original_artifact_sha256": ZIP_SHA, "observer_source_sha": head}

    def fetch(route, limit):
        result = subprocess.run(
            ["gh", "api", f"repos/{REPOSITORY}/actions/{route}"],
            check=True, capture_output=True, timeout=90)
        require(0 < len(result.stdout) <= limit, "macos_retained_response_size")
        return result.stdout

    try:
        prior = read_zip(fetch(f"artifacts/{PRIOR_OBSERVATION}/zip", 1025),
                         PRIOR_ZIP_SHA, PRIOR_MEMBERS)
        verify_producer(
            json.loads(fetch(f"artifacts/{ARTIFACT}", 64 * 1024)),
            json.loads(fetch(f"runs/{PRODUCER_RUN}/attempts/1", 512 * 1024)),
            json.loads(fetch(f"jobs/{PRODUCER_JOB}", 512 * 1024)), json.loads(prior["result.json"]))
        members = read_zip(fetch(f"artifacts/{ARTIFACT}/zip", ZIP_BYTES), ZIP_SHA, MEMBERS)
        os.environ.pop("GH_TOKEN", None)
        app = prepare_app(members, work)
        smoke = work / "macos-dmg-smoke.json"
        smoke.write_bytes(members[SMOKE])
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        publish(output, "result.json", {**provenance, "source_sha": PRODUCT_SOURCE, "run_id": run,
                                      "status": "NOT_VERIFIED", "failed_stage": "admit_retained_package",
                                      "error_kind": type(error).__name__})
        print(f"Retained macOS candidate intake stopped ({type(error).__name__})", file=sys.stderr)
        return 1
    probe = temp / "motionwright-candidate-window"
    return observe_first_use(
        PRODUCT_SOURCE, run, product, app, smoke, output, provenance=provenance,
        cold_window=lambda pid, guard: capture_window(probe, output, pid, guard))


if __name__ == "__main__":
    raise SystemExit(main())
