"""Compare a single synthetic pathname delivery per disposable WebKit window."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import sys
import time

from ci_linux_webkit_atspi_keyboard_fixture import admission, drain, locate_title
from ci_linux_webkit_editable_matrix import enable_session, record
from linux_first_use_accessible import AtspiBridge, DiskJournal, ProbeError
from observe_installed_variant import bind_keyboard_focus, read_x11_focus, require

FIXTURE_TITLE = "Motionwright AT-SPI Widget Matrix"
VALUE = "/home/runner/work/_temp/localized-variant-desktop/session/fixtures/parent-timing-fixture.wav"


def classify(actual, expected):
    if actual == expected:
        return "exact"
    if not actual:
        return "empty"
    return "prefix" if expected.startswith(actual) else "other"


def readback(guard, read, pump, *, timeout=3):
    guard()
    initial = classify(read(), VALUE)
    latest = initial
    reads = 1
    deadline = time.monotonic() + timeout
    while latest != "exact" and time.monotonic() < deadline:
        pump()
        time.sleep(0.15)
        guard()
        latest = classify(read(), VALUE)
        reads += 1
    return {"immediate": initial, "observed": latest, "reads": reads}


def sample(method, child, output, state):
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
    app, field = locate_title(bridge, GLib, child.pid)
    journal = DiskJournal(output)

    def guard():
        require(child.poll() is None and xdotool("getwindowpid", str(xid)) == str(child.pid)
                and bridge.pid(app) == child.pid and bridge.owner_pid(field.node) == child.pid,
                "Synthetic input owner changed")

    def focused():
        guard()
        require(read_x11_focus() == xid
                and bridge.call(field.node.get_state_set).contains(Atspi.StateType.FOCUSED),
                "The synthetic field lost its verified keyboard focus")

    try:
        state["stage"] = "focus"
        bind_keyboard_focus({"window": hex(xid), "pid": child.pid}, guard, journal, "synthetic")
        require(bridge.focus_title(field.node), "The synthetic field did not become focused")
        focused()
        require(bridge.read_text(field.node) == "", "The synthetic field was not blank")
        state["stage"] = "input"
        journal.put("keyboard-intent", {"method": method, "automatic_retry": False})
        if method == "xdotool":
            subprocess.run(["xdotool", "key", "--clearmodifiers", "ctrl+a"],
                           check=True, timeout=3)
            focused()
            subprocess.run(["xdotool", "type", "--clearmodifiers", "--delay", "4", VALUE],
                           check=True, timeout=6)
        else:
            require(bridge.call(Atspi.generate_keyboard_event, 0, VALUE, Atspi.KeySynthType.STRING) is True,
                    "Synthetic registry input returned without acknowledgement")
        journal.put("keyboard-returned", {"method": method})
        state["stage"] = "readback"
        return readback(focused, lambda: bridge.read_text(field.node), lambda: drain(GLib))
    finally:
        journal.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--method", choices=("xdotool", "registry"), required=True)
    parser.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    output, ready = (args.directory / child for child in ("result.original.json", "fixture-ready.json"))
    repo, source = admission(output, ready)
    require(args.directory == args.directory.resolve(strict=True) and not list(args.directory.iterdir()),
            "Expected a fresh isolated fixture directory")
    enable_session()
    state = {"schema": "motionwright.synthetic-path-input/1", "source_sha": source,
             "method": args.method, "product_executed": False, "status": "NOT_VERIFIED",
             "stage": "start"}
    with (args.directory / "fixture.original.log").open("xb") as log:
        child = subprocess.Popen(
            [sys.executable, "-B", str(repo / "tooling/ci_linux_webkit_editable_matrix.py"),
             "--serve", "--ready", str(ready)], cwd=repo,
            stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            deadline = time.monotonic() + 12
            while not ready.is_file():
                require(child.poll() is None and time.monotonic() < deadline, "Synthetic fixture did not start")
                time.sleep(0.2)
            require(ready.stat().st_size <= 4096 and json.loads(ready.read_bytes())["pid"] == child.pid,
                    "Synthetic fixture PID differs")
            state["readback"] = sample(args.method, child, args.directory, state)
            if state["readback"]["observed"] == "exact":
                state["status"] = "TEXT_VERIFIED_NO_CREATE"
        except Exception as error:
            # Record only the stage and exception class. Backend messages can include text.
            state["failure_kind"] = type(error).__name__
        finally:
            child.terminate()
            try:
                child.wait(timeout=4)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=4)
    record(output, state)
    print(args.method + ": " + state["status"])
    return 0 if state["status"] == "TEXT_VERIFIED_NO_CREATE" else 2


if __name__ == "__main__":
    raise SystemExit(main())
