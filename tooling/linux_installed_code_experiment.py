"""Observe one experiment and a declined installation on the installed Linux app.

The caller must own the disposable GUI, project and AppImage admission. The
observer has no installation-confirmation stage and never writes to SQLite.
"""
from __future__ import annotations

import argparse
from contextlib import closing
import faulthandler
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import time

import linux_first_use_accessible as ui
import linux_cold_start as cold
from linux_cold_start import ColdStartError, _safe_database
from linux_gui_probe import run_probe
from native_host_installed_shared_state import executing_desktop, owned_process_scope
from source_checkout_observation import regular_file

METHOD = "Visible node count"
UNITS = "nodes"
LIMIT = "Scene counts only."
WAT = '(module (func (export "measure") (param i64 i64 i64) (result i64) local.get 1))'
FIELDS = (
    ("Experiment method", METHOD),
    ("Experiment units", UNITS),
    ("Experiment limitations", LIMIT),
    ("WebAssembly text", WAT),
)
SOURCE = {
    "method": METHOD,
    "version": 1,
    "units": UNITS,
    "coverage": "Selected saved scene counts",
    "limitations": [LIMIT],
    "wat": WAT,
}
SOURCE_SHA = sha256(b"motionwright.code-experiment/1\0" +
                    json.dumps(SOURCE, separators=(",", ":")).encode()).hexdigest()
REPORT = "Experiment only. Installation and gate admission are pending."
CANCELLED = "Installation cancelled."
SCENE = "New scene"
RUN_TITLE = "Confirm code experiment"
INSTALL_TITLE = "Confirm versioned code installation"
PREPARE_REFUSALS = {
    "The source or its measurement metadata is invalid.": "INVALID_SOURCE",
    "A code experiment cannot import host capabilities.": "IMPORTS_REFUSED",
    "The module does not expose a supported measurement.": "INCOMPATIBLE_ABI",
    "Choose a saved scene in the current project.": "FIXTURE_SCOPE",
    "Another code experiment is already prepared or running.": "BUSY",
    "The saved project changed. Inspect the current source again.": "STALE_PROJECT",
    "The inspected experiment does not match the saved scene and source.": "DESCRIPTOR_MISMATCH",
}


def need(value, message):
    if not value:
        raise ui.ProbeError(message)


def _read_registry_count(connection, table):
    # The installation and revocation tables are created in their respective
    # authorized write transactions, so a new project has neither of them.
    objects = connection.execute(
        "SELECT name, type, tbl_name, sql FROM main.sqlite_schema WHERE name=? COLLATE NOCASE LIMIT 2",
        (table,),
    ).fetchall()
    if not objects:
        unrelated = connection.execute(
            "SELECT 1 FROM main.sqlite_schema WHERE tbl_name=? COLLATE NOCASE LIMIT 1", (table,)
        ).fetchone()
        if unrelated is None:
            return 0, "absent"
    elif (len(objects) == 1 and objects[0][:3] == (table, "table", table)
          and isinstance(objects[0][3], str) and objects[0][3].startswith("CREATE TABLE ")):
        return connection.execute(f'SELECT count(*) FROM main."{table}"').fetchone()[0], "present"
    raise ColdStartError("Unexpected local code registry")

