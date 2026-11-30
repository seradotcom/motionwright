"""Observe only CLI version compatibility in an authenticated installed AppImage."""
from __future__ import annotations

import argparse
from dataclasses import asdict
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import traceback
from types import SimpleNamespace

import linux_cold_start as cold
import linux_first_use_accessible as ui
import linux_installed_aac31 as desktop
import linux_installed_runtime_compatibility_inputs as inputs
from linux_gui_probe import run_probe
import native_host_installed_shared_state as installed
from source_checkout_observation import regular_file, source_observation
import storage_schema_contract as storage


WORKFLOW = ".github/workflows/runtime-first-use.yml"
JOB = "linux-runtime-compatibility"
REF = "refs/heads/integrate/phase1-final-composition-20261027"
SCRIPT = Path(__file__).resolve()
WORKER_STAGES = ("open", "navigate", "version")
EXPECTED_FAILURES = {
    "The installed CLI status, versions, SDK pin or executable digest disagree": "CLI_ROW_MISMATCH",
    "The installed runtime panel belongs to another project": "CLI_RESOURCE_MISMATCH",
    "The Runtime boundaries panel changed": "CLI_PANEL_CHANGED",
    "Runtime accessibility text changed while reading": "CLI_ACCESSIBLE_TEXT_CHANGED",
    "Runtime panel exceeded the observation limit": "CLI_ACCESSIBLE_TEXT_BUDGET",
    "RUNTIME_CLI_STATUS_PENDING": "CLI_STATUS_PENDING",
    "RUNTIME_BOUNDARIES_PANEL": "CLI_PANEL_NOT_OBSERVED",
    "INSTALLED_RUNTIME_ATSPI_INIT": "ATSPI_INIT",
}
VERSION_ONLY = b"""#!/bin/sh
test "$#" = 1 && test "$1" = "--version" || exit 2
printf '%s\n' 'semwright 99.0.0'
"""


def admitted_run(env):
    revision = env.get("GITHUB_SHA", "")
    inputs.require(sys.platform == "linux" and env.get("GITHUB_ACTIONS") == "true"
                   and env.get("GITHUB_REPOSITORY") == inputs.REPO
                   and env.get("GITHUB_REF") == REF and env.get("GITHUB_JOB") == JOB
                   and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
                   and env.get("GITHUB_RUN_ATTEMPT") == "1"
                   and re.fullmatch(r"[0-9a-f]{40}", revision)
                   and revision == env.get("EXPECTED_VERIFIER_SHA")
                   and re.fullmatch(r"[1-9][0-9]{0,19}", env.get("GITHUB_RUN_ID", "")),
                   "INSTALLED_RUNTIME_COMPATIBILITY_SCOPE")
    return revision


def prepare_case(directory, binary, project):
    directory.mkdir(mode=0o700)
    expected_sha256 = inputs.CLI_SHA
    if binary is None:
        binary = directory / "semwright-incompatible"
        with binary.open("xb") as fixture:
            fixture.write(VERSION_ONLY)
        binary.chmod(0o700)
        expected_sha256 = sha256(VERSION_ONLY).hexdigest()
    digest = regular_file(binary, 64 * 1024 * 1024)["sha256"]
    inputs.require(digest == expected_sha256, "RUNTIME_COMPATIBILITY_CLI_CHANGED")
    output = directory / "output"
    output.mkdir(mode=0o700)
    # Satisfy the connection file schema while keeping the broker unavailable:
    # this regular file is deliberately not a Unix domain socket.
    socket = directory / "no-broker"
    socket.touch(mode=0o600, exist_ok=False)
    session = directory / "session"
    with session.open("xb") as no_session:
        no_session.write(b"version-only fixture; no session authority\n")
    session.chmod(0o600)
    connection = directory / "connection.json"
    installed.publish(connection, {
        "schema": "motionwright-semwright-connection/1",
        "executable": str(binary), "executable_sha256": digest,
        "socket": str(socket), "session_file": str(session), "output_root": str(output),
        "resource": "project:" + project.id,
    })
    return connection, digest


