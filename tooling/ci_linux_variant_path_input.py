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
from observe_installed_variant import bind_keyboard_focus, observe_keyboard_text, read_x11_focus, require

FIXTURE_TITLE = "Motionwright AT-SPI Widget Matrix"
FIELD = "Voice file absolute path"
STATE_BUTTON = "Exact path observed"
VALUE = "/home/runner/work/_temp/localized-variant-desktop/session/fixtures/parent.wav"
CASES = ("controlled", "clamped", "blurred")


class FocusLost(ValueError):
    pass


def fixture_html(bundle: str, mode: str):
    require(mode in CASES and "</script" not in bundle.lower(), "Invalid controlled input fixture")
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'">
<div id="fixture-root" data-mode="{mode}" data-expected="{escape(VALUE, quote=True)}"></div>
<script>{bundle}</script></html>"""


def sample(mode, child, output, state):
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib

    def xdotool(*args):
        return subprocess.check_output(["xdotool", *args], text=True, timeout=3).strip()

    state["stage"] = "window"
    windows = xdotool("search", "--onlyvisible", "--all", "--pid", str(child.pid),
                      "--name", "^" + FIXTURE_TITLE + "$").split()
    require(len(windows) == 1 and windows[0].isascii() and windows[0].isdecimal(),
            "The one synthetic X11 window is unavailable")
    xid = int(windows[0])
    require(xid > 1 and Atspi.init() in (0, 1), "Could not admit the synthetic X11 window")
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--case", choices=CASES, required=True)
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
        bundle = scope / "controlled-input.js"
        require(bundle == bundle.resolve(strict=True) and bundle.is_file(), "Fixture bundle is unavailable")
        with bundle.open("rb") as stream:
            raw = stream.read(1_048_577)
        require(0 < len(raw) <= 1_048_576, "The controlled fixture bundle exceeds its limit")
        serve(ready, html=fixture_html(raw.decode("utf-8"), args.case))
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
    return 0 if state["status"] == "TEXT_VERIFIED_NO_CREATE" else 2


if __name__ == "__main__":
    raise SystemExit(main())