def expect_uninstalled(data_root, subject):
    """Read one SQLite snapshot next to the original writer; never trust the UI alone."""
    database = _safe_database(data_root)
    try:
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=3)) as connection:
            connection.execute("PRAGMA trusted_schema=OFF")
            connection.execute("PRAGMA query_only=ON")
            connection.execute("BEGIN")
            rows = connection.execute(
                "SELECT id,generation,revision,title,document_json FROM projects LIMIT 2"
            ).fetchall()
            installations, installation_table = _read_registry_count(connection, "local_code_installations")
            revocations, revocation_table = _read_registry_count(connection, "local_code_revocations")
            report = {
                "installed_versions": installations, "revocations": revocations,
                "production_receipts": connection.execute("SELECT count(*) FROM production_receipts").fetchone()[0],
            }
            if (connection.execute("PRAGMA quick_check(1)").fetchone() != ("ok",)
                    or connection.execute("PRAGMA user_version").fetchone() != (subject.schema_version,)
                    or connection.execute("SELECT count(*) FROM events").fetchone() != (subject.event_count,)
                    or len(rows) != 1
                    or rows[0][:4] != (subject.id, subject.generation, subject.revision, subject.title)
                    or not isinstance(rows[0][4], str)
                    or sha256(rows[0][4].encode()).hexdigest() != subject.document_sha256
                    or any(report.values())):
                raise ColdStartError("Declined experiment does not match the original uninstalled project")
            report["registry_tables"] = {"installations": installation_table, "revocations": revocation_table}
            return report
    except sqlite3.DatabaseError as error:
        raise ColdStartError("Could not observe the installation tables read-only") from error


