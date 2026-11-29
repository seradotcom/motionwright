#!/usr/bin/env python3
"""Observe first use of the same-job verified macOS DMG copy through LaunchServices."""
from __future__ import annotations

from contextlib import contextmanager
import json
import os
from pathlib import Path
import platform
import re
import signal
import subprocess
import sys
import time

from linux_cold_start import attest_persistence, read_snapshot
from source_checkout_observation import SHA40, regular_file, require
from storage_schema_contract import admit_checkout


ROOT = Path(__file__).resolve().parents[1]
REF = "refs/heads/integrate/phase1-final-composition-20261027"
IDENTIFIER = "com.seradotcom.motionwright"
PROJECT_TITLE = "Motion study"
RETAINED_SOURCE = "49a5b57650d34cee7542d97db22aa38112bf87e2"
RETAINED_ZIP_SHA = "5bc2606f64f3e5c992ed981948ed84374cad2c07c78e17c12ba4ea381374a70d"
RETAINED_DMG = "target/macos-captured/aarch64-apple-darwin/release/bundle/dmg/Motionwright_0.1.0_aarch64.dmg"
RETAINED_MEMBERS = {
    RETAINED_DMG: (24574972, "b0e779dcf65d19e11babf904e5a315207b00c646e8fe5b5eae2eea6634946dc3"),
    "ci-evidence/macos-candidate.json": (
        1122, "cd801954153835c1b24946ed07570e9fcb4d65e649dd10067a10d94136459205"),
    "ci-evidence/macos-dmg-smoke.json": (
        4179, "5e15d27f0b1582d487b4f36006a76aa754cec394957f17946192174d81b4aefc"),
}


def admit_runner(env, system, machine, *, retained=False):
    expected = {
        "GITHUB_ACTIONS": "true",
        "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_REPOSITORY": "seradotcom/motionwright",
        "GITHUB_REF": REF,
        "GITHUB_RUN_ATTEMPT": "1",
        "GITHUB_WORKFLOW_REF": f"seradotcom/motionwright/.github/workflows/package-candidate.yml@{REF}",
        "GITHUB_JOB": "macos",
        "RUNNER_ENVIRONMENT": "github-hosted",
        "MW_MACOS_CANDIDATE_SCOPE": "macos_bundle",
        "MW_MACOS_VERIFY_FIRST_USE": "true",
    }
    if retained:
        expected["GITHUB_JOB"] = "macos-retained-cold-ax"
        del expected["MW_MACOS_VERIFY_FIRST_USE"]
        expected["MW_MACOS_RETAINED_COLD_AX"] = "true"
    require(system == "Darwin" and machine == "arm64" and
            all(env.get(name) == value for name, value in expected.items()),
            "macos_first_use_runner_not_admitted")
    source = env.get("GITHUB_SHA", "")
    run = env.get("GITHUB_RUN_ID", "")
    require(SHA40.fullmatch(source) and env.get("GITHUB_WORKFLOW_SHA") == source
            and run.isascii() and run.isdecimal(), "macos_first_use_source_not_admitted")
    return source, run