def worker(stage, observation, binding, deadline):
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib

    inputs.require(Atspi.init() in (0, 1), "INSTALLED_RUNTIME_ATSPI_INIT")
    Atspi.set_timeout(800, 2500)
    bridge = desktop.ReviewBridge(Atspi, deadline=deadline, glib=GLib)
    journal = ui.DiskJournal(Path(observation["journal"]) / stage)
    try:
        if stage == "open":
            desktop.open_project_window(observation, binding, bridge, journal)
            return {"phase": stage, "binding": binding}
        if stage == "navigate":
            desktop.press(bridge, binding, "Integrations", journal, "open-integrations")
            return {"phase": stage, "binding": binding}
        from linux_installed_runtime_cli import observe_runtime_cli
        compatible = observation["compatible"]
        proof = observe_runtime_cli(
            bridge, binding, journal, project_id=observation["project"], generation=observation["generation"],
            revision=observation["revision"], sdk_pin=inputs.SDK,
            observed_version="1.0.0" if compatible else "99.0.0", expected_version="1.0.0",
            executable_sha256=observation["executable_sha256"] if compatible else None,
        )
        return {"phase": stage, "binding": binding, "observation": proof}
    finally:
        journal.close()


def worker_failure(error):
    from linux_installed_runtime_cli import RuntimeCliMismatch

    frames = traceback.extract_tb(error.__traceback__, limit=10)
    report = {
        "code": EXPECTED_FAILURES.get(str(error), "UNCLASSIFIED_WORKER_FAILURE"),
        "type": type(error).__name__,
        "frames": [{"module": Path(frame.filename).name, "function": frame.name, "line": frame.lineno}
                   for frame in frames],
    }
    if isinstance(error, RuntimeCliMismatch):
        report["observation"] = error.diagnostic
    return report


def observe_window(case, metadata, binding, deadline):
    for stage in WORKER_STAGES:
        seconds = int(deadline - time.monotonic())
        inputs.require(seconds > 1, "INSTALLED_RUNTIME_WINDOW_DEADLINE")
        (case / stage).mkdir(mode=0o700)
        command = [sys.executable, "-B", "-E", "-s", str(SCRIPT), "worker",
                   "--stage", stage, "--request", json.dumps(metadata),
                   "--binding", json.dumps(binding), "--deadline", str(deadline)]
        result, stderr = case / (stage + ".stdout"), case / (stage + ".stderr")
        state, exit_code = "UNKNOWN", None
        try:
            with result.open("xb") as output, stderr.open("xb") as errors:
                process = subprocess.run(command, stdout=output, stderr=errors, stdin=subprocess.DEVNULL,
                                         timeout=seconds, check=False)
            exit_code = process.returncode
            state = "EXITED"
        finally:
            terminal = {
                "phase": stage, "binding": binding, "state": state, "exit_code": exit_code,
                "stdout": regular_file(result, 32 * 1024), "stderr": regular_file(stderr, 64 * 1024),
            }
            if exit_code == 2 and terminal["stdout"]["bytes"]:
                failure = json.loads(result.read_bytes())
                if failure.get("phase") == stage and failure.get("binding") == binding:
                    terminal["failure"] = failure["failure"]
            installed.publish(case / (stage + "-terminal.json"), terminal)
        inputs.require(exit_code == 0, "INSTALLED_RUNTIME_WORKER_FAILED_" + stage.upper())
        report = json.loads(result.read_bytes())
        inputs.require(report["phase"] == stage and report["binding"] == binding,
                       "INSTALLED_RUNTIME_OBSERVATION_BINDING")
    return report["observation"]


def observe_case(args, root, profile, cohort, initial, cli, compatible):
    case = root / ("compatible" if compatible else "incompatible")
    connection, executable_sha = prepare_case(case, cli if compatible else None, initial)
    before = regular_file(connection, 64 * 1024)
    metadata = {"journal": str(case), "project": initial.id, "generation": initial.generation,
                "revision": initial.revision, "project_title": initial.title, "compatible": compatible,
                "executable_sha256": executable_sha}
    deadline = time.monotonic() + 65
    observed = {}

    def interaction(_profile):
        inputs.require(not observed, "INSTALLED_RUNTIME_DUPLICATE_OBSERVATION")
        try:
            binding = ui.x11_identity(deadline=deadline)
        except ui.NotReady:
            return False
        observed["binding"] = binding
        observed["binary"] = installed.executing_desktop(binding, args.installed_binary)
        installed.publish(case / "observation-intent.json", observed)
        observed["readback"] = observe_window(case, metadata, binding, deadline)
        return True

    with installed.owned_process_scope(case / "process-closure.json"):
        launch = run_probe(args.app_run, profile, seconds=65,
                           window_interaction=interaction, owner_connection=connection)
    inputs.require(launch["status"] == "WINDOW_OBSERVED" and "readback" in observed,
                   "INSTALLED_RUNTIME_WINDOW_NOT_OBSERVED")
    inputs.require(cold.read_snapshot(profile / "data", storage_cohort=cohort) == initial,
                   "INSTALLED_RUNTIME_PROJECT_CHANGED")
    inputs.require(regular_file(connection, 64 * 1024) == before, "INSTALLED_RUNTIME_CONNECTION_CHANGED")
    executable = Path(installed.read_json(connection)["executable"])
    inputs.require(regular_file(executable, 64 * 1024 * 1024)["sha256"] == executable_sha,
                   "INSTALLED_RUNTIME_EXECUTABLE_CHANGED")
    return {**observed, "connection": before, "executable_sha256": executable_sha}


