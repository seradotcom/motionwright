"""Observe two saved branch differences in a fresh packaged Linux desktop."""

import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
from urllib.parse import quote
import uuid

BRANCH = "Alternate cut"
MUTATIONS = ("add_scene", "create_branch", "set_lock", "add_marker")
COUNT_LABEL = "Showing changes 1–2 of 2. Page 1 of 1."
MARKER_SUMMARY = "A saved timeline marker is absent from this alternative"
LOCK_SUMMARY = "An active style lock is absent from this alternative"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sqlite_state(database):
    """Take one coherent, read-only snapshot of project, journal and receipts."""
    uri = "file:" + quote(str(database.resolve(strict=True)), safe="/") + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True, timeout=3)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        db.execute("BEGIN")
        require(db.execute("PRAGMA quick_check(1)").fetchone() == ("ok",), "SQLite integrity check failed")
        rows = db.execute("SELECT id,generation,revision,document_json FROM projects LIMIT 2").fetchall()
        require(len(rows) == 1, "Expected one isolated project")
        project_id, generation, revision, encoded = rows[0]
        require(0 < len(encoded.encode()) <= 2 * 1024**2, "Unexpected project document size")
        document = json.loads(encoded)
        require((document["id"], document["generation"], document["revision"])
                == (project_id, generation, revision), "Project document and SQLite columns disagree")
        events = db.execute("SELECT * FROM events ORDER BY revision LIMIT 16").fetchall()
        receipts = db.execute("SELECT * FROM receipts ORDER BY request_id LIMIT 16").fetchall()
        require(len(events) < 16 and len(receipts) < 16
                and db.execute("SELECT count(*) FROM production_receipts").fetchone() == (0,),
                "Unexpected write roster or production receipt")
    return {
        "document": document,
        "document_sha256": hashlib.sha256(encoded.encode()).hexdigest(),
        "events": events,
        "receipts": receipts,
    }


def authored_receipt_revisions(start, current, events):
    before = {row[:2]: row for row in start["receipts"]}
    after = {row[:2]: row for row in current["receipts"]}
    require(all(after.get(key) == row for key, row in before.items()),
            "Original receipt identity or bytes changed")
    new_rows = [row for key, row in after.items() if key not in before]
    require(len(new_rows) == len(events),
            f"Expected {len(events)} new apply receipts; observed {len(new_rows)}")

    project = start["document"]
    events_by_revision = {row[2]: row for row in events}
    seen = set()
    for project_id, request_id, request_sha, encoded, _, version, binding in new_rows:
        outcome = json.loads(encoded)
        result = outcome["project"]
        revision = result["revision"]
        require(version == 1 and isinstance(binding, str) and bool(binding)
                and project_id == project["id"]
                and (result["id"], result["generation"], result["active_branch"])
                == (project_id, project["generation"], project["active_branch"])
                and type(revision) is int and revision in events_by_revision and revision not in seen
                and outcome["previous_revision"] == revision - 1
                and outcome["request_id"] == request_id and outcome["replayed"] is False,
                "Apply receipt result is not bound to its unique project revision")
        # Store serializes the typed Change both here and in the original event.
        # Preserve those exact bytes when reconstructing serde's (UUID, Change) tuple.
        event_json = events_by_revision[revision][4]
        expected = hashlib.sha256(f'["{project_id}",{event_json}]'.encode()).hexdigest()
        require(request_sha == expected, "Apply receipt does not match its authored event digest")
        seen.add(revision)
    return sorted(seen)