class ExperimentBridge(ui.AtspiBridge):
    def __init__(self, api, *, binding, journal, deadline, glib):
        super().__init__(api, deadline=deadline, glib=glib)
        self.binding = binding
        self.journal = journal
        for symbol, role in (
            ("FRAME", "frame"), ("TOGGLE_BUTTON", "button"), ("LABEL", "text"),
            ("STATIC", "text"), ("PARAGRAPH", "text"), ("STATUS_BAR", "text"),
            ("SPIN_BUTTON", "entry"), ("LIST_ITEM", "text"),
            ("LANDMARK", "section"), ("SECTION", "section"), ("PANEL", "section"),
        ):
            native_role = getattr(api.Role, symbol, None)
            if native_role is not None:
                self.roles[native_role] = role

    def view(self, node):
        role = self.roles.get(self.call(node.get_role), "other")
        state = self.call(node.get_state_set)
        states = frozenset(name for name, value in self.states.items() if state.contains(value))
        name = self.call(node.get_name) if role != "other" and "visible" in states and "defunct" not in states else ""
        return ui.View(node, role, name or "", states, frozenset())

    def wait(self, observe):
        last = None
        while time.monotonic() < self.deadline:
            context = self.glib.MainContext.default()
            for _ in range(16):
                if not self.call(context.pending):
                    break
                self.call(context.iteration, False)
            try:
                return observe()
            except ui.NotReady as error:
                last = error
                time.sleep(0.15)
        raise ui.ProbeError("CODE_EXPERIMENT_UI_DEADLINE") from last

    def app(self):
        return ui.unique([app for app in self.applications() if self.pid(app) == self.binding["pid"]],
                         "CODE_EXPERIMENT_APPLICATION")

    def main(self):
        return self.match(self.children(self.app()), "Motionwright", ("frame",))

    def match(self, nodes, label, roles, *, views=False):
        candidates = nodes if views else (self.view(node) for node in nodes)
        return ui.unique([view for view in candidates
                          if view.name == label and view.role in roles
                          and "visible" in view.states and "defunct" not in view.states],
                         "CODE_EXPERIMENT_" + label.upper().replace(" ", "_"))

    def in_main(self, label, roles):
        main = self.main()
        return self.match(ui.walk(self, main.node), label, roles, views=True)

    def check_owner(self, view):
        need(ui.x11_identity(deadline=self.deadline) == self.binding
             and self.owner_pid(view.node) == self.binding["pid"],
             "CODE_EXPERIMENT_CONTROL_OWNER_CHANGED")

    def ready(self, view, *, editing=False, prepared_section=None):
        def check_owner(current):
            if prepared_section is None:
                self.check_owner(current)
            else:
                self.check_prepared_owner(prepared_section, current)

        check_owner(view)
        self.call(view.node.clear_cache_single)
        current = self.view(view.node)
        need((view.role, view.name) == (current.role, current.name)
             and {"visible", "enabled", "sensitive"} <= current.states and "defunct" not in current.states,
             "CODE_EXPERIMENT_CONTROL_CHANGED")
        if "showing" not in current.states:
            need(self.call(self.api.Component.scroll_to, view.node, self.api.ScrollType.ANYWHERE) is True,
                 "CODE_EXPERIMENT_CONTROL_SCROLL_UNCONFIRMED")

        def ready_view():
            self.call(view.node.clear_cache_single)
            current = self.view(view.node)
            required = ui.USABLE | ({"editable"} if editing else set())
            need((view.role, view.name) == (current.role, current.name)
                 and "defunct" not in current.states, "CODE_EXPERIMENT_CONTROL_REPLACED")
            if not required <= current.states:
                raise ui.NotReady("CODE_EXPERIMENT_CONTROL_NOT_SHOWING")
            check_owner(current)

        self.wait(ready_view)

    def click(self, view, stage, *, prepared_section=None):
        if prepared_section is not None:
            need(stage == "request-run", "CODE_EXPERIMENT_PREPARED_SCOPE_CHANGED")
            self.ready(view, prepared_section=prepared_section)
            _, fresh = self.request_run_control(prepared_section)
            need(fresh.node == view.node and ui.USABLE <= fresh.states,
                 "CODE_EXPERIMENT_PREPARED_ROUTE_CHANGED")
            self.journal.put("prepared-source-observed", {"binding": self.binding, "source_sha256": SOURCE_SHA})
        indexes = [i for i, label in enumerate(self.actions(view.node))
                   if label.casefold() in {"click", "press", "activate"}]
        need(len(indexes) == 1, "CODE_EXPERIMENT_ACTION_NOT_UNIQUE")
        if prepared_section is None:
            self.ready(view)
        self.journal.put(stage + "-intent", {"binding": self.binding, "control": view.name, "retry": False})
        returned = self.invoke(view.node, indexes[0]) is True
        self.journal.put(stage + "-return", {"acknowledged": returned})
        need(returned, "CODE_EXPERIMENT_ACTION_UNCONFIRMED")

    def edit(self, label, value, stage):
        entry = self.wait(lambda: self.in_main(label, ("entry", "text")))
        self.ready(entry, editing=True)
        need(self.read_text(entry.node) == "", "CODE_EXPERIMENT_INITIAL_FIELD_NOT_EMPTY")
        interfaces = set(self.call(entry.node.get_interfaces))
        need("Text" in interfaces, "CODE_EXPERIMENT_FIELD_NOT_READABLE")
        native_edit = "EditableText" in interfaces
        if not native_edit:
            need("Component" in interfaces, "CODE_EXPERIMENT_FIELD_FOCUS_UNAVAILABLE")
            self.journal.put(stage + "-focus-intent", {"control": label, "retry": False})
            need(self.focus_title(entry.node), "CODE_EXPERIMENT_FIELD_FOCUS_UNCONFIRMED")
            self.ready(entry, editing=True)
            need(self.read_text(entry.node) == "", "CODE_EXPERIMENT_FIELD_CHANGED_BEFORE_INPUT")
        self.journal.put(stage + "-intent", {"control": label, "retry": False})
        sent = self.set_text(entry.node, value) if native_edit else self.type_text(entry.node, value)
        need(sent is True, "CODE_EXPERIMENT_FIELD_INPUT_UNCONFIRMED")

        def readback():
            self.check_owner(entry)
            if self.read_text(entry.node) != value:
                raise ui.NotReady("CODE_EXPERIMENT_FIELD_VALUE_NOT_OBSERVED")

        self.wait(readback)
        self.journal.put(stage + "-readback", {"sha256": sha256(value.encode()).hexdigest()})

    def bounded_text(self, views, *, include_containers=False):
        entries = set()
        for view in views:
            if "visible" not in view.states or "defunct" in view.states:
                continue
            if view.role != "text" and not include_containers:
                continue
            if view.name and len(view.name) <= 512:
                entries.add(view.name)
            if "Text" in self.call(view.node.get_interfaces):
                count = self.call(self.api.Text.get_character_count, view.node)
                if 0 < count <= 512:
                    text = self.call(self.api.Text.get_text, view.node, 0, count)
                    if isinstance(text, str):
                        entries.add(text)
        return entries

    def check_prepared_owner(self, section, button):
        self.call(section.node.clear_cache_single)
        current = self.view(section.node)
        need((current.role, current.name) == ("section", "Saved-scene code experiment")
             and "visible" in current.states and "defunct" not in current.states,
             "CODE_EXPERIMENT_PREPARED_SCOPE_CHANGED")
        self.check_owner(current)
        need((button.role, button.name) == ("button", CLICKS["request-run"]),
             "CODE_EXPERIMENT_PREPARED_SCOPE_CHANGED")

        pending, visited, route = [(section.node, ())], [], None
        while pending:
            node, path = pending.pop()
            need(node not in visited and len(path) <= ui.MAX_DEPTH
                 and len(visited) < ui.MAX_NODES, "CODE_EXPERIMENT_PREPARED_ROUTE_LIMIT")
            visited.append(node)
            if node == button.node:
                route = path
                continue
            if "defunct" in self.view(node).states:
                continue
            children = self.children(node)
            need(len(visited) + len(pending) + len(children) <= ui.MAX_NODES,
                 "CODE_EXPERIMENT_PREPARED_ROUTE_LIMIT")
            pending.extend((child, (*path, (node, index, child))) for index, child in enumerate(children))
        need(route, "CODE_EXPERIMENT_PREPARED_ROUTE_CHANGED")

        # WebKitGTK can expose a stale Parent reference for this button
        # after preparation. Verify each live forward edge and the child's
        # index inside it, keeping the owning panel attached to GTK.
        for parent, index, child in route:
            self.call(parent.clear_cache_single)
            need(self.call(parent.get_child_at_index, index) == child, "CODE_EXPERIMENT_PREPARED_ROUTE_CHANGED")
            self.call(child.clear_cache_single)
            need(self.call(child.get_index_in_parent) == index, "CODE_EXPERIMENT_PREPARED_ROUTE_CHANGED")
        self.check_owner(current)

    def request_run_control(self, section=None):
        if section is None:
            section = self.in_main("Saved-scene code experiment", ("section",))
        self.check_owner(section)
        views = ui.walk(self, section.node)
        texts = self.bounded_text(views, include_containers=True)
        for text in texts:
            refusal = PREPARE_REFUSALS.get(text.strip().removeprefix("Error: "))
            if refusal:
                raise ui.ProbeError("CODE_EXPERIMENT_PREPARE_" + refusal)
        digests = {digest for text in texts for digest in re.findall(r"(?<![a-f0-9])[a-f0-9]{64}(?![a-f0-9])", text)}
        need(not digests or digests == {SOURCE_SHA}, "CODE_EXPERIMENT_PREPARED_SOURCE_MISMATCH")
        button = self.match(views, CLICKS["request-run"], ("button",), views=True)
        if not digests or not {"enabled", "sensitive"} <= button.states:
            raise ui.NotReady("CODE_EXPERIMENT_PREPARATION_PENDING")
        self.check_prepared_owner(section, button)
        return section, button

    def experiment_observation(self, stage):
        section_name = ("Saved-scene code experiment" if stage == "observed-fixture-selection"
                        else "Code experiment result")
        section = self.in_main(section_name, ("section",))
        self.check_owner(section)
        texts = self.bounded_text(ui.walk(self, section.node))
        if stage == "observed-fixture-selection":
            expected = "Measure " + SCENE + " at revision 1."
            if not any(text.startswith(expected) for text in texts):
                raise ui.NotReady("CODE_EXPERIMENT_SAVED_SCENE_SELECTION_NOT_OBSERVED")
            return {"scene": SCENE, "revision": 1}
        measured = exact_measurement(texts)
        if REPORT not in texts or measured is None:
            raise ui.NotReady("CODE_EXPERIMENT_EXACT_MEASUREMENT_NOT_OBSERVED")
        return measured

    def dialog_action(self, title, decision, stage):
        def exact_dialog():
            dialog = self.match(self.children(self.app()), title, ("dialog",))
            self.check_owner(dialog)
            views = ui.walk(self, dialog.node)
            if not any(SOURCE_SHA in text for text in self.bounded_text(views)):
                raise ui.NotReady("CODE_EXPERIMENT_DIALOG_SOURCE_NOT_OBSERVED")
            return self.match(views, decision, ("button",), views=True)

        self.click(self.wait(exact_dialog), stage)


