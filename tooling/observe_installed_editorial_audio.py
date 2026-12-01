"""Drive a fresh packaged Linux desktop through one synthetic editorial-audio observation."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from synthetic_editorial_audio_sqlite import SCRIPT, check_closed_project, require


def exact_labels(bridge, node):
    import linux_first_use_accessible as ui

    labels = set()
    for view in ui.walk(bridge, node):
        if "visible" not in view.states or "defunct" in view.states:
            continue
        if view.name:
            labels.add(view.name)
        if view.role in {"text", "section", "other"} and "Text" in bridge.call(view.node.get_interfaces):
            count = bridge.call(bridge.api.Text.get_character_count, view.node)
            if type(count) is int and 0 < count <= 768:
                labels.add(bridge.call(bridge.api.Text.get_text, view.node, 0, count))
    return labels


def worker(stage, binding, evidence):
    import gi

    gi.require_version("Atspi", "2.0")
    gi.require_version("Gdk", "3.0")
    gi.require_version("GdkX11", "3.0")
    from gi.repository import Atspi, Gdk, GdkX11, GLib

    import linux_first_use_accessible as ui
    import linux_installed_aac31 as controls

    require(Atspi.init() in (0, 1), "Could not initialize the Linux accessibility observer")
    deadline = time.monotonic() + 40
    bridge = controls.ReviewBridge(Atspi, deadline=deadline, glib=GLib)
    require(ui.x11_identity(deadline=deadline) == binding, "The installed window changed")
    journal = ui.DiskJournal(evidence)

    def view(label, *, within=None, button=False, enabled=False):
        return controls.wait_for(bridge, lambda: controls.exact(
            bridge, binding, label, within=within, button=button, enabled=enabled,
        ), seconds=12)

    def press(label, step):
        controls.press(bridge, binding, label, journal, step, seconds=12)

    def labels(region):
        anchor = view(region)
        controls.same_window(bridge, binding, anchor)
        result = exact_labels(bridge, anchor.node)
        controls.same_window(bridge, binding, anchor)
        return result

    def screenshot(label=stage):
        require(ui.x11_identity(deadline=deadline) == binding, "Capture window changed")
        display = Gdk.Display.open(os.environ["DISPLAY"])
        require(display is not None, "The isolated X11 display is unavailable")
        window = GdkX11.X11Window.foreign_new_for_display(display, int(binding["window"], 16))
        require(window is not None, "The bound X11 window is unavailable")
        width, height = window.get_width(), window.get_height()
        require(320 <= width <= 1920 and 180 <= height <= 1080, "Capture resolution is outside bounds")
        pixbuf = Gdk.pixbuf_get_from_window(window, 0, 0, width, height)
        require(pixbuf is not None and ui.x11_identity(deadline=deadline) == binding,
                "The original X11 pixels could not be captured")
        require(pixbuf.savev(str(evidence / (label + ".original.png")), "png", [], []),
                "Failed to retain the original screenshot")

    try:
        if stage == "scene":
            press("Add scene", "open-scene-creation")
            press("Add", "add-one-scene")
        elif stage == "script":
            press("Narrative", "open-narrative")
            field = controls.bring_into_view(bridge, binding, view("Editorial script"))
            interfaces = set(bridge.call(field.node.get_interfaces))
            editable = {"editable", "enabled", "sensitive"} <= field.states
            bounded_text = "Text" in interfaces
            focusable = "Component" in interfaces
            blank = bounded_text and bridge.read_text(field.node) == ""
            journal.put("script-interface", {"binding": binding, "role": field.role,
                         "editable": editable, "text": bounded_text, "component": focusable,
                         "editable_text": "EditableText" in interfaces, "blank": blank})
            # WebKitGTK may omit EditableText. Send one ordinary focused XTest sequence
            # and read back the exact value from the same accessibility object.
            require(field.role in {"entry", "text"} and editable and bounded_text and focusable and blank,
                    "Expected the blank editable editorial script")
            require(bridge.focus_title(field.node), "Could not focus the exact editorial entry")
            controls.same_window(bridge, binding, field)
            focused = subprocess.check_output(["xdotool", "getwindowfocus"], timeout=3, text=True).strip()
            require(int(focused) == int(binding["window"], 16)
                    and bridge.call(field.node.get_state_set).contains(Atspi.StateType.FOCUSED),
                    "The X11 keyboard and editable field do not share focus")
            controls.same_window(bridge, binding, field)
            journal.put("type-script-intent", {"binding": binding, "automatic_retry": False,
                                              "method": "one-x11-xtest-sequence"})
            subprocess.run(["xdotool", "type", "--clearmodifiers", "--delay", "20", SCRIPT],
                           timeout=7, check=True)
            def read_script():
                if bridge.read_text(field.node) != SCRIPT:
                    raise ui.NotReady("EDITORIAL_SCRIPT_NOT_OBSERVED")
                return True

            controls.wait_for(bridge, read_script, seconds=8)
            journal.put("type-script-observed", {"exact_readback": True})
            screenshot("script-before-save")

            def save_control():
                control = bridge.refresh_view(view("Save editorial script", button=True).node)
                if not {"enabled", "sensitive"} <= control.states:
                    raise ui.NotReady("EDITORIAL_SAVE_NOT_ENABLED")
                return control

            control = controls.wait_for(bridge, save_control, seconds=12)
            controls.invoke(bridge, binding, controls.bring_into_view(bridge, binding, control),
                            journal, "save-editorial-script")
        elif stage == "saved-script":
            field = controls.bring_into_view(bridge, binding, view("Editorial script"))
            require(bridge.read_text(field.node) == SCRIPT, "The saved script changed")
            screenshot()
        elif stage == "audio":
            press("Audio", "open-audio")
            panel = view("Audio workspace")
            meters = view("Audio measurements", within=panel.node)
            controls.bring_into_view(bridge, binding, meters)
            screenshot("audio-measurements")
            waveform = view("Measured sample peak waveform", within=panel.node)
            controls.bring_into_view(bridge, binding, waveform)
            screenshot("audio-waveform")
            journal.put("audio-evidence", {"binding": binding, "measurements_panel_visible": True,
                                          "waveform_panel_visible": True,
                                          "values_require_visual_review": True})
        elif stage == "delivery":
            press("Deliver", "open-deliver")
            panel = view("Canonical audiovisual mastering")
            button = view("Assemble native AV master", within=panel.node, button=True)
            button = controls.bring_into_view(bridge, binding, button)
            screenshot()
            require("enabled" not in bridge.refresh_view(button.node).states,
                    "The product enabled mastering without a source take")
            note = "Bind one saved, imported measured 48 kHz stereo WAV voice take to the output profile."
            journal.put("delivery-evidence", {"binding": binding, "native_master_enabled": False,
                        "measured_source_reason_exact_atspi_text":
                            note in labels("Canonical audiovisual mastering"),
                        "reason_requires_visual_review": True})
    finally:
        journal.close()


def observe(args):
    import linux_cold_start as cold
    import linux_first_use_accessible as ui
    from linux_gui_probe import run_probe
    from native_host_installed_shared_state import executing_desktop
    from storage_schema_contract import admit_checkout

    cohort = admit_checkout(args.candidate_checkout, args.source_sha)

    args.evidence.mkdir(mode=0o700)
    args.scratch.mkdir(mode=0o700)
    result = {}

    def interact(root):
        return cold._first_project_window_interaction(root, storage_cohort=cohort)

    def ready(root):
        if not cold._bootstrap_committed(root, storage_cohort=cohort):
            return False
        starting = cold.read_snapshot(root / "data", storage_cohort=cohort)
        binding = ui.x11_identity(deadline=time.monotonic() + 5)
        runtime = executing_desktop(binding, args.binary)
        require(runtime["sha256"] == args.binary_sha256,
                "The process does not execute the admitted AppImage binary")
        for stage in ("scene", "script", "saved-script", "audio", "delivery"):
            log = args.evidence / (stage + ".worker.log")
            # Workers have separate AT-SPI caches. A timeout does not replay a gesture.
            with log.open("xb") as stream:
                subprocess.run(
                    [sys.executable, "-B", __file__, "--worker", stage,
                     "--binding", json.dumps(binding), "--evidence", str(args.evidence)],
                    stdout=stream, stderr=subprocess.STDOUT, timeout=50, check=True,
                )
            if stage == "script":
                deadline = time.monotonic() + 10
                while time.monotonic() < deadline:
                    saved = cold.read_snapshot(root / "data", storage_cohort=cohort)
                    require((saved.id, saved.generation) == (starting.id, starting.generation)
                            and saved.revision <= starting.revision + 2,
                            "The saved project no longer matches the synthetic edits")
                    if saved.revision == starting.revision + 2:
                        break
                    time.sleep(0.15)
                else:
                    raise ValueError("SQLite has not acknowledged the two synthetic edits")
        require(ui.x11_identity(deadline=time.monotonic() + 5) == binding,
                "The original X11 window changed after the observation")
        result.update({"project": starting, "binding": binding, "runtime": runtime})
        return True

    launch = run_probe(args.app_run, args.scratch, seconds=40,
                       window_interaction=interact, ready_check=ready)
    project = result["project"]
    checked = check_closed_project(cold._safe_database(args.scratch / "data"),
                                   project_id=project.id, generation=project.generation,
                                   revision=project.revision + 2)
    return {"launch": launch, "binding": result["binding"], "runtime": result["runtime"],
            "sqlite_observation": checked, "independent_review": "NOT_RUN"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--worker", choices=("scene", "script", "saved-script", "audio", "delivery"))
    parser.add_argument("--binding")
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
        worker(args.worker, json.loads(args.binding), args.evidence)
    else:
        require(args.result and args.app_run and args.binary and args.scratch and args.candidate_checkout and args.source_sha and
                args.binary_sha256 and len(args.binary_sha256) == 64,
                "Supply the admitted original package paths and binary digest")
        result = observe(args)
        with args.result.open("x", encoding="utf-8") as stream:
            json.dump(result, stream, sort_keys=True)
            stream.write("\n")


if __name__ == "__main__":
    main()