def authored_inputs(start, current):
    initial, document = start["document"], current["document"]
    require((document["id"], document["generation"], document["active_branch"])
            == (initial["id"], initial["generation"], initial["active_branch"]),
            "Project or active branch changed")
    require(current["events"][:len(start["events"])] == start["events"], "Original event history changed")
    appended = current["events"][len(start["events"]):]
    revision = initial["revision"]
    require(document["revision"] == revision + len(MUTATIONS)
            and [row[2] for row in appended] == list(range(revision + 1, document["revision"] + 1))
            and all(row[1] == initial["id"] and row[3] == "change" for row in appended),
            "Expected four contiguous authored changes")
    receipt_revisions = authored_receipt_revisions(start, current, appended)
    changes = [json.loads(row[4]) for row in appended]
    require(tuple(change["type"] for change in changes) == MUTATIONS,
            "The actual journal has other mutations")
    require(changes[1] == {"type": "create_branch", "name": BRANCH},
            "Saved branch differs from the requested alternative")
    branch, = [branch for branch in document["branches"] if branch["id"] != document["active_branch"]]
    require(branch["name"] == BRANCH and branch["parent_branch"] == document["active_branch"]
            and branch["base_revision"] == branch["head_revision"] == revision + 1,
            "Saved alternative does not identify the pre-edit branch")
    alternative, = [workspace["current_state"] for workspace in document["branch_workspaces"]
                    if workspace["branch_id"] == branch["id"]]
    require(not alternative["markers"] and not alternative["locks"] and len(alternative["scenes"]) == 1
            and alternative["scenes"] == document["scenes"],
            "The alternative must contain the same scene and neither authored delta")
    marker, = document["markers"]
    lock, = document["locks"]
    require(marker["label"] == changes[3]["label"] == "Marker 1"
            and marker["at"] == changes[3]["at"],
            "The persisted marker disagrees with its journal row")
    require(lock["kind"] == changes[2]["kind"] == "style"
            and lock["resource"] == changes[2]["resource"] == "project:" + initial["id"],
            "The persisted style lock disagrees with its journal row")
    active, = [branch for branch in document["branches"] if branch["id"] == document["active_branch"]]
    require(active["head_revision"] == document["revision"], "Active branch head differs from the observed revision")
    return {
        "project_id": str(uuid.UUID(initial["id"])),
        "generation": str(uuid.UUID(initial["generation"])),
        "active_branch_id": str(uuid.UUID(initial["active_branch"])),
        "alternative_branch_id": str(uuid.UUID(branch["id"])),
        "active_base_revision": active["base_revision"],
        "alternative_base_revision": branch["base_revision"],
        "alternative_head_revision": branch["head_revision"],
        "marker_id": str(uuid.UUID(marker["id"])),
        "lock_id": str(uuid.UUID(lock["id"])),
        "observed_revision": document["revision"],
        "document_sha256": current["document_sha256"],
        "authored_events": list(MUTATIONS),
        "authored_receipt_revisions": receipt_revisions,
    }


def comparison_predicates(labels, differences_text, articles, inputs):
    active = f'Active base/head: r{inputs["active_base_revision"]}/r{inputs["observed_revision"]}'
    alternative = f'Alternative base/head: r{inputs["alternative_base_revision"]}/r{inputs["alternative_head_revision"]}'
    lines = (differences_text or "").rstrip("\n").split("\n")
    marker_row = ["Markers", MARKER_SUMMARY, "marker:" + inputs["marker_id"]]
    lock_row = ["Locks", LOCK_SUMMARY, "lock:" + inputs["lock_id"]]
    return {
        "heading": "Compare editable alternatives" in labels,
        "active_head": active in labels,
        "alternative_head": alternative in labels,
        "pagination": len(lines) == 7 and lines[-1] == COUNT_LABEL and COUNT_LABEL in labels,
        "marker_row": len(articles) == 2 and set(marker_row[:2]) <= articles[0] and lines[:3] == marker_row,
        "lock_row": len(articles) == 2 and set(lock_row[:2]) <= articles[1] and lines[3:6] == lock_row,
    }


def fresh_create_button(bridge, button, label):
    current = bridge.refresh_view(button.node)
    require(current.name == label and current.role == "button"
            and "visible" in current.states and "defunct" not in current.states,
            "The source-bound create control changed while waiting")
    if {"enabled", "sensitive"} <= current.states:
        return current
    return None


