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
SAVED_PROJECT_LABELS = (f"Open {PROJECT_TITLE}", f"Reopen {PROJECT_TITLE}")


def admit_runner(env, system, machine):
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
    role = ax.text(element, "AXRole")
    if role not in {"AXWebArea", "AXScrollArea", "AXGroup", "AXUnknown", "AXWindow"}:
        role = "other"
    parent_ref = ax.value(element, "AXParent")
    window_ref = ax.value(element, "AXWindow")
    top_ref = ax.value(element, "AXTopLevelUIElement")
    loaded = ax.value(element, "AXLoaded")
    return {
        "role": role,
        "parent_matches": bool(parent_ref and ax.equal(parent_ref, parent)),
        "window_matches": bool(ax.owns(window_ref) and ax.equal(window_ref, window)),
        "top_level_matches": bool(ax.owns(top_ref) and ax.equal(top_ref, window)),
        "loaded": (bool(ax.boolean_value(loaded))
                   if loaded and ax.type_id(loaded) == ax.boolean_type else None),
    }


def is_attached_child(ax, child, parent, process):
    if ax.element_pid(child) != process:
        return False
    reported_parent = ax.value(child, "AXParent")
    return reported_parent is not None and ax.equal(reported_parent, parent)


def diagnostic_attached_group(ax, root, process, deadline):
    """Count roles and exact fixed labels without turning a remote node into a target."""
    max_nodes, max_depth = 48, 8
    roles = {"AXGroup", "AXWebArea", "AXScrollArea", "AXHeading", "AXStaticText",
             "AXButton", "AXWindow", "AXUnknown"}
    result = {
        "roles": {},
        "exact_project_heading_observed": False,
        "exact_saved_project_button_observed": False,
        "exact_library_button_observed": False,
        "refused_edges": 0,
        "budget_reached": False,
    }
    queue = [(root, 0, None)]
    for element, depth, parent_role in queue:
        if time.monotonic() >= deadline:
            result["budget_reached"] = True
            break
        role = ax.text(element, "AXRole")
        bucket = role if role in roles else "other"
        result["roles"][bucket] = result["roles"].get(bucket, 0) + 1
        if role in {"AXHeading", "AXButton"}:
            labels = {ax.text(element, key) for key in ("AXTitle", "AXDescription", "AXValue")}
            if role == "AXHeading":
                result["exact_project_heading_observed"] |= PROJECT_TITLE in labels
            else:
                result["exact_saved_project_button_observed"] |= not labels.isdisjoint(SAVED_PROJECT_LABELS)
                result["exact_library_button_observed"] |= "Open project library" in labels
        elif role == "AXStaticText" and parent_role == "AXHeading":
            result["exact_project_heading_observed"] |= ax.text(element, "AXValue") == PROJECT_TITLE

        if depth >= max_depth or time.monotonic() >= deadline:
            result["budget_reached"] = True
            continue
        for child in ax.children(element):
            if len(queue) >= max_nodes or time.monotonic() >= deadline:
                result["budget_reached"] = True
                break
            if is_attached_child(ax, child, element, process):
                queue.append((child, depth + 1, role))
            else:
                result["refused_edges"] += 1
    return result