def exact_measurement(texts):
    values = set()
    for text in texts:
        match = re.fullmatch(re.escape(SCENE) + r" · ([0-9]{1,12}) nodes · ([1-9][0-9]{0,5}) fuel used",
                             text.strip())
        if match:
            values.add((int(match.group(1)), int(match.group(2))))
    if len(values) != 1:
        return None
    value, fuel = next(iter(values))
    if value != 0 or fuel > 100000:
        return None
    return {"scene": SCENE, "visible_nodes": value, "fuel_used": fuel}


CLICKS = {
    "show-scene-form": "Add scene",
    "production": "Production",
    "evaluators": "Evaluators",
    "inspect": "Inspect code experiment",
    "request-run": "Request experiment run",
    "request-install": "Request versioned installation",
}
INPUTS = dict(zip(("method", "units", "limits", "code"), FIELDS))
OBSERVATIONS = ("observed-fixture-selection", "observed-experiment", "observed-cancellation")
DIALOGS = {
    "confirm-fixture-run": (RUN_TITLE, "Yes"),
    "decline-install": (INSTALL_TITLE, "No"),
}
STAGES = (*CLICKS, *INPUTS, *OBSERVATIONS, *DIALOGS, "save-fixture-scene")


def preparation_failure(error):
    known = {
        "CODE_EXPERIMENT_PREPARED_SOURCE_MISMATCH",
        "CODE_EXPERIMENT_PREPARED_SCOPE_CHANGED",
        "CODE_EXPERIMENT_PREPARED_ROUTE_CHANGED",
        "CODE_EXPERIMENT_PREPARED_ROUTE_LIMIT",
        "CODE_EXPERIMENT_CONTROL_OWNER_CHANGED",
        "CODE_EXPERIMENT_CONTROL_CHANGED",
        "MISSING_CODE_EXPERIMENT_SAVED-SCENE_CODE_EXPERIMENT",
        "MISSING_CODE_EXPERIMENT_REQUEST_EXPERIMENT_RUN",
        "CODE_EXPERIMENT_PREPARATION_PENDING",
        *("CODE_EXPERIMENT_PREPARE_" + code for code in PREPARE_REFUSALS.values()),
    }
    # AT-SPI failures or unexpected bridge/context errors do not contribute
    # strings from the application, input paths, or the accessible tree.
    for candidate in (error, error.__cause__):
        if isinstance(candidate, ui.ProbeError) and str(candidate) in known:
            return str(candidate)
    return "CODE_EXPERIMENT_PREPARATION_UNCONFIRMED"