def worker(stage, binding, evidence, revision, inputs):
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib
    import linux_first_use_accessible as ui
    from linux_installed_aac31 import ReviewBridge, bring_into_view, exact, invoke, press, same_window, wait_for

    require(Atspi.init() in (0, 1), "AT-SPI initialization failed")
    deadline = time.monotonic() + 36
    bridge = ReviewBridge(Atspi, deadline=deadline, glib=GLib)
    require(ui.x11_identity(deadline=deadline) == binding, "The installed window changed")
    journal = ui.DiskJournal(evidence)

    def click(label, step):
        press(bridge, binding, label, journal, step, seconds=12)

    def view(label):
        return wait_for(bridge, lambda: exact(bridge, binding, label), seconds=12)

    def bounded_text(node, *, limit):
        if "Text" in bridge.call(node.get_interfaces):
            count = bridge.call(bridge.api.Text.get_character_count, node)
            if type(count) is int and 0 < count <= limit:
                return bridge.call(bridge.api.Text.get_text, node, 0, count)
        return None

    def read_labels(root):
        values = set()
        for item in ui.walk(bridge, root):
            if "visible" not in item.states or "defunct" in item.states:
                continue
            values.add(item.name)
            values.add(bounded_text(item.node, limit=256))
        return values

    def screenshot(label):
        gi.require_version("Gdk", "3.0")
        gi.require_version("GdkX11", "3.0")
        from gi.repository import Gdk, GdkX11

        display = Gdk.Display.open(os.environ["DISPLAY"])
        require(display is not None, "The isolated X11 display is unavailable")
        window = GdkX11.X11Window.foreign_new_for_display(display, int(binding["window"], 16))
        require(window is not None, "The bound X11 window is unavailable")
        width, height = window.get_width(), window.get_height()
        require(320 <= width <= 1920 and 180 <= height <= 1080, "Capture resolution is outside bounds")
        frame = Gdk.pixbuf_get_from_window(window, 0, 0, width, height)
        require(frame is not None and ui.x11_identity(deadline=deadline) == binding,
                "The original X11 pixels could not be captured")
        require(frame.savev(str(evidence / (label + ".original.png")), "png", [], []),
                "Failed to retain the original comparison screenshot")

    try:
        if stage == "scene":
            click("Add scene", "open-scene-creation")
            click("Add", "add-scene")
        elif stage == "changes":
            click("Changes", "open-changes")
        elif stage == "branch":
            field = bring_into_view(bridge, binding, view("New branch name"))
            interfaces = set(bridge.call(field.node.get_interfaces))
            require(field.role in {"entry", "text"} and {"editable", "enabled", "sensitive"} <= field.states
                    and {"Text", "Component"} <= interfaces and bridge.read_text(field.node) == "",
                    "Expected one blank editor for the alternative name")
            require(bridge.focus_title(field.node), "Could not focus the alternative name")
            same_window(bridge, binding, field)
            focused = subprocess.check_output(["xdotool", "getwindowfocus"], timeout=3, text=True).strip()
            require(int(focused) == int(binding["window"], 16)
                    and bridge.call(field.node.get_state_set).contains(Atspi.StateType.FOCUSED),
                    "X11 and the alternative name do not share focus")
            journal.put("type-branch-intent", {"binding": binding, "automatic_retry": False})
            subprocess.run(["xdotool", "type", "--clearmodifiers", "--delay", "20", BRANCH],
                           timeout=7, check=True)
            require(bridge.read_text(field.node) == BRANCH, "The alternative name did not round-trip")
            same_window(bridge, binding, field)
            label = "Create from r" + str(revision)
            button = wait_for(bridge, lambda: exact(bridge, binding, label, button=True), seconds=8)
            same_window(bridge, binding, button)
            ready = {"enabled", "sensitive"}
            states = {"cached_enabled": ready <= button.states, "fresh_enabled": False,
                      "exact_draft_text": True}

            def observe_create():
                bridge.pump()
                current = fresh_create_button(bridge, button, label)
                states["fresh_enabled"] = current is not None
                if current is None:
                    raise ui.NotReady("CREATE_ALTERNATIVE_CONTROL_STILL_DISABLED")
                return current

            try:
                current = wait_for(bridge, observe_create, seconds=12)
            except Exception:
                journal.put("create-alternative-state", {**states, "binding": binding})
                screenshot("branch-unavailable")
                raise

            journal.put("create-alternative-state", {**states, "binding": binding})
            invoke(bridge, binding, current, journal, "create-alternative")
        elif stage == "canvas":
            click("Canvas", "open-canvas")
        elif stage == "lock":
            control = bring_into_view(bridge, binding, view("Protect style"))
            invoke(bridge, binding, control, journal, "protect-project-style")
        elif stage == "timeline":
            click("Timeline", "open-timeline")
        elif stage == "marker":
            click("Marker", "add-marker")
        elif stage == "review":
            click("Review", "open-review")
        elif stage == "comparison":
            section = bring_into_view(bridge, binding, view("Creative alternatives evidence"))

            def observe_pagination():
                if COUNT_LABEL not in read_labels(section.node):
                    raise ui.NotReady("TWO_COMPARISON_ROWS_NOT_VISIBLE")

            wait_for(bridge, observe_pagination, seconds=12)
            same_window(bridge, binding, section)
            screenshot("comparison")
            differences = exact(bridge, binding, "Source alternative differences", within=section.node)
            same_window(bridge, binding, differences)
            articles = [
                node for node in bridge.children(differences.node)
                if bridge.call(node.get_role) == Atspi.Role.ARTICLE
            ]
            require(len(articles) <= 4, "The comparison article roster exceeds its observation budget")
            article_labels = [read_labels(article) for article in articles]
            checks = comparison_predicates(
                read_labels(section.node), bounded_text(differences.node, limit=512), article_labels, inputs,
            )
            same_window(bridge, binding, differences)
            journal.put("comparison-predicates", {"binding": binding, "matches": checks})
            require(all(checks.values()), "At least one exact comparison predicate did not match")
            journal.put("comparison-observed", {"binding": binding, "source": inputs,
                       "predicates": checks, "difference_count": 2})
    finally:
        journal.close()