def publish(root, name, value):
    fd = os.open(root / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        json.dump(value, stream, sort_keys=True, indent=2)
        stream.write("\n")
        stream.flush()
        os.fsync(stream.fileno())


def owned_pids(binary, executable_for_pid):
    found = subprocess.run(
        ["/usr/bin/pgrep", "-u", str(os.getuid()), "-f",
         "[/]motionwright-desktop( |$)"],
        check=False, capture_output=True, text=True, timeout=4,
    )
    require(found.returncode in (0, 1), "macos_first_use_process_list_unavailable")
    pids = found.stdout.split()
    require(len(pids) <= 16 and all(raw.isascii() and raw.isdecimal() for raw in pids),
            "macos_first_use_process_list_invalid")
    matches = []
    for raw in pids:
        pid = int(raw)
        try:
            executable = executable_for_pid(pid)
        except ValueError:
            # A process that exited between enumeration and path lookup is gone.
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                continue
            raise
        if executable == binary:
            matches.append(pid)
    return matches


@contextmanager
def launch(app, binary, executable_for_pid):
    require(not owned_pids(binary, executable_for_pid), "macos_first_use_copy_already_open")
    child = subprocess.Popen(
        ["/usr/bin/open", "-n", "-W", "-a", str(app)],
        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    pid = None
    try:
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            require(child.poll() is None, "macos_first_use_launchservices_exited")
            matches = owned_pids(binary, executable_for_pid)
            require(len(matches) <= 1, "macos_first_use_multiple_processes")
            if matches:
                pid = matches[0]
                break
            time.sleep(0.2)
        require(pid is not None, "macos_first_use_process_not_observed")

        def guard():
            require(child.poll() is None and executable_for_pid(pid) == binary,
                    "macos_first_use_installed_process_changed")

        guard()
        yield pid, guard
    finally:
        try:
            if child.poll() is None and pid is not None and pid in owned_pids(binary, executable_for_pid):
                # Close the exact observed instance, never signal by executable name.
                os.kill(pid, signal.SIGTERM)
                child.wait(timeout=10)
            require(not owned_pids(binary, executable_for_pid), "macos_first_use_process_still_running")
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=4)


def boundary_observation(ax, element, parent, window):
    def role_label(ref):
        name = ax.text(ref, "AXRole")
        return name if name in {"AXWebArea", "AXScrollArea", "AXGroup", "AXUnknown",
                                "AXWindow", "AXHeading", "AXButton"} else "other"

    def window_binding(attribute):
        ref = ax.value(element, attribute)
        return bool(ax.owns(ref) and ax.equal(ref, window))

    original_parent = ax.value(element, "AXParent")
    loaded = ax.value(element, "AXLoaded")
    return {"pid": ax.element_pid(element), "role": role_label(element),
            "parent_role": role_label(parent),
            "parent_matches": bool(original_parent and ax.equal(original_parent, parent)),
            "window_matches": window_binding("AXWindow"),
            "top_level_matches": window_binding("AXTopLevelUIElement"),
            "loaded": (bool(ax.boolean_value(loaded)) if loaded and ax.type_id(loaded) == ax.boolean_type else None)}


def controls(ui, name, role, observation=None, *, inspect_boundary=False):
    ax = ui.ax
    main = ui.top_window()
    windows = []
    for window in (main, *ax.children(ax.app, "AXWindows")):
        if (ax.owns(window) and ax.text(window, "AXRole") == "AXWindow"
                and ax.text(window, "AXTitle") == "Motionwright" and not ax.flag(window, "AXMinimized")
                and not any(ax.equal(window, known) for known in windows)):
            windows.append(window)
    details = {"main_window_owned": ax.owns(main), "matching_windows": len(windows),
               "own_web_area": False, "foreign_child": False, "exact_target_observed": False}
    if observation is not None:
        observation.update(details)
    require(len(windows) <= 1, "macos_first_use_ambiguous_window")
    if not windows:
        return None

    matches = []
    queue = [(windows[0], 0)]
    deadline = time.monotonic() + 4
    for index, (element, depth) in enumerate(queue):
        if index >= 260 or time.monotonic() >= deadline:
            break
        element_role = ax.text(element, "AXRole")
        if element_role == "AXWebArea":
            details["own_web_area"] = True
        if depth < 14:
            for child in ax.children(element):
                if ax.owns(child):
                    queue.append((child, depth + 1))
                elif ax.element_pid(child) not in (None, 0):
                    details["foreign_child"] = True
                    if inspect_boundary and "foreign_boundary" not in details:
                        details["foreign_boundary"] = boundary_observation(ax, child, element, windows[0])
        if element_role != role:
            continue
        if not any(ax.text(element, key) == name for key in ("AXTitle", "AXDescription", "AXValue")):
            if role != "AXHeading" or not any(
                ax.owns(child) and ax.text(child, "AXRole") == "AXStaticText"
                and ax.text(child, "AXValue") == name
                for child in ax.children(element)
            ):
                continue
        if role == "AXButton" and (not ax.enabled(element) or "AXPress" not in ax.actions(element)):
            continue
        if not any(ax.equal(element, other) for other in matches):
            matches.append(element)
    details["exact_target_observed"] = len(matches) == 1
    if observation is not None:
        observation.update(details)
    require(len(matches) <= 1, "macos_first_use_ambiguous_accessible_control")
    return matches[0] if matches else None


def press(ui, name, guard):
    button = ui.await_target(lambda: controls(ui, name, "AXButton"), name)
    guard()
    require(ui.ax.owns(button) and ui.ax.perform(button, ui.ax.name("AXPress")) == 0,
            "macos_first_use_press_not_acknowledged")


def cold_entry(ui, observation):
    opened = controls(ui, PROJECT_TITLE, "AXHeading", observation, inspect_boundary=True)
    if opened:
        return 'opened'
    saved = controls(ui, f"Open {PROJECT_TITLE}", "AXButton", observation, inspect_boundary=True)
    if saved:
        return 'saved'
    if controls(ui, "Open project library", "AXButton", observation, inspect_boundary=True):
        return 'library'
    return None


def observe_project(ui):
    ui.await_target(lambda: controls(ui, PROJECT_TITLE, "AXHeading"), "saved project heading")


def retained_archive(path):
    from ci_macos_package_metadata import read_zip

    regular_file(path, 32 * 1024 * 1024)
    members = read_zip(path.read_bytes(), RETAINED_ZIP_SHA, RETAINED_MEMBERS)
    smoke = json.loads(members["ci-evidence/macos-dmg-smoke.json"])
    require(smoke["candidate"]["source_revision"] == RETAINED_SOURCE
            and smoke["automated_inspection"]["status"] == "PASS"
            and smoke["automated_inspection"]["cargo_build_binding"]["status"] == "CAPTURED_ROOT_BINARY_BYTE_EXACT",
            "macos_first_use_retained_smoke_mismatch")
    return members[RETAINED_DMG], smoke["automated_inspection"]["binary"]


def copy_retained_candidate(temp, output):
    dmg_bytes, binary_check = retained_archive(temp / "motionwright-retained-macos.zip")
    dmg = output / "candidate.dmg"
    dmg.write_bytes(dmg_bytes)
    mount = output / "mount"
    mount.mkdir()
    app = output / "Motionwright.app"
    subprocess.run(["/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint",
                    str(mount), str(dmg)], check=True, timeout=45, stdout=subprocess.DEVNULL)
    try:
        original, = tuple(mount.glob("*.app"))
        require(original.is_dir() and not original.is_symlink(), "macos_first_use_invalid_retained_bundle")
        subprocess.run(["/usr/bin/ditto", str(original), str(app)], check=True, timeout=30)
    finally:
        subprocess.run(["/usr/bin/hdiutil", "detach", str(mount)], check=True, timeout=30,
                       stdout=subprocess.DEVNULL)
    binary = app / "Contents/MacOS/motionwright-desktop"
    require(regular_file(binary, 512 * 1024 * 1024) == {
        "bytes": binary_check["binary_bytes"], "sha256": binary_check["binary_sha256"]},
        "macos_first_use_retained_binary_mismatch")
    return app, binary, binary_check


def observe_retained_cold_ax():
    source, run = admit_runner(os.environ, platform.system(), platform.machine(), retained=True)
    require(not any(name in os.environ for name in ("MOTIONWRIGHT_SEMWRIGHT_CONNECTION", "GH_TOKEN")),
            "macos_first_use_not_offline")
    temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    output = temp / f"motionwright-macos-retained-ax-{run}"
    output.mkdir(mode=0o700)
    report = {"schema": "motionwright.macos-retained-ax/1", "observer_source": source,
              "product_source": RETAINED_SOURCE, "original_run": 46202865021,
              "original_artifact": 15287076721, "archive_sha256": RETAINED_ZIP_SHA,
              "status": "NOT_OBSERVED", "project_creation": "NOT_RUN",
              "installed_first_use_acceptance": "NOT_RUN", "launches": []}
    try:
        app, binary, _ = copy_retained_candidate(temp, output)

        sys.path.insert(0, str(ROOT / "tooling/otio-media"))
        from kdenlive_macos_editor import Accessibility, EditorUI, editor_pid_executable

        data = Path.home().resolve(strict=True) / "Library/Application Support" / IDENTIFIER
        require(not os.path.lexists(data), "macos_first_use_app_data_already_exists")
        for _ in range(2):
            ax = Accessibility()
            try:
                with launch(app, binary, editor_pid_executable) as (pid, guard):
                    ax.attach(pid)
                    require(all(item["pid"] != pid for item in report["launches"]),
                            "macos_first_use_pid_was_reused")
                    observed = {"pid": pid, "samples": []}
                    report["launches"].append(observed)
                    ui = EditorUI(ax, guard)
                    deadline = time.monotonic() + 14
                    while time.monotonic() < deadline:
                        guard()
                        ax.next_snapshot()
                        snapshot = {}
                        controls(ui, "Create editable motion example", "AXButton", snapshot,
                                 inspect_boundary=True)
                        samples = observed["samples"]
                        if len(samples) < 12 and (not samples or samples[-1] != snapshot):
                            samples.append(snapshot)
                        observed["last_sample"] = snapshot
                        time.sleep(0.35)
                    require(any(item.get("matching_windows") == 1 for item in observed["samples"]),
                            "macos_first_use_window_not_observed")
            finally:
                ax.close()
        report["status"] = "OBSERVED"
        return 0
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as error:
        report["error_kind"] = type(error).__name__
        if re.fullmatch(r"macos_first_use_[a-z_]+", str(error)):
            report["error_code"] = str(error)
        return 1
    finally:
        publish(output, "result.json", report)


def main(*, retained=False):
    observer, run = admit_runner(os.environ, platform.system(), platform.machine(), retained=retained)
    source = RETAINED_SOURCE if retained else observer
    product = ROOT / "retained-product-source" if retained else ROOT
    if retained:
        require(os.environ.get("MW_MACOS_VERIFY_RETAINED_FIRST_USE") == "true"
                and "GH_TOKEN" not in os.environ, "macos_first_use_retained_action_not_admitted")
    require("MOTIONWRIGHT_SEMWRIGHT_CONNECTION" not in os.environ, "macos_first_use_not_offline")
    temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    output = temp / f"motionwright-macos-first-use-{run}-1"
    output.mkdir(mode=0o700)
    result = {"schema": "motionwright.macos-installed-first-use/1",
              "source_sha": source, "run_id": run, "run_attempt": 1, "status": "NOT_VERIFIED",
              "human_install_acceptance": "NOT_RUN", "release_published": False}
    if retained:
        result.update(observer_source_sha=observer, original_artifact=15287076721,
                      original_run=46202865021, original_archive_sha256=RETAINED_ZIP_SHA)
    stage = "admit_candidate"
    try:
        if retained:
            app, binary, original = copy_retained_candidate(temp, output)
            result.update(dmg_sha256=RETAINED_MEMBERS[RETAINED_DMG][1],
                          binary_sha256=original["binary_sha256"])
        else:
            app = temp / "motionwright-macos-smoke/installed/Motionwright.app"
            binary = app / "Contents/MacOS/motionwright-desktop"
            inspected = ROOT / "ci-evidence/macos-dmg-smoke.json"
            regular_file(inspected, 2 * 1024 * 1024)
            smoke = json.loads(inspected.read_bytes())
            inspection = smoke["automated_inspection"]
            original = inspection["binary"]
            require(smoke["candidate"]["source_revision"] == source and smoke["bundle_kind"] == "dmg"
                    and inspection["status"] == "PASS"
                    and inspection["cargo_build_binding"]["status"] == "CAPTURED_ROOT_BINARY_BYTE_EXACT"
                    and regular_file(binary, 512 * 1024 * 1024) == {
                        "bytes": original["binary_bytes"], "sha256": original["binary_sha256"]},
                    "macos_first_use_installed_binary_changed")
            result.update(dmg_sha256=smoke["candidate_archive"]["sha256"],
                          binary_sha256=original["binary_sha256"])
        cohort = admit_checkout(product, source)
        data = Path.home().resolve(strict=True) / "Library/Application Support" / IDENTIFIER
        require(not os.path.lexists(data), "macos_first_use_app_data_already_exists")

        # The installed-editor harness already implements bounded, PID-owned AX.
        sys.path.insert(0, str(ROOT / "tooling/otio-media"))
        from kdenlive_macos_editor import Accessibility, EditorUI, editor_pid_executable

        stage = "admit_accessibility"
        first_ax = Accessibility()
        try:
            stage = "launch_first"
            with launch(app, binary, editor_pid_executable) as (first_pid, guard):
                first_ax.attach(first_pid)
                stage = "observe_initial_library"
                ui = EditorUI(first_ax, guard)
                initial_library = result["initial_library_ax"] = {}
                # A fresh Store starts with Studio's modal library already open.
                button = ui.await_target(
                    lambda: controls(ui, "Create editable motion example", "AXButton", initial_library),
                    "create the synthetic example",
                )
                stage = "create_once"
                guard()
                publish(output, "create-intent.json", {
                    "source_sha": source, "pid": first_pid, "title": PROJECT_TITLE,
                })
                require(first_ax.owns(button)
                        and first_ax.perform(button, first_ax.name("AXPress")) == 0,
                        "macos_first_use_create_not_acknowledged")
                stage = "observe_created_project"
                observe_project(ui)
        finally:
            first_ax.close()
        stage = "verify_saved_sqlite"
        initial = read_snapshot(data, storage_cohort=cohort, expected_title=PROJECT_TITLE)
        result.update(first_pid=first_pid, first_saved_sqlite={
            "schema_version": initial.schema_version, "event_count": initial.event_count,
            "revision": initial.revision, "document_sha256": initial.document_sha256,
        })

        stage = "launch_cold"
        second_ax = Accessibility()
        try:
            with launch(app, binary, editor_pid_executable) as (second_pid, guard):
                require(second_pid != first_pid, "macos_first_use_pid_was_reused")
                result["cold_pid"] = second_pid
                second_ax.attach(second_pid)
                stage = "observe_reopened_project"
                ui = EditorUI(second_ax, guard)
                reopen_ax = result["cold_library_ax"] = {}
                # Startup can reopen the project or show the modal library.
                # Choose the entry point only when neither is already present.
                entry = ui.await_target(
                    lambda: cold_entry(ui, reopen_ax), "cold workspace or saved project"
                )
                if entry != 'opened':
                    if entry == 'library':
                        press(ui, "Open project library", guard)
                    press(ui, f"Open {PROJECT_TITLE}", guard)
                observe_project(ui)
        finally:
            second_ax.close()
        stage = "verify_reopened_sqlite"
        reopened = read_snapshot(data, storage_cohort=cohort, expected_title=PROJECT_TITLE)
        persistence = attest_persistence(initial, reopened)
        require(regular_file(binary, 512 * 1024 * 1024)["sha256"] == result["binary_sha256"]
                and admit_checkout(product, source) == cohort, "macos_first_use_original_changed")
        result.update(status="PASS", first_pid=first_pid, cold_pid=second_pid, persistence=persistence)
        return 0
    except (ValueError, OSError, TimeoutError, subprocess.SubprocessError, KeyError, TypeError) as error:
        result.update(failed_stage=stage, error_kind=type(error).__name__)
        if re.fullmatch(r"macos_first_use_[a-z_]+", str(error)):
            result["error_code"] = str(error)
        print(f"macOS installed first use stopped at {stage} ({type(error).__name__})", file=sys.stderr)
        return 1
    finally:
        publish(output, "result.json", result)


if __name__ == "__main__":
    if sys.argv[1:] == ["--retained-cold-ax"]:
        raise SystemExit(observe_retained_cold_ax())
    if sys.argv[1:] == ["--retained-first-use"]:
        raise SystemExit(main(retained=True))
    require(len(sys.argv) == 1, "macos_first_use_unknown_invocation")
    raise SystemExit(main())