def stage_worker(evidence, stage, binding, seconds):
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib

    faulthandler.dump_traceback_later(10)
    need(Atspi.init() in (0, 1), "CODE_EXPERIMENT_ATSPI_INIT")
    Atspi.set_timeout(800, 2500)
    journal = ui.DiskJournal(evidence)
    try:
        bridge = ExperimentBridge(Atspi, binding=binding, journal=journal,
                                  deadline=time.monotonic() + seconds, glib=GLib)
        if stage == "request-run":
            section, view = bridge.wait(bridge.request_run_control)
            bridge.click(view, stage, prepared_section=section)
        elif stage in CLICKS:
            view = bridge.wait(lambda: bridge.in_main(CLICKS[stage], ("button",)))
            bridge.click(view, stage)
        elif stage in INPUTS:
            bridge.edit(*INPUTS[stage], stage)
        elif stage in DIALOGS:
            bridge.dialog_action(*DIALOGS[stage], stage)
        elif stage == "save-fixture-scene":
            def scene_add():
                entry = bridge.in_main("New scene name", ("entry", "text"))
                bridge.check_owner(entry)
                need(bridge.read_text(entry.node) == SCENE, "CODE_EXPERIMENT_SCENE_NAME_CHANGED")
                parent = bridge.call(entry.node.get_parent)
                need(parent is not None and bridge.owner_pid(parent) == binding["pid"],
                     "CODE_EXPERIMENT_SCENE_FORM_OWNER_CHANGED")
                return bridge.match(ui.walk(bridge, parent), "Add", ("button",), views=True)

            bridge.click(bridge.wait(scene_add), stage)
        elif stage == "observed-cancellation":
            cancelled = bridge.wait(lambda: bridge.in_main(CANCELLED, ("text",)))
            bridge.check_owner(cancelled)
            journal.put(stage, {"observed": cancelled.name, "binding": binding})
        else:
            measurement = bridge.wait(lambda: bridge.experiment_observation(stage))
            journal.put(stage, {"binding": binding, **measurement})
    except Exception as error:
        if stage == "request-run":
            journal.put("request-run-failure", {"binding": binding, "code": preparation_failure(error)})
        raise
    finally:
        journal.close()
        faulthandler.cancel_dump_traceback_later()