def controls(ui, name, role, observation=None, *, inspect_boundary=False, read_attached_heading=False):
    ax = ui.ax
    names = (name,) if isinstance(name, str) else name
    read_attached_heading = read_attached_heading and role == "AXHeading"
    main = ui.top_window()
    windows = []
    for window in (main, *ax.children(ax.app, "AXWindows")):
        if (ax.owns(window) and ax.text(window, "AXRole") == "AXWindow"
                and ax.text(window, "AXTitle") == "Motionwright" and not ax.flag(window, "AXMinimized")
                and not any(ax.equal(window, known) for known in windows)):
            windows.append(window)
    details = {"main_window_owned": ax.owns(main), "matching_windows": len(windows),
               "own_web_area": False, "foreign_child": False, "exact_target_observed": False}
    if read_attached_heading:
        details["attached_web_area"] = False
    if observation is not None:
        observation.update(details)
    require(len(windows) <= 1, "macos_first_use_ambiguous_window")
    if not windows:
        return None

    matches = []
    window = windows[0]
    queue = [(window, 0, None, False)]
    deadline = time.monotonic() + 4
    for index, (element, depth, attached_process, in_web_area) in enumerate(queue):
        if index >= 260 or time.monotonic() >= deadline:
            break
        element_role = ax.text(element, "AXRole")
        if element_role == "AXWebArea":
            in_web_area = True
            details["own_web_area" if attached_process is None else "attached_web_area"] = True
        if depth < 14:
            for child in ax.children(element):
                if attached_process is not None:
                    if is_attached_child(ax, child, element, attached_process):
                        queue.append((child, depth + 1, attached_process, in_web_area))
                elif ax.owns(child):
                    queue.append((child, depth + 1, None, False))
                elif (process := ax.element_pid(child)) not in (None, 0):
                    details["foreign_child"] = True
                    inspect = inspect_boundary and "foreign_boundary" not in details
                    if inspect or read_attached_heading:
                        boundary = boundary_observation(ax, child, element, window)
                        linked = (boundary["parent_matches"] and boundary["window_matches"]
                                  and boundary["top_level_matches"])
                        if inspect:
                            details["foreign_boundary"] = boundary
                            if linked and boundary["role"] == "AXGroup":
                                details["attached_group_diagnostic"] = diagnostic_attached_group(
                                    ax, child, process, deadline,
                                )
                        # WebKit can present the saved view across a process boundary.
                        # Read only within the branch linked back to this owned window.
                        if read_attached_heading and linked and boundary["role"] in {"AXGroup", "AXWebArea"}:
                            queue.append((child, depth + 1, process, False))
        if element_role != role or (attached_process is not None and not in_web_area):
            continue
        if not any(ax.text(element, key) in names for key in ("AXTitle", "AXDescription", "AXValue")):
            if role != "AXHeading" or not any(
                (ax.owns(child) if attached_process is None
                 else is_attached_child(ax, child, element, attached_process))
                and ax.text(child, "AXRole") == "AXStaticText"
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


def press_selected_button(ui, name, button, guard):
    guard()
    ax = ui.ax
    require(ax.owns(button) and ax.text(button, "AXRole") == "AXButton"
            and any(ax.text(button, key) == name for key in ("AXTitle", "AXDescription", "AXValue"))
            and ax.enabled(button) and "AXPress" in ax.actions(button)
            and ax.perform(button, ax.name("AXPress")) == 0,
            "macos_first_use_press_not_acknowledged")


def press_saved_project(ui, button, guard):
    guard()
    labels = {ui.ax.text(button, key) for key in ("AXTitle", "AXDescription", "AXValue")}
    selected = labels.intersection(SAVED_PROJECT_LABELS)
    require(len(selected) == 1, "macos_first_use_exact_saved_project_label_missing")
    press_selected_button(ui, next(iter(selected)), button, guard)


def cold_entry(ui, observation):
    opened = controls(ui, PROJECT_TITLE, "AXHeading", observation, read_attached_heading=True)
    if opened:
        return "opened", None
    saved = controls(ui, SAVED_PROJECT_LABELS, "AXButton", observation)
    if saved:
        return "saved", saved
    library = controls(ui, "Open project library", "AXButton", observation)
    return ("library", library) if library else None


def observe_project(ui, *, cold=False):
    return ui.await_target(
        lambda: controls(ui, PROJECT_TITLE, "AXHeading", read_attached_heading=cold),
        "saved project heading",
    )


def observe_cold_reopen(ui, guard, result):
    observation = result["cold_library_ax"] = {}
    result["cold_phase"] = "find_entry"
    try:
        entry, button = ui.await_target(
            lambda: cold_entry(ui, observation), "cold workspace or saved project"
        )
    except TimeoutError:
        if observation.get("foreign_child"):
            details = result["cold_timeout_ax"] = {}
            try:
                guard()
                ui.ax.next_snapshot()
                controls(ui, PROJECT_TITLE, "AXHeading", details, inspect_boundary=True)
                guard()
            except (ValueError, OSError, TimeoutError, subprocess.SubprocessError):
                result["cold_timeout_ax"] = {"diagnostic_unavailable": True}
        raise

    result["cold_entry"] = entry
    if entry != "opened":
        if entry == "library":
            result["cold_phase"] = "press_library"
            press_selected_button(ui, "Open project library", button, guard)
            result["cold_phase"] = "select_saved_project"
            saved_observation = result["cold_saved_project_ax"] = {}
            button = ui.await_target(
                lambda: controls(ui, SAVED_PROJECT_LABELS, "AXButton", saved_observation),
                "saved project control",
            )
        result["cold_phase"] = "select_saved_project"
        press_saved_project(ui, button, guard)
        result["cold_phase"] = "observe_project_heading"
        observe_project(ui, cold=True)
    result["cold_phase"] = "heading_verified"


def main():
    source, run = admit_runner(os.environ, platform.system(), platform.machine())
    temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    output = temp / f"motionwright-macos-first-use-{run}-1"
    output.mkdir(mode=0o700)
    app = temp / "motionwright-macos-smoke/installed/Motionwright.app"
    return observe_first_use(source, run, ROOT, app, ROOT / "ci-evidence/macos-dmg-smoke.json", output)


def observe_first_use(source, run, product, app, inspected, output, *, provenance=None, cold_window=None):
    result = {"schema": "motionwright.macos-installed-first-use/1",
              "source_sha": source, "run_id": run, "run_attempt": 1, "status": "NOT_VERIFIED",
              "human_install_acceptance": "NOT_RUN", "release_published": False}
    stage = "admit_candidate"
    if provenance is not None:
        result.update(package_provenance=provenance)
    try:
        require("MOTIONWRIGHT_SEMWRIGHT_CONNECTION" not in os.environ, "macos_first_use_not_offline")
        binary = app / "Contents/MacOS/motionwright-desktop"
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
        cold_timeout = None
        second_ax = Accessibility()
        try:
            with launch(app, binary, editor_pid_executable) as (second_pid, guard):
                require(second_pid != first_pid, "macos_first_use_pid_was_reused")
                result["cold_pid"] = second_pid
                second_ax.attach(second_pid)
                stage = "observe_reopened_project"
                ui = EditorUI(second_ax, guard)
                try:
                    observe_cold_reopen(ui, guard, result)
                except TimeoutError as error:
                    if cold_window is None:
                        raise
                    cold_timeout = error
                    try:
                        result["cold_window"] = {"status": "REVIEW_REQUIRED", **cold_window(second_pid, guard)}
                    except (OSError, ValueError, TimeoutError, subprocess.SubprocessError) as capture_error:
                        detail = str(capture_error)
                        result["cold_window"] = {
                            "status": "UNAVAILABLE",
                            "error": (detail if re.fullmatch(r"macos_retained_[a-z_]+", detail)
                                      else type(capture_error).__name__),
                        }
        finally:
            second_ax.close()
        stage = "verify_reopened_sqlite"
        reopened = read_snapshot(data, storage_cohort=cohort, expected_title=PROJECT_TITLE)
        persistence = attest_persistence(initial, reopened)
        require(regular_file(binary, 512 * 1024 * 1024)["sha256"] == result["binary_sha256"]
                and admit_checkout(product, source) == cohort, "macos_first_use_original_changed")
        result["persistence"] = persistence
        if cold_timeout is not None:
            stage = "observe_reopened_project"
            raise cold_timeout
        result["status"] = "PASS"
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
    raise SystemExit(main())
