"""Observe one admitted saved original in the installed Linux GTK player."""

import json
import math
import os
from pathlib import Path
import re
import subprocess
import time

import linux_first_use_accessible as ui
import linux_installed_aac31 as aac
from linux_hybrid_original_receipt import Source, require, retained_large_master
from source_checkout_observation import regular_file

TITLE = "Original MP4 playback"
HANDOFF = "Open original in native player"
POSITION = "Playback position"
READY = {"visible", "showing", "enabled", "sensitive"}
SEEK_TOLERANCE = 0.15
MIN_ADVANCE = 0.12


def _require(condition, code):
    if not condition:
        raise ui.ProbeError(code)


def _x11_output(argv, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ui.ProbeError("DEADLINE")
    try:
        result = subprocess.run(
            argv, env={**os.environ, "LC_ALL": "C"}, text=True,
            capture_output=True, timeout=min(remaining, 3), check=False,
        )
    except subprocess.TimeoutExpired:
        raise ui.NotReady("LARGE_MASTER_X11_QUERY_TIMEOUT") from None
    if result.returncode or len(result.stdout) > 262144:
        raise ui.NotReady("LARGE_MASTER_X11_QUERY_UNAVAILABLE")
    return result.stdout


def modal_xid(studio, deadline):
    _require(ui.x11_identity(deadline=deadline) == studio, "LARGE_MASTER_STUDIO_CHANGED")
    root = _x11_output(["xwininfo", "-root", "-tree"], deadline)
    windows = re.findall(r'^\s*(0x[0-9a-fA-F]+)\s+"' + re.escape(TITLE) + r'":', root, re.M)
    if not windows:
        return None
    window = ui.unique(windows, "LARGE_MASTER_MODAL_XID").lower()
    properties = _x11_output(["xprop", "-id", window, "_NET_WM_PID", "WM_TRANSIENT_FOR"], deadline)
    pid = re.findall(r"^_NET_WM_PID\(CARDINAL\) = ([1-9][0-9]*)$", properties, re.M)
    parent = re.findall(r"^WM_TRANSIENT_FOR\(WINDOW\): window id # (0x[0-9a-fA-F]+)$", properties, re.M)
    if not pid or not parent:
        raise ui.NotReady("LARGE_MASTER_MODAL_X11_PROPERTIES_PENDING")
    _require(pid == [str(studio["pid"])] and len(parent) == 1
             and int(parent[0], 16) == int(studio["window"], 16)
             and int(window, 16) != int(studio["window"], 16), "MODAL_OWNER_CHANGED")
    return window


def _dialog(bridge, studio):
    bridge.states["modal"] = bridge.api.StateType.MODAL
    bridge.roles[bridge.api.Role.SLIDER] = "slider"
    bridge.pump()
    app = ui.unique([app for app in bridge.applications() if bridge.pid(app) == studio["pid"]],
                    "LARGE_MASTER_GTK_APPLICATION")
    return ui.unique(
        [view for node in bridge.children(app) if (view := bridge.view(node)).role == "dialog"
         and view.name == TITLE and {"visible", "showing", "modal"} <= view.states
         and "defunct" not in view.states], "LARGE_MASTER_GTK_DIALOG"
    ).node


def _check_modal(bridge, studio, window, target):
    _require(modal_xid(studio, bridge.deadline) == window
             and bridge.owner_pid(target) == studio["pid"], "MODAL_OWNER_CHANGED")


def _control(bridge, studio, window, dialog, name, role):
    bridge.pump()
    _check_modal(bridge, studio, window, dialog)
    current = bridge.view(dialog)
    _require(current.role == "dialog" and current.name == TITLE
             and {"visible", "showing", "modal"} <= current.states and "defunct" not in current.states, "LARGE_MASTER_GTK_DIALOG_CHANGED")
    control = ui.unique([view for view in ui.walk(bridge, dialog)
                         if view.name == name and view.role == role and READY <= view.states
                         and "defunct" not in view.states], "LARGE_MASTER_GTK_CONTROL")
    _check_modal(bridge, studio, window, control.node)
    return control.node


def _position(bridge, studio, window, dialog):
    slider = _control(bridge, studio, window, dialog, POSITION, "slider")
    _require("Value" in bridge.call(slider.get_interfaces), "LARGE_MASTER_GTK_VALUE_UNAVAILABLE")
    value = bridge.api.Value
    minimum = bridge.call(value.get_minimum_value, slider)
    maximum = bridge.call(value.get_maximum_value, slider)
    position = bridge.call(value.get_current_value, slider)
    _require(all(math.isfinite(x) for x in (minimum, maximum, position))
             and minimum == 0 and minimum <= position <= maximum and maximum > minimum,
             "LARGE_MASTER_GTK_VALUE_INVALID")
    return slider, position, maximum


def _press_native(bridge, studio, window, control, journal):
    actions = [index for index, name in enumerate(bridge.actions(control))
               if name.casefold() in {"click", "press", "activate"}]
    current = bridge.refresh_view(control)
    _require(len(actions) == 1 and current.role == "button" and current.name == "Play"
             and READY <= current.states and "defunct" not in current.states,
             "LARGE_MASTER_GTK_PLAY_TARGET_CHANGED")
    _check_modal(bridge, studio, window, control)
    journal.put("large-master-play-intent", {"xid": window, "automatic_retry": False})
    sent = time.monotonic()
    _require(bridge.invoke(control, actions[0]) is True, "LARGE_MASTER_GTK_PLAY_UNCONFIRMED")
    journal.put("large-master-play-acknowledged", {"xid": window})
    return sent


def _require_seek(target, observed):
    if abs(observed - target) > SEEK_TOLERANCE:
        raise ui.NotReady("SEEK_NOT_OBSERVED")


def _require_advance(before_seek, sought, observed, duration, elapsed):
    if not (sought + MIN_ADVANCE < observed < duration):
        raise ui.NotReady("PLAYBACK_POSITION_HAS_NOT_ADVANCED")
    # Exclude normal forward playback from the old paused position. The
    # elapsed bound includes dispatch and observation latency.
    if sought > before_seek:
        proves_seek = observed > before_seek + elapsed + SEEK_TOLERANCE
    else:
        proves_seek = observed < before_seek - SEEK_TOLERANCE
    if not proves_seek:
        raise ui.NotReady("PLAYBACK_DOES_NOT_ATTEST_SEEK")


def observe_large_saved_master(bridge, studio, master, journal, *, seek_seconds):
    """Verify receipt selection after Find and observe one seek and one Play.

    The caller admits the retained receipt and original, opens the scoped
    installed application and supplies its X11 identity and exclusive journal.
    The observer never invokes Native production or selects a filesystem path.
    """
    _require(type(master.size) is int and 16 * 1024**2 < master.size <= 1024**3
             and re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", master.id)
             and re.fullmatch(r"[0-9a-f]{64}", master.sha256),
             "LARGE_MASTER_IDENTITY")
    _require(type(seek_seconds) in (int, float) and math.isfinite(seek_seconds)
             and seek_seconds > 0, "LARGE_MASTER_SEEK_TARGET")
    _require(modal_xid(studio, bridge.deadline) is None, "MODAL_ALREADY_PRESENT")
    section = aac.select_saved_original(bridge, studio, journal, master)
    handoff = aac.wait_for(bridge, lambda: aac.exact(
        bridge, studio, HANDOFF, button=True, enabled=True, within=section.node,
    ), seconds=30)
    _require(modal_xid(studio, bridge.deadline) is None, "MODAL_ALREADY_PRESENT")
    aac.invoke(bridge, studio, handoff, journal, "open-native-large-master")

    def open_modal():
        window = modal_xid(studio, bridge.deadline)
        if window is None:
            raise ui.NotReady("LARGE_MASTER_MODAL_NOT_PRESENT")
        return window, _dialog(bridge, studio)

    window, dialog = aac.wait_for(bridge, open_modal, seconds=25)
    aac.wait_for(bridge, lambda: _control(bridge, studio, window, dialog, "Play", "button"), seconds=10)
    slider, before_seek, duration = _position(bridge, studio, window, dialog)
    _require(abs(before_seek - seek_seconds) > 2 * SEEK_TOLERANCE
             and seek_seconds + SEEK_TOLERANCE + MIN_ADVANCE < duration, "LARGE_MASTER_SEEK_TARGET")
    journal.put("large-master-seek-intent", {"xid": window, "seconds": seek_seconds,
                                            "automatic_retry": False})
    _require(bridge.call(bridge.api.Value.set_current_value, slider, seek_seconds) is True,
             "LARGE_MASTER_GTK_SEEK_UNCONFIRMED")
    seek_sent = time.monotonic()

    def seek_readback():
        # Wait for GTK to refresh from the pipeline after Value.Set.
        # The slider's immediate echo is not a playback observation.
        if time.monotonic() - seek_sent < 0.65:
            raise ui.NotReady("LARGE_MASTER_SEEK_READBACK_PENDING")
        _, current, span = _position(bridge, studio, window, dialog)
        _require(span == duration, "LARGE_MASTER_GTK_DURATION_CHANGED")
        _require_seek(seek_seconds, current)
        return current

    sought = aac.wait_for(bridge, seek_readback, seconds=8)
    play = _control(bridge, studio, window, dialog, "Play", "button")
    play_sent = _press_native(bridge, studio, window, play, journal)

    def advance_readback():
        _control(bridge, studio, window, dialog, "Pause", "button")
        _, current, span = _position(bridge, studio, window, dialog)
        elapsed = time.monotonic() - play_sent
        _require(span == duration, "LARGE_MASTER_GTK_DURATION_CHANGED")
        _require_advance(before_seek, sought, current, duration, elapsed)
        return current, elapsed

    advanced, elapsed = aac.wait_for(bridge, advance_readback, seconds=8)
    proof = {
        "schema": "motionwright.installed-large-master-ui/1",
        "studio": studio, "native_xid": window,
        "receipt_id": master.id, "master_sha256": master.sha256, "master_bytes": master.size,
        "duration_seconds": duration, "before_seek_seconds": before_seek,
        "seek_target_seconds": seek_seconds, "seek_observed_seconds": sought,
        "advance_observed_seconds": advanced, "play_elapsed_seconds": elapsed,
    }
    journal.put("large-master-playback-observed", proof)
    return proof


def observe_retained_large_master(bridge, studio, journal, *, database, source, output,
                                  receipt_id, sha256, size, seek_seconds):
    """Observe after Find in the independently admitted, live installed window."""
    selection = {"receipt_id": receipt_id, "sha256": sha256, "size": size}
    before = retained_large_master(database, source, output, **selection)
    proof = observe_large_saved_master(bridge, studio, before[0], journal, seek_seconds=seek_seconds)
    _require(retained_large_master(database, source, output, **selection) == before,
             "LARGE_MASTER_ORIGINAL_CHANGED")
    result = {
        "schema": "motionwright.installed-large-master-readback/1",
        "playback": proof,
        "retained_receipt_pair_unchanged": True,
        "render_dispatch_limit": 0,
    }
    journal.put("retained-large-master-observed", result)
    return result


def _large_master_inputs(request):
    app_run, binary = (Path(request[name]) for name in ("app_run", "binary"))
    bundle = app_run.parent.resolve(strict=True)
    target = app_run.resolve(strict=True)
    require(app_run == bundle / "AppRun" and target.is_relative_to(bundle)
            and binary == bundle / "usr/bin/motionwright-desktop", "invalid installed large master bundle")
    for name, path in (("app_run", target), ("binary", binary)):
        require(regular_file(path, 1024**3)["sha256"] == request[name + "_sha256"],
                "installed large master executable differs from the admitted bytes")
    return target


def run_local_readback(request_path: Path, *, request_sha256: str) -> dict:
    """Launch read-only playback of one independently admitted large master."""
    request = aac._read_local_request(request_path, request_sha256, large_master=True)
    require(set(request) == {
        "source", "evidence", "profile", "database", "output", "seconds", "project_title",
        "source_sha", "semwright_sha", "connection", "connection_sha256", "app_run",
        "app_run_sha256", "binary", "binary_sha256", "retained_large_master",
    }, "invalid local large master readback fields")
    source = Source(**request["source"])
    evidence, profile, database, output = (
        Path(request[name]) for name in ("evidence", "profile", "database", "output")
    )
    lock = Path(__file__).resolve().parents[1] / "SOURCE_LOCK.json"
    expected_pin = json.loads(lock.read_bytes())["dependencies"]["semwright"]["revision"]
    require(re.fullmatch(r"[a-f0-9]{40}", request["source_sha"])
            and request["semwright_sha"] == expected_pin, "large master source or SDK pin differs")
    require(type(request["seconds"]) is int and 45 <= request["seconds"] <= 600
            and evidence == evidence.resolve(strict=True) and evidence.is_dir()
            and profile == profile.resolve(strict=True) and profile.is_dir()
            and database == profile / "data/com.seradotcom.motionwright/motionwright.sqlite3",
            "invalid local large master readback scope")
    retained = request["retained_large_master"]
    require(set(retained) == {"receipt_id", "sha256", "size", "seek_seconds"},
            "invalid retained large master identity")
    seek = retained["seek_seconds"]
    require(type(seek) in (int, float) and math.isfinite(seek) and seek > 0,
            "invalid retained large master seek")
    identity = {key: retained[key] for key in ("receipt_id", "sha256", "size")}
    original = retained_large_master(database, source, output, **identity)
    app_run = _large_master_inputs(request)
    screen, executing = aac._observe_owned_window(
        request_path, request, aac.LARGE_MASTER_PHASE, local_request_sha256=request_sha256,
    )
    require(_large_master_inputs(request) == app_run
            and executing["sha256"] == request["binary_sha256"],
            "installed large master executable changed")
    require(retained_large_master(database, source, output, **identity) == original,
            "large master original changed after the installed process closed")
    observation = screen["observation"]
    playback = observation["playback"]
    require(observation["retained_receipt_pair_unchanged"] is True
            and type(observation["render_dispatch_limit"]) is int
            and observation["render_dispatch_limit"] == 0
            and (playback["receipt_id"], playback["master_sha256"], playback["master_bytes"])
                == (identity["receipt_id"], identity["sha256"], identity["size"]),
            "large master observation did not bind the original")
    result = {
        "schema": "motionwright.installed-large-master-readback/1",
        "source_sha": request["source_sha"], "semwright_sha": expected_pin,
        "request_sha256": request_sha256, "master": identity, "executing_binary": executing,
        "playback": playback, "retained_receipt_pair_unchanged": True,
        "render_dispatch_limit": 0,
    }
    aac.publish(evidence / "installed-large-master.json", result)
    return result