def observe(args):
    import linux_cold_start as cold
    import linux_first_use_accessible as ui
    from linux_gui_probe import run_probe
    from native_host_installed_shared_state import executing_desktop
    from storage_schema_contract import admit_checkout

    require(os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("GITHUB_RUN_ATTEMPT") == "1",
            "Expected a fresh hosted observation")
    cohort = admit_checkout(args.candidate_checkout, args.source_sha)
    args.evidence.mkdir(mode=0o700)
    args.scratch.mkdir(mode=0o700)
    result = {}

    def interact(root):
        return cold._first_project_window_interaction(root, storage_cohort=cohort)

    def ready(root):
        if not cold._bootstrap_committed(root, storage_cohort=cohort):
            return False
        database = cold._safe_database(root / "data")
        start = sqlite_state(database)
        require(not start["document"]["scenes"] and not start["document"]["markers"]
                and not start["document"]["locks"] and len(start["document"]["branches"]) == 1,
                "First project does not have the intended empty baseline")
        binding = ui.x11_identity(deadline=time.monotonic() + 5)
        runtime = executing_desktop(binding, args.binary)
        require(runtime["sha256"] == args.binary_sha256, "The executing binary does not match the AppImage")

        def step(stage, *, revision=0, inputs=None):
            with (args.evidence / (stage + ".worker.log")).open("xb") as stream:
                subprocess.run(
                    [sys.executable, "-B", __file__, "--worker", stage, "--binding", json.dumps(binding),
                     "--evidence", str(args.evidence), "--revision", str(revision), "--inputs", json.dumps(inputs)],
                    stdout=stream, stderr=subprocess.STDOUT, timeout=45, check=True,
                )

        before = start
        stages = (("scene", None), ("branch", "changes"), ("lock", "canvas"), ("marker", "timeline"))
        for (mutation, navigation), expected_change in zip(stages, MUTATIONS, strict=True):
            expected = before["document"]["revision"] + 1
            if navigation:
                step(navigation)
            step(mutation, revision=expected - 1)
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                current = sqlite_state(database)
                require((current["document"]["id"], current["document"]["generation"])
                        == (start["document"]["id"], start["document"]["generation"])
                        and before["document"]["revision"] <= current["document"]["revision"] <= expected,
                        "A different project or additional mutation was observed")
                if current["document"]["revision"] == expected:
                    require(len(current["events"]) == len(before["events"]) + 1
                            and json.loads(current["events"][-1][4])["type"] == expected_change,
                            "The requested control committed a different operation")
                    before = current
                    break
                time.sleep(0.15)
            else:
                raise ValueError("An authored operation did not commit to SQLite")

        inputs = authored_inputs(start, before)
        journal = ui.DiskJournal(args.evidence)
        try:
            journal.put("authored-differences", {"binding": binding, "source": inputs})
        finally:
            journal.close()
        step("review")
        step("comparison", inputs=inputs)
        require(sqlite_state(database) == before, "Comparing editable alternatives wrote to the project")
        require(ui.x11_identity(deadline=time.monotonic() + 5) == binding,
                "The original X11 window changed after comparison")
        result.update(binding=binding, runtime=runtime, observed=inputs, retained=before)
        return True

    launch = run_probe(args.app_run, args.scratch, seconds=40,
                       window_interaction=interact, ready_check=ready)
    closed = sqlite_state(cold._safe_database(args.scratch / "data"))
    require(closed == result.pop("retained"), "Closed project differs from the pre-comparison snapshot")
    return dict(result, launch=launch, comparison_writes=0, production_receipts=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--worker", choices=("scene", "changes", "branch", "canvas", "lock", "timeline",
                                             "marker", "review", "comparison"))
    parser.add_argument("--binding")
    parser.add_argument("--revision", type=int)
    parser.add_argument("--inputs")
    parser.add_argument("--evidence", type=Path, required=True)
    parser.add_argument("--app-run", type=Path)
    parser.add_argument("--binary", type=Path)
    parser.add_argument("--binary-sha256")
    parser.add_argument("--candidate-checkout", type=Path)
    parser.add_argument("--source-sha")
    parser.add_argument("--scratch", type=Path)
    parser.add_argument("--result", type=Path)
    args = parser.parse_args()
    if args.worker:
        worker(args.worker, json.loads(args.binding), args.evidence, args.revision, json.loads(args.inputs))
    else:
        require(args.result and args.app_run and args.binary and args.scratch and args.candidate_checkout
                and args.source_sha and args.binary_sha256 and len(args.binary_sha256) == 64,
                "Supply the exact admitted package and executable")
        observation = observe(args)
        with args.result.open("x", encoding="utf-8") as stream:
            json.dump(observation, stream, sort_keys=True)
            stream.write("\n")


if __name__ == "__main__":
    main()