def observe_stage(evidence, stage, binding, deadline):
    seconds = min(30, int(deadline - time.monotonic()))
    need(seconds > 0, "CODE_EXPERIMENT_NO_STAGE_BUDGET")
    folder = evidence / stage
    folder.mkdir(mode=0o700)
    command = [sys.executable, "-B", "-E", "-s", __file__, stage,
               str(folder), json.dumps(binding), str(seconds)]
    with (folder / "stdout").open("xb") as stdout, (folder / "stderr").open("xb") as stderr:
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                                timeout=seconds, check=False)
    need(result.returncode == 0, "CODE_EXPERIMENT_STAGE_FAILED_" + stage.upper())


def observe_declined_installation(*, evidence, binding, installed_binary, expected_binary_sha,
                                  data_root, subject, deadline, allow_fixture_experiment):
    """Run only the explicitly admitted public experiment, then decline installation."""
    need(allow_fixture_experiment is True, "CODE_EXPERIMENT_FIXTURE_RUN_NOT_ADMITTED")
    need(re.fullmatch(r"[0-9a-f]{64}", expected_binary_sha)
         and regular_file(installed_binary)["sha256"] == expected_binary_sha,
         "CODE_EXPERIMENT_CANDIDATE_IDENTITY_CHANGED")
    binary = executing_desktop(binding, installed_binary)
    need(binary["sha256"] == expected_binary_sha and ui.x11_identity(deadline=deadline) == binding,
         "CODE_EXPERIMENT_INSTALLED_PROCESS_CHANGED")
    baseline = expect_uninstalled(data_root, subject)
    evidence.mkdir(mode=0o700)
    for stage in ("production", "evaluators", "observed-fixture-selection", *INPUTS, "inspect", "request-run",
                  "confirm-fixture-run", "observed-experiment"):
        observe_stage(evidence, stage, binding, deadline)
    after_experiment = expect_uninstalled(data_root, subject)
    need(after_experiment == baseline, "CODE_EXPERIMENT_REGISTRY_CHANGED_DURING_EXPERIMENT")
    for stage in ("request-install", "decline-install", "observed-cancellation"):
        observe_stage(evidence, stage, binding, deadline)
    after_cancellation = expect_uninstalled(data_root, subject)
    need(after_cancellation == baseline, "CODE_EXPERIMENT_REGISTRY_CHANGED_AFTER_DECLINE")
    journal = ui.DiskJournal(evidence)
    try:
        measured_journal = ui.DiskJournal(evidence / "observed-experiment")
        try:
            measured = measured_journal.read("observed-experiment")
        finally:
            measured_journal.close()
        need(measured["binding"] == binding and measured["scene"] == SCENE and measured["visible_nodes"] == 0,
             "CODE_EXPERIMENT_MEASUREMENT_RECEIPT_CHANGED")
        report = {
            "measurement": measured,
            "state": "INSTALLATION_DECLINED", "binding": binding,
            "installed_binary_sha256": binary["sha256"], "source_sha256": SOURCE_SHA,
            "baseline": baseline, "after_experiment": after_experiment, "after_cancellation": after_cancellation,
            "install_confirmed": False, "automatic_retry": False, "human_acceptance": "NOT_RUN",
        }
        journal.put("negative-result", report)
        return report
    finally:
        journal.close()


