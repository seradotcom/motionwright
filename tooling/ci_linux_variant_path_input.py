"""Observe synthetic controlled React input in a disposable WebKitGTK window."""
from __future__ import annotations

import argparse
from html import escape
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from ci_linux_webkit_atspi_keyboard_fixture import admission, drain, locate_title
from ci_linux_webkit_editable_matrix import enable_session, record, serve
from linux_first_use_accessible import AtspiBridge, DiskJournal, walk
from observe_installed_variant import (
    VOICE_ROSTER, bind_keyboard_focus, observe_keyboard_text, profile_editor_matches,
    profile_index_match, read_x11_focus, require, select_voice_option,
)

FIXTURE_TITLE = "Motionwright AT-SPI Widget Matrix"
FIELD = "Voice file absolute path"
STATE_BUTTON = "Exact path observed"
VALUE = "/home/runner/work/_temp/localized-variant-desktop/session/fixtures/parent.wav"
CASES = ("controlled", "clamped", "blurred")
PROFILE_MARKUP = "profile-markup"
PROFILE_CONTROLS = "profile-controls"


class FocusLost(ValueError):
    pass


def fixture_html(bundle: str, mode: str):
    require(mode in CASES and "</script" not in bundle.lower(), "Invalid controlled input fixture")
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
<div id="fixture-root" data-mode="{mode}" data-expected="{escape(VALUE, quote=True)}"></div>
<script>{bundle}</script></html>"""


def xdotool(*args):
    return subprocess.check_output(["xdotool", *args], text=True, timeout=3).strip()


def fixture_window(child):
    windows = xdotool("search", "--onlyvisible", "--all", "--pid", str(child.pid),
                      "--name", "^" + FIXTURE_TITLE + "$").split()
    require(len(windows) == 1 and windows[0].isascii() and windows[0].isdecimal(),
            "The one synthetic X11 window is unavailable")
    xid = int(windows[0])
    require(xid > 1, "Invalid synthetic X11 window")
    return xid


def classify_label(value, expected):
    if not value:
        return "empty"
    if value in expected:
        return "exact"
    folded = " ".join(value.split())
    if folded in expected:
        return "whitespace"
    if folded in {name.upper() for name in expected}:
        return "uppercase"
    if "\ufffc" in value:
        return "embedded-object"
    if any(name in folded or name.upper() in folded for name in expected):
        return "composed"
    return "different"


def profile_markup(child, output, state, *, confirm_controls=False):
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib
    from linux_first_use_accessible import NotReady, unique
    from linux_installed_aac31 import ReviewBridge, wait_for

    xid = fixture_window(child)
    require(Atspi.init() in (0, 1), "Could not admit the synthetic X11 window")
    Atspi.set_timeout(800, 2500)
    bridge = ReviewBridge(Atspi, deadline=time.monotonic() + 25, glib=GLib)
    bridge.roles.update({Atspi.Role.CHECK_BOX: "check box", Atspi.Role.COMBO_BOX: "combo box",
                         Atspi.Role.LIST: "list", Atspi.Role.PARAGRAPH: "text"})
    window_pid = xdotool("getwindowpid", str(xid))
    require(child.poll() is None and window_pid == str(child.pid), "The synthetic window owner changed")
    def attached_panel():
        app = unique([node for node in bridge.applications() if bridge.pid(node) == child.pid], "FIXTURE_APP")
        section = unique([item for item in walk(bridge, app) if item.name == "Delivery profiles"
                          and item.role == "section"], "FIXTURE_PANEL")
        return app, section

    app, section = wait_for(bridge, attached_panel, seconds=7)
    require(bridge.owner_pid(section.node) == child.pid, "The synthetic panel owner changed")

    if confirm_controls:
        def fixture_indicator():
            return unique([item for item in walk(bridge, section.node)
                           if (item.role, item.name) == ("button", "Exact voice change observed")],
                          "REACT_VOICE_FIXTURE_READY")

        wait_for(bridge, fixture_indicator, seconds=5)
        scoped = walk(bridge, section.node)
        binding = {"window": hex(xid), "pid": child.pid}
        def guard(item):
            require(child.poll() is None and xdotool("getwindowpid", str(xid)) == window_pid
                    and bridge.pid(app) == child.pid and bridge.owner_pid(item.node) == child.pid,
                    "The fixture action scope changed")

        def control(role, name):
            result = unique([item for item in scoped if (item.role, item.name) == (role, name)
                             and "visible" in item.states and "defunct" not in item.states],
                            "SYNTHETIC_PROFILE_CONTROL")
            guard(result)
            return result

        expected = {"id": "abcdef12-2400-4000-8000-000000000002", "title": "Square localized cut",
                    "format": "1080 × 1080 · ES-MX", "codec": "H.264"}
        state["control_stage"] = "editor"
        draft = control("section", "Output profile draft review")
        state["editor_matches"] = profile_editor_matches(bridge, draft, child.pid, expected)
        state["control_stage"] = "index"
        listing = control("list", "Delivery profile index")
        row = profile_index_match(bridge, listing, expected, guard)
        state["index_matches"] = row.role == "button"
        require(state["editor_matches"] and state["index_matches"], "The synthetic profile identity differs")
        state["control_stage"] = "selection"
        voice = control("combo box", "Voice take")
        indicator = control("button", "Exact voice change observed")
        require("enabled" not in indicator.states, "The synthetic voice changed before the action")

        journal = DiskJournal(output)
        try:
            def mark_intent():
                journal.put("synthetic-voice-intent", {"method": "typeahead", "automatic_retry": False})
                state["selection_requested"] = True

            select_voice_option(bridge, voice, VOICE_ROSTER[1], VOICE_ROSTER[2], binding,
                                guard, journal, mark_intent)
        finally:
            journal.close()

        def change_observed():
            current = bridge.refresh_view(indicator.node)
            guard(current)
            require((current.role, current.name) == ("button", "Exact voice change observed"),
                    "The synthetic change indicator differs")
            if not {"enabled", "sensitive"} <= current.states:
                raise NotReady("SYNTHETIC_VOICE_CHANGE_PENDING")
            return True

        state["control_stage"] = "change"
        state["voice_change_observed"] = wait_for(bridge, change_observed, seconds=4)
        state["status"] = "PROFILE_CONTROLS_VERIFIED"
        return

    scoped = walk(bridge, section.node)
    expected = {
        "fixture-name": ("entry", {"Profile name"}),
        "fixture-width": ("entry", {"Width"}),
        "fixture-height": ("entry", {"Height"}),
        "fixture-locale": ("entry", {"Language / locale"}),
        "fixture-voice": ("combo box", {"Voice take"}),
        "fixture-explicit-locale": ("entry", {"Language / locale"}),
        "fixture-explicit-voice": ("combo box", {"Voice take"}),
        "fixture-lock": ("check box", {"Lock source timing",
                                        "Lock source timing Reject changed measured VO duration instead of silently stretching it."}),
        "fixture-include-slide": ("check box", {"Include"}),
        "fixture-include-settle": ("check box", {"Include"}),
        "fixture-sidecar": ("check box", {"Sidecar"}),
        "fixture-destination": ("entry", {"Destination · absolute path"}),
    }

    def labels(node):
        if bridge.owner_pid(node) != child.pid:
            return set()
        result = {bridge.call(node.get_name)}
        for item in walk(bridge, node):
            if "Text" in bridge.call(item.node.get_interfaces):
                count = bridge.call(Atspi.Text.get_character_count, item.node)
                if type(count) is int and 0 < count <= 192:
                    result.add(bridge.call(Atspi.Text.get_text, item.node, 0, count))
        return result

    summaries = {}
    for item in scoped:
        if item.role not in {"entry", "text", "combo box", "check box"}:
            continue
        attrs = bridge.call(item.node.get_attributes)
        require(attrs is not None and len(attrs) <= 64, "Fixture accessibility attributes exceeded their limit")
        key = attrs.get("id")
        if key not in expected:
            continue
        require(key not in summaries and bridge.owner_pid(item.node) == child.pid, "Ambiguous fixture control")
        expected_role, names = expected[key]
        interfaces = frozenset(bridge.call(item.node.get_interfaces))
        relations = bridge.call(item.node.get_relation_set)
        require(relations is not None and len(relations) <= 16, "Fixture accessibility relations exceeded their limit")
        labelled_by = [relation for relation in relations
                       if bridge.call(relation.get_relation_type) == Atspi.RelationType.LABELLED_BY]
        require(len(labelled_by) <= 1, "Ambiguous fixture label relation")
        target_count = bridge.call(labelled_by[0].get_n_targets) if labelled_by else 0
        require(0 <= target_count <= 3, "Fixture accessibility label target limit")
        linked = [bridge.call(labelled_by[0].get_target, i) for i in range(target_count)]
        require(all(node is not None for node in linked), "Missing fixture accessibility label")
        selection_nodes = [child for child in walk(bridge, item.node)
                           if "Selection" in bridge.call(child.node.get_interfaces)] if key in {
                               "fixture-voice", "fixture-explicit-voice",
                           } else []
        option_rosters = []
        for selection in selection_nodes:
            options = bridge.children(selection.node)
            if len(options) <= 6:
                option_rosters.append([bridge.call(option.get_name) for option in options])
        summaries[key] = {
            "name_class": classify_label(item.name, names),
            "role_matches": item.role == expected_role,
            "visible": "visible" in item.states,
            "showing": "showing" in item.states,
            "text_iface": "Text" in interfaces,
            "selection_roster_matches": [
                "Unbound / single transcript only", "Parent timing fixture · 6/1s", "Localized timing fixture · 12/1s",
            ] in option_rosters,
            "label_target_count": target_count,
            "label_relation_classes": sorted({classify_label(value, names)
                                              for node in linked for value in labels(node)}),
        }

    require(child.poll() is None and xdotool("getwindowpid", str(xid)) == window_pid
            and bridge.pid(app) == child.pid, "The synthetic window no longer belongs to the fixture")
    state["controls"] = summaries
    state["missing"] = sorted(set(expected) - set(summaries))
    state["status"] = "MARKUP_OBSERVED_NO_INPUT"


def sample(mode, child, output, state):
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib

    state["stage"] = "window"
    xid = fixture_window(child)
    require(Atspi.init() in (0, 1), "Could not admit the synthetic X11 window")
    Atspi.set_timeout(800, 2500)
    bridge = AtspiBridge(Atspi, deadline=time.monotonic() + 25, glib=GLib)
    state["stage"] = "accessibility"
    app, field = locate_title(bridge, GLib, child.pid, FIELD)
    buttons = [view for view in walk(bridge, app) if view.role == "button" and view.name == STATE_BUTTON]
    require(len(buttons) == 1, "The controlled state indicator is unavailable")
    indicator = buttons[0].node
    journal = DiskJournal(output)

    def guard():
        require(child.poll() is None and xdotool("getwindowpid", str(xid)) == str(child.pid)
                and bridge.pid(app) == child.pid and bridge.owner_pid(field.node) == child.pid,
                "Synthetic input owner changed")

    def focused():
        guard()
        bridge.call(field.node.clear_cache_single)
        current = bridge.view(field.node)
        require((current.name, current.role) == (FIELD, "entry")
                and {"editable", "enabled", "sensitive"} <= current.states
                and "defunct" not in current.states, "The synthetic field changed")
        if not (read_x11_focus() == xid
                and bridge.call(field.node.get_state_set).contains(Atspi.StateType.FOCUSED)):
            raise FocusLost("The synthetic field lost its verified keyboard focus")

    def react_value_matches():
        guard()
        bridge.call(indicator.clear_cache_single)
        current = bridge.view(indicator)
        require((current.name, current.role) == (STATE_BUTTON, "button")
                and "defunct" not in current.states and bridge.owner_pid(indicator) == child.pid,
                "The controlled state indicator changed")
        return {"enabled", "sensitive"} <= current.states

    try:
        state["stage"] = "focus"
        bind_keyboard_focus({"window": hex(xid), "pid": child.pid}, guard, journal, "synthetic")
        require(bridge.focus_title(field.node), "The synthetic field did not become focused")
        focused()
        require(bridge.read_text(field.node) == "" and not react_value_matches(),
                "The synthetic field and state did not start blank")
        state["stage"] = "input"
        journal.put("keyboard-intent", {"case": mode, "automatic_retry": False})
        subprocess.run(["xdotool", "key", "--clearmodifiers", "ctrl+a"], check=True, timeout=3)
        focused()
        subprocess.run(["xdotool", "type", "--clearmodifiers", "--delay", "4", VALUE],
                       check=True, timeout=6)
        journal.put("keyboard-returned", {"case": mode})
        state["stage"] = "readback"
        try:
            state["readback"] = observe_keyboard_text(
                VALUE, focused, lambda: bridge.read_text(field.node), lambda: drain(GLib),
            )
        finally:
            state["react_value_matches"] = react_value_matches()
        if state["readback"]["observed"] == "exact" and state["react_value_matches"]:
            state["status"] = "TEXT_VERIFIED_NO_CREATE"
    finally:
        journal.close()


def fixture_bundle(scope):
    bundle = scope / "controlled-input.js"
    require(bundle == bundle.resolve(strict=True) and bundle.is_file(), "Fixture bundle is unavailable")
    with bundle.open("rb") as stream:
        raw = stream.read(1_048_577)
    require(0 < len(raw) <= 1_048_576, "The controlled fixture bundle exceeds its limit")
    text = raw.decode("utf-8")
    require("</script" not in text.lower(), "The fixture script cannot be embedded")
    return text


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=(*CASES, PROFILE_MARKUP, PROFILE_CONTROLS), required=True)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--serve", action="store_true")
    args = parser.parse_args()
    output, ready = (args.directory / child for child in ("result.original.json", "fixture-ready.json"))
    repo, source = admission(output, ready)
    runner = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    run_id = os.environ["GITHUB_RUN_ID"]
    require(run_id.isascii() and run_id.isdecimal(), "Invalid fixture run identity")
    scope = runner / f"synthetic-path-input-{run_id}-1"
    require(args.directory == args.directory.resolve(strict=True) == scope / args.case,
            "The synthetic fixture scope changed")
    enable_session()
    if args.serve:
        if args.case in {PROFILE_MARKUP, PROFILE_CONTROLS}:
            document = (repo / "tooling/controlled_variant_delivery.html").read_text(encoding="utf-8")
            if args.case == PROFILE_CONTROLS:
                document = document.replace("style-src 'unsafe-inline'",
                                            "style-src 'unsafe-inline'; script-src 'unsafe-inline'", 1)
                bundle = fixture_bundle(scope)
                document = document.replace("</html>", f"<script>{bundle}</script></html>", 1)
            serve(ready, html=document)
            return 0
        serve(ready, html=fixture_html(fixture_bundle(scope), args.case))
        return 0

    require(not list(args.directory.iterdir()), "Expected a fresh isolated fixture directory")
    state = {"schema": "motionwright.synthetic-controlled-path-input/1", "source_sha": source,
             "case": args.case, "product_executed": False, "status": "NOT_VERIFIED", "stage": "start"}
    with (args.directory / "fixture.original.log").open("xb") as log:
        child = subprocess.Popen(
            [sys.executable, "-B", str(Path(__file__).resolve()), "--serve",
             "--case", args.case, "--directory", str(args.directory)], cwd=repo,
            stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            deadline = time.monotonic() + 12
            while not ready.is_file():
                require(child.poll() is None and time.monotonic() < deadline, "Synthetic fixture did not start")
                time.sleep(0.2)
            require(ready.stat().st_size <= 4096 and json.loads(ready.read_bytes())["pid"] == child.pid,
                    "Synthetic fixture PID differs")
            if args.case in {PROFILE_MARKUP, PROFILE_CONTROLS}:
                state["schema"] = "motionwright.synthetic-delivery-profile-markup/1"
                state["stage"] = "accessibility"
                profile_markup(child, args.directory, state, confirm_controls=args.case == PROFILE_CONTROLS)
            else:
                sample(args.case, child, args.directory, state)
        except Exception as error:
            state["failure_kind"] = type(error).__name__
        finally:
            child.terminate()
            try:
                child.wait(timeout=4)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=4)
    record(output, state)
    print(args.case + ": " + state["status"])
    return 0 if state["status"] in {
        "TEXT_VERIFIED_NO_CREATE", "MARKUP_OBSERVED_NO_INPUT", "PROFILE_CONTROLS_VERIFIED",
    } else 2


if __name__ == "__main__":
    raise SystemExit(main())