def observe(directory, product, revision):
    inputs.require(not os.environ.get("GH_TOKEN") and not os.environ.get("GITHUB_TOKEN"),
                   "INSTALLED_RUNTIME_CREDENTIAL_IN_GUI_ENVIRONMENT")
    image, receipt, cli = inputs.extract_inputs(directory)
    cohort = storage.admit_checkout(product, inputs.PRODUCT)
    inputs.require(installed.read_json(product / "SOURCE_LOCK.json")["dependencies"]["semwright"]["revision"]
                   == inputs.SDK, "INSTALLED_RUNTIME_PRODUCT_SDK")
    root = directory / "observation"
    root.mkdir(mode=0o700)
    args = SimpleNamespace(artifact=image, candidate_receipt=receipt, namespace=root,
                           source_sha=inputs.PRODUCT, semwright_sha=inputs.SDK)
    with installed.supervise_own_processes():
        extracted = installed.extract_installed_bundle(args)
        profile = directory / "fresh-profile"
        with installed.owned_process_scope(root / "first-use-closure.json"):
            initial_launch = ui.probe_accessible_cold_relaunch(
                app_run=args.app_run, scratch=profile, source_sha=inputs.PRODUCT,
                semwright_sha=inputs.SDK, seconds=45, storage_cohort=cohort,
            )
        installed.publish(root / "first-use.original.json", initial_launch)
        initial = cold.read_snapshot(profile / "data", storage_cohort=cohort)
        cases = [observe_case(args, root, profile, cohort, initial, cli, compatible)
                 for compatible in (True, False)]
    inputs.require(cases[0]["binding"] != cases[1]["binding"], "INSTALLED_RUNTIME_LAUNCH_REUSED")
    inputs.require(extracted["extracted_tree"] == installed.installed_bundle_inventory(args.app_run.parent),
                   "INSTALLED_RUNTIME_BUNDLE_CHANGED")
    inputs.require(regular_file(cli, 64 * 1024 * 1024)["sha256"] == inputs.CLI_SHA,
                   "INSTALLED_RUNTIME_CLI_CHANGED")
    installed.publish(root / "runtime-compatibility.json", {
        "schema": "motionwright.installed-runtime-compatibility/1",
        "product_source": inputs.PRODUCT, "verifier_source": revision, "semwright_pin": inputs.SDK,
        "candidate": asdict(inputs.PACKAGE), "cli_origin": asdict(inputs.CLI),
        "compatible": cases[0], "incompatible": cases[1],
        "broker": "NOT_OBSERVED", "host": "NOT_RUN", "render": "NOT_RUN", "human_acceptance": "NOT_RUN",
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("operation", choices=("download", "observe", "worker"))
    parser.add_argument("--product-checkout", type=Path)
    parser.add_argument("--stage", choices=WORKER_STAGES, help=argparse.SUPPRESS)
    parser.add_argument("--request", help=argparse.SUPPRESS)
    parser.add_argument("--binding", help=argparse.SUPPRESS)
    parser.add_argument("--deadline", type=float, help=argparse.SUPPRESS)
    args = parser.parse_args()
    revision = admitted_run(os.environ)
    if args.operation == "worker":
        binding = json.loads(args.binding)
        try:
            result = worker(args.stage, json.loads(args.request), binding, args.deadline)
        except Exception as error:
            print(json.dumps({"phase": args.stage, "binding": binding, "failure": worker_failure(error)}))
            return 2
        print(json.dumps(result))
        return 0
    source_observation(Path.cwd(), revision, (
        WORKFLOW, "tooling/linux_installed_runtime_compatibility_inputs.py",
        "tooling/linux_installed_runtime_compatibility_ci.py", "tooling/linux_installed_runtime_cli.py",
    ))
    directory = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True) / (
        "mw-installed-runtime-" + os.environ["GITHUB_RUN_ID"]
    )
    if args.operation == "download":
        directory.mkdir(mode=0o700)
        inputs.download_original(inputs.PACKAGE, directory / "package.zip")
        inputs.download_original(inputs.CLI, directory / "cli.zip")
    else:
        inputs.require(args.product_checkout is not None, "INSTALLED_RUNTIME_PRODUCT_CHECKOUT_REQUIRED")
        observe(directory, args.product_checkout.resolve(strict=True), revision)


if __name__ == "__main__":
    raise SystemExit(main())