def assert_saved_fixture_scene(data_root, subject):
    database = _safe_database(data_root)
    try:
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True, timeout=3)) as connection:
            connection.execute("PRAGMA query_only=ON")
            row = connection.execute(
                "SELECT document_json FROM projects WHERE id=? AND generation=? AND revision=?",
                (subject.id, subject.generation, subject.revision),
            ).fetchone()
        need(row is not None and isinstance(row[0], str)
             and sha256(row[0].encode()).hexdigest() == subject.document_sha256,
             "CODE_EXPERIMENT_SAVED_SCENE_DOCUMENT_CHANGED")
        scenes = json.loads(row[0])["scenes"]
        need(type(scenes) is list and len(scenes) == 1 and type(scenes[0]) is dict
             and scenes[0].get("name") == SCENE and scenes[0].get("nodes") == [],
             "CODE_EXPERIMENT_EXPECTED_ONE_SAVED_EMPTY_SCENE")
    except (sqlite3.DatabaseError, KeyError, ValueError) as error:
        raise ui.ProbeError("CODE_EXPERIMENT_SAVED_SCENE_NOT_OBSERVED") from error


def observe_candidate_decline(*, evidence, appimage, expected_appimage_sha, app_run, installed_binary,
                              expected_binary_sha, source_sha, semwright_sha, storage_cohort,
                              allow_fixture_experiment, seconds=240):
    """Launch once in a fresh installed profile and author its fixture through the GUI."""
    need(allow_fixture_experiment is True, "CODE_EXPERIMENT_FIXTURE_RUN_NOT_ADMITTED")
    need(sys.platform == "linux" and os.environ.get("GITHUB_ACTIONS") == "true"
         and os.environ.get("GITHUB_RUN_ATTEMPT") == "1"
         and os.environ.get("DISPLAY") and os.environ.get("DBUS_SESSION_BUS_ADDRESS"),
         "CODE_EXPERIMENT_ISOLATED_GITHUB_GUI_REQUIRED")
    need(type(seconds) is int and 90 <= seconds <= 300
         and cold.SHA40.fullmatch(source_sha) and cold.SHA40.fullmatch(semwright_sha)
         and storage_cohort is not None, "CODE_EXPERIMENT_CANDIDATE_SCOPE_INVALID")
    temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    need(evidence.is_absolute() and evidence.parent == evidence.parent.resolve(strict=True)
         and evidence.is_relative_to(temp) and evidence != temp and not evidence.is_symlink(),
         "CODE_EXPERIMENT_EVIDENCE_MUST_BE_A_NEW_PRIVATE_RUNNER_DIRECTORY")
    package = regular_file(appimage)
    binary = regular_file(installed_binary)
    target = app_run.resolve(strict=True)
    launcher = regular_file(target)
    need(target.is_relative_to(app_run.parent.resolve(strict=True))
         and installed_binary.resolve(strict=True).is_relative_to(app_run.parent.resolve(strict=True))
         and package["sha256"] == expected_appimage_sha and binary["sha256"] == expected_binary_sha,
         "CODE_EXPERIMENT_CANDIDATE_INPUT_CHANGED")
    evidence.mkdir(mode=0o700)
    journal = ui.DiskJournal(evidence)
    deadline = time.monotonic() + seconds
    result = {}

    def interact(profile):
        data_root = profile / "data"
        if not cold._empty_library_ready(profile, storage_cohort=storage_cohort):
            return False
        try:
            binding = ui.x11_identity(deadline=deadline)
        except ui.NotReady:
            return False
        need(not result, "CODE_EXPERIMENT_FIXTURE_REPLAY_FORBIDDEN")
        process = executing_desktop(binding, installed_binary)
        need(process["sha256"] == binary["sha256"], "CODE_EXPERIMENT_RUNNING_CANDIDATE_CHANGED")
        result["binding"] = binding
        budget = min(35, int(deadline - time.monotonic()))
        need(budget > 2, "CODE_EXPERIMENT_NO_FIXTURE_BUDGET")
        result["project_created"] = ui.invoke_worker(
            profile, seconds=budget, source_sha=source_sha, semwright_sha=semwright_sha, binding=binding,
        )

        def saved(revision=None):
            while time.monotonic() < deadline:
                need(ui.x11_identity(deadline=deadline) == binding, "CODE_EXPERIMENT_FIXTURE_PROCESS_CHANGED")
                try:
                    snapshot = cold.read_snapshot(data_root, storage_cohort=storage_cohort)
                except ColdStartError:
                    time.sleep(0.15)
                    continue
                if revision is None or snapshot.revision == revision:
                    return snapshot
                need(snapshot.revision < revision, "CODE_EXPERIMENT_FIXTURE_REVISION_ADVANCED")
                time.sleep(0.15)
            raise ui.ProbeError("CODE_EXPERIMENT_FIXTURE_COMMIT_NOT_OBSERVED")

        initial = saved()
        need(initial.revision == 0, "CODE_EXPERIMENT_NOT_A_FRESH_PROJECT")
        for stage in ("show-scene-form", "save-fixture-scene"):
            observe_stage(evidence, stage, binding, deadline)
        subject = saved(initial.revision + 1)
        need((initial.id, initial.generation) == (subject.id, subject.generation),
             "CODE_EXPERIMENT_FIXTURE_PROJECT_CHANGED")
        assert_saved_fixture_scene(data_root, subject)
        result["negative"] = observe_declined_installation(
            evidence=evidence / "experiment", binding=binding, installed_binary=installed_binary,
            expected_binary_sha=expected_binary_sha, data_root=data_root, subject=subject,
            deadline=deadline, allow_fixture_experiment=allow_fixture_experiment,
        )
        result["subject"] = subject
        return True

    try:
        journal.put("candidate-intent", {
            "source_sha": source_sha, "semwright_sha": semwright_sha, "appimage": package,
            "binary": binary, "app_run_target": launcher, "fixture_source_sha": SOURCE_SHA,
            "automatic_retry": False, "installation_authorized": False,
        })
        profile = evidence / "disposable-profile"
        with owned_process_scope(evidence / "process-closure.json"):
            result["window"] = run_probe(app_run, profile, seconds=seconds, window_interaction=interact)
        need(result["window"].get("status") == "WINDOW_OBSERVED" and "negative" in result,
             "CODE_EXPERIMENT_INSTALLED_WINDOW_NOT_OBSERVED")
        after_close = cold.read_snapshot(profile / "data", storage_cohort=storage_cohort)
        need(after_close == result["subject"], "CODE_EXPERIMENT_CLOSED_PROJECT_CHANGED")
        closed_counts = expect_uninstalled(profile / "data", after_close)
        need(closed_counts == result["negative"]["baseline"], "CODE_EXPERIMENT_REGISTRY_CHANGED_AFTER_CLOSE")
        need(regular_file(appimage) == package and regular_file(installed_binary) == binary
             and regular_file(target) == launcher and app_run.resolve(strict=True) == target,
             "CODE_EXPERIMENT_INPUTS_CHANGED_DURING_LAUNCH")
        terminal = {
            "state": "PASS_NEGATIVE_ONLY", "source_sha": source_sha, "semwright_sha": semwright_sha,
            "appimage_sha256": expected_appimage_sha, "observation": result["negative"],
            "after_process_closed": closed_counts, "automatic_retry": False,
            "installation_authorized": False, "human_acceptance": "NOT_RUN",
        }
        journal.put("candidate-result", terminal)
        return terminal
    finally:
        journal.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=STAGES)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("binding", type=json.loads)
    parser.add_argument("seconds", type=int)
    args = parser.parse_args()
    stage_worker(args.evidence, args.stage, args.binding, args.seconds)


if __name__ == "__main__":
    main()
