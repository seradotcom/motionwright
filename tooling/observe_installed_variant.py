#!/usr/bin/env python3
"""Observe one localized square cut in the exact packaged Linux desktop."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import time
import wave

if __package__:
    from .linux_installed_variant_oracle import verify_variant_readback
    from .observe_installed_branch_comparison import require, sqlite_state
else:
    from linux_installed_variant_oracle import verify_variant_readback
    from observe_installed_branch_comparison import require, sqlite_state

SOURCE = "533945d81d92fef1a09b9afb7b954c874dfa0856"
BINARY_SHA = "a7b58f8953afe4b5e0cdd9591b166df6b93b0b0d637b3c98a1e8f5c1c37d3e1b"
BINARY_BYTES = 90_703_368
APP_RUN_SHA = "a72802cda52048606985d52d68d4888f0f1d03a5284ccc76bc185bec4e500940"
TITLE = "Motion study"
PARENT = "Parent timing fixture"
LOCALE = "Localized timing fixture"
FIT_CONFLICT = "cannot keep source timing when measured voice duration changes"
REVIEW_CODE = "LOCALIZED VOICE DURATION CHANGED"
FIELD_RECORD_KEYS = {
    "Voice file absolute path": "voice-path",
    "Voice take label": "voice-label",
    "New transcript start": "cue-start",
    "New transcript end": "cue-end",
    "New transcript text": "cue-text",
    "Profile name": "profile-name",
    "Width": "profile-width",
    "Height": "profile-height",
    "Language / locale": "profile-language",
    "Destination · absolute path": "sidecar-path",
}
STAGES = (
    "create", "audio", "parent-voice", "parent-cue", "locale-voice", "locale-cue",
    "excluded-cue", "deliver", "parent-profile", "derive", "locked-save",
    "unlocked-save", "sidecar", "reopen",
)


def file_sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_wav(path, seconds):
    require(seconds in (6, 12), "The synthetic timing clock is not admitted")
    frames = bytearray(48_000 * seconds * 4)
    for index in range(48_000 * seconds):
        struct.pack_into("<hh", frames, 4 * index,
                         round(4000 * math.sin(index * 2 * math.pi * 220 / 48_000)),
                         round(3000 * math.sin(index * 2 * math.pi * 330 / 48_000)))
    with path.open("xb") as target:
        with wave.open(target, "wb") as writer:
            writer.setparams((2, 2, 48_000, 0, "NONE", "not compressed"))
            writer.writeframes(frames)
    return file_sha(path)


def read_x11_focus():
    raw = subprocess.check_output(["xdotool", "getwindowfocus", "-f"], timeout=3,
                                  text=True, stderr=subprocess.DEVNULL).strip()
    require(raw.isascii() and raw.isdecimal() and len(raw) <= 10, "Invalid X11 focus readback")
    return int(raw)


def bind_keyboard_focus(binding, guard, journal, label):
    expected = int(binding["window"], 16)
    guard()
    current = read_x11_focus()
    if current == expected:
        return
    # Xvfb initially reports PointerRoot (1) when the app was driven only by AX.
    # An actual different window remains a closed refusal.
    require(current == 1, "Keyboard focus belongs to a foreign X11 window")
    journal.put(label + "-focus-intent", {"binding": binding, "automatic_retry": False})
    subprocess.run(["xdotool", "windowfocus", "--sync", str(expected)], check=True, timeout=3)
    guard()
    require(read_x11_focus() == expected, "Exact installed window focus was not established")
    journal.put(label + "-focus-acknowledged", {"binding": binding})


def classify_keyboard_text(actual, expected):
    require(isinstance(actual, str), "The keyboard text readback is invalid")
    if actual == expected:
        return "exact"
    if not actual:
        return "empty"
    return "prefix" if expected.startswith(actual) else "other"


def observe_keyboard_text(expected, guard, read, pump):
    guard()
    initial = classify_keyboard_text(read(), expected)
    latest = initial
    reads = 1
    deadline = time.monotonic() + 3
    while latest != "exact" and time.monotonic() < deadline:
        pump()
        time.sleep(0.15)
        guard()
        latest = classify_keyboard_text(read(), expected)
        reads += 1
    if latest == "exact":
        guard()
    return {"immediate": initial, "observed": latest, "reads": reads}


def worker(stage, binding, journal_dir, fixture_dir, inputs):
    import gi

    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib

    import linux_first_use_accessible as ui
    from linux_installed_aac31 import ReviewBridge, bring_into_view, exact, invoke, same_window, wait_for

    require(Atspi.init() in (0, 1), "Could not initialize the isolated observer")
    deadline = time.monotonic() + 36
    bridge = ReviewBridge(Atspi, deadline=deadline, glib=GLib)
    bridge.roles.update({Atspi.Role.CHECK_BOX: "check box", Atspi.Role.COMBO_BOX: "combo box",
                         Atspi.Role.LIST: "list", Atspi.Role.PARAGRAPH: "text"})
    require(ui.x11_identity(deadline=deadline) == binding, "The bound X11 window changed")
    journal = ui.DiskJournal(journal_dir)

    def lookup(label, within=None):
        return exact(bridge, binding, label, within=within)

    def view(label, within=None):
        return wait_for(bridge, lambda: lookup(label, within), seconds=9)

    def press(label, step):
        def ready():
            item = exact(bridge, binding, label, button=True)
            item = bridge.refresh_view(item.node)
            require(item.name == label and item.role == "button",
                    "The exact installed button changed before dispatch")
            if not {"enabled", "sensitive"} <= item.states:
                raise ui.NotReady("THE_EXACT_BUTTON_IS_NOT_READY")
            return item
        invoke(bridge, binding, wait_for(bridge, ready, seconds=9), journal, step)

    def fill(label, value):
        require(value.isascii() and 0 < len(value) <= 192, "Unadmitted fixture input")
        item = bring_into_view(bridge, binding, view(label))
        require(item.role in {"entry", "text"}
                and {"editable", "enabled", "sensitive"} <= item.states
                and "Text" in bridge.call(item.node.get_interfaces), "The exact editor is unavailable")
        key = FIELD_RECORD_KEYS[label]
        bind_keyboard_focus(binding, lambda: same_window(bridge, binding, item), journal, key)
        require(bridge.focus_title(item.node), "The exact editor could not be focused")

        def require_focus():
            same_window(bridge, binding, item)
            require(read_x11_focus() == int(binding["window"], 16)
                    and bridge.call(item.node.get_state_set).contains(Atspi.StateType.FOCUSED),
                    "The editor and installed window do not share focus")

        require_focus()
        journal.put(key + "-input-intent", {"binding": binding, "automatic_retry": False})
        subprocess.run(["xdotool", "key", "--clearmodifiers", "ctrl+a"], check=True, timeout=3)
        require_focus()
        subprocess.run(["xdotool", "type", "--clearmodifiers", "--delay", "4", value],
                       check=True, timeout=6)
        journal.put(key + "-input-returned", {"binding": binding})

        def fresh_focus():
            current = bridge.refresh_view(item.node)
            require((current.name, current.role) == (label, item.role)
                    and {"editable", "enabled", "sensitive"} <= current.states
                    and "defunct" not in current.states, "The exact editor changed during text readback")
            require_focus()

        observation = observe_keyboard_text(
            value, fresh_focus, lambda: bridge.read_text(item.node), bridge.pump,
        )
        journal.put(key + "-input-readback", observation)
        require(observation["observed"] == "exact", "The fixture input did not round-trip")

    def choices(control):
        for item in ui.walk(bridge, control.node):
            if "Selection" in bridge.call(item.node.get_interfaces):
                rows = bridge.children(item.node)
                if rows and len(rows) <= 6:
                    yield item, rows

    def select_voice(name):
        control = bring_into_view(bridge, binding, view("Voice take"))
        want = name + (" · 6/1s" if name == PARENT else " · 12/1s")
        candidates = []
        for item, rows in choices(control):
            roster = [bridge.call(row.get_name) for row in rows]
            if roster.count(want) == 1:
                candidates.append((item, rows, roster.index(want)))
        owner, rows, index = ui.unique(candidates, "PRECISE_VOICE_TAKE_SELECTION")
        same_window(bridge, binding, owner)
        require(bridge.owner_pid(rows[index]) == binding["pid"], "The voice option belongs to another window")
        journal.put("voice-selection-intent", {"binding": binding, "take": name, "automatic_retry": False})
        require(bridge.call(Atspi.Selection.select_child, owner.node, index) is True,
                "Voice take selection was not acknowledged")
        same_window(bridge, binding, owner)
        require(bridge.call(Atspi.Selection.get_n_selected_children, owner.node) == 1,
                "Voice take selection did not become unique")
        selected = bridge.call(Atspi.Selection.get_selected_child, owner.node, 0)
        require(selected is not None and bridge.owner_pid(selected) == binding["pid"]
                and bridge.call(selected.get_name) == want, "The voice take did not round-trip")

    def checkbox(labels, checked, step=None, *, region=None, index=None):
        root = view(region).node if region else None
        items = bridge.tree(binding) if root is None else ui.walk(bridge, root)
        candidates = [item for item in items if item.name in labels and item.role == "check box"
                      and "visible" in item.states and "defunct" not in item.states]
        if index is None:
            item = ui.unique(candidates, "PRECISE_VARIANT_CHECKBOX")
        else:
            require(len(candidates) == 2, "The two authored scene checkboxes were not observed")
            item = candidates[index]
        item = bring_into_view(bridge, binding, item)
        current = bridge.refresh_view(item.node)
        same_window(bridge, binding, current)
        require(current.name in labels and current.role == "check box"
                and {"visible", "enabled", "sensitive"} <= current.states,
                "The exact checkbox changed")
        state = bridge.call(current.node.get_state_set)
        if state.contains(Atspi.StateType.CHECKED) == checked:
            return
        require(step is not None, "Source timing was not locked at the initial save")
        actions = [i for i, name in enumerate(bridge.actions(current.node))
                   if name.casefold() in {"click", "press", "activate"}]
        require(len(actions) == 1, "The checkbox does not offer a unique standard action")
        journal.put(step + "-intent", {"binding": binding, "automatic_retry": False})
        require(bridge.invoke(current.node, actions[0]) is True, "The checkbox was not acknowledged")
        same_window(bridge, binding, current)
        require(bridge.call(current.node.get_state_set).contains(Atspi.StateType.CHECKED) == checked,
                "The checkbox selection did not round-trip")

    def timed_cue(start, end, text):
        fill("New transcript start", start)
        fill("New transcript end", end)
        fill("New transcript text", text)
        press("Add manual segment", "add-manual-segment")

    def assert_locked_conflict():
        review = view("Narrative cut continuity review")
        same_window(bridge, binding, review)
        draft = view("Output profile draft review")
        same_window(bridge, binding, draft)

        def labels_in(root):
            texts = set()
            for item in ui.walk(bridge, root):
                if "visible" not in item.states or "defunct" in item.states:
                    continue
                texts.add(item.name)
                if "Text" in bridge.call(item.node.get_interfaces):
                    count = bridge.call(Atspi.Text.get_character_count, item.node)
                    if type(count) is int and 0 < count <= 384:
                        texts.add(bridge.call(Atspi.Text.get_text, item.node, 0, count))
            return texts

        findings, messages = labels_in(review.node), labels_in(draft.node)
        require(any(REVIEW_CODE in text for text in findings)
                and any(FIT_CONFLICT in text for text in messages)
                and not any("SAVE UNCONFIRMED" in text for text in messages),
                "The exact retryable localized timing conflict was not observed")
        journal.put("locked-conflict-observed", {"binding": binding, "retryable_draft": True})

    def opened_profile():
        press("Deliver", "open-deliver")
        listing = view("Delivery profile index")
        same_window(bridge, binding, listing)
        row = view("Square localized cut", listing.node)
        same_window(bridge, binding, row)
        require(inputs and inputs["profile_name"] == row.name, "The cold profile is not the authored variant")
        journal.put("cold-variant-observed", {"binding": binding, "profile_name": row.name})

    lock_labels = {"Lock source timing",
                   "Lock source timing Reject changed measured VO duration instead of silently stretching it."}
    try:
        if stage == "create":
            press("Create editable motion example", "create-motion-study")
        elif stage == "audio":
            press("Audio", "open-audio")
        elif stage in {"parent-voice", "locale-voice"}:
            label, leaf = ((PARENT, "parent.wav") if stage == "parent-voice" else (LOCALE, "locale.wav"))
            fill("Voice file absolute path", str(fixture_dir / leaf))
            fill("Voice take label", label)
            press("Import + measure", "import-locally-measured-source")
        elif stage == "parent-cue":
            timed_cue("0.2", "0.8", "Parent caption")
        elif stage == "locale-cue":
            timed_cue("0.25", "0.75", "Texto de la variante")
        elif stage == "excluded-cue":
            timed_cue("3", "3.25", "Texto fuera del corte")
        elif stage == "deliver":
            press("Deliver", "open-deliver")
        elif stage == "parent-profile":
            fill("Language / locale", "en-US")
            select_voice(PARENT)
            checkbox({"Sidecar"}, True, "enable-sidecar", region="Caption sidecar export")
            press("Save profile", "save-parent-profile")
        elif stage == "derive":
            press("Derive selected", "derive-one-profile")
        elif stage == "locked-save":
            fill("Profile name", "Square localized cut")
            fill("Width", "1080")
            fill("Height", "1080")
            fill("Language / locale", "es-MX")
            select_voice(LOCALE)
            press("Customize cut", "customize-cut")
            checkbox({"Include"}, False, "omit-settle", region="Variant content", index=1)
            checkbox(lock_labels, True)
            press("Save profile", "request-locked-localized-save")
            assert_locked_conflict()
        elif stage == "unlocked-save":
            checkbox(lock_labels, False, "explicitly-unlock-source-timing")
            press("Save profile", "save-unlocked-localized-variant")
        elif stage == "sidecar":
            fill("Destination · absolute path", str(fixture_dir / "localized-square.vtt"))
            press("Export sidecar", "export-exact-localized-sidecar")
        elif stage == "reopen":
            opened_profile()
        else:
            raise ValueError("Unknown observer stage")
    finally:
        journal.close()


def admitted_runner():
    temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
    require(sys.platform == "linux" and os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"
            and os.environ.get("GITHUB_RUN_ATTEMPT") == "1"
            and "MOTIONWRIGHT_SEMWRIGHT_CONNECTION" not in os.environ,
            "Expected the first isolated GitHub-hosted Linux attempt")
    return temp


def verify_input(app_run, binary, scratch):
    temp = admitted_runner()
    require(app_run.is_absolute() and app_run == app_run.resolve(strict=True)
            and app_run.is_file() and app_run.stat().st_size == 340 and file_sha(app_run) == APP_RUN_SHA
            and binary == app_run.parent / "usr/bin/motionwright-desktop"
            and binary == binary.resolve(strict=True) and binary.is_file()
            and binary.stat().st_size == BINARY_BYTES and file_sha(binary) == BINARY_SHA
            and app_run.is_relative_to(temp),
            "The extracted executable or AppRun is not the exact admitted package")
    require(scratch.is_absolute() and scratch == scratch.resolve()
            and scratch != temp and scratch.is_relative_to(temp) and not os.path.lexists(scratch),
            "The evidence and XDG profile need a new disposable directory")


def observe(args):
    import linux_cold_start as cold
    import linux_first_use_accessible as ui
    from linux_gui_probe import run_probe
    from native_host_installed_shared_state import executing_desktop
    from storage_schema_contract import admit_checkout

    verify_input(args.app_run, args.binary, args.scratch)
    cohort = admit_checkout(args.candidate_checkout, SOURCE)
    args.scratch.mkdir(mode=0o700)
    fixture_dir, evidence, profile = [args.scratch / child for child in ("fixtures", "observations", "profile")]
    for directory in (fixture_dir, evidence):
        directory.mkdir(mode=0o700)
    hashes = {"parent_voice": write_wav(fixture_dir / "parent.wav", 6),
              "locale_voice": write_wav(fixture_dir / "locale.wav", 12)}
    run_identity_path = args.scratch / "terminal.json"
    state = {"schema": "motionwright.installed-localized-variant/1", "source_sha": SOURCE,
             "binary_sha256": BINARY_SHA, "fixture_hashes": hashes, "stages": []}

    def step(stage, binding, inputs=None):
        state["stages"].append(stage)
        directory = evidence / stage
        directory.mkdir(mode=0o700)
        with (directory / "worker.original.log").open("xb") as stream:
            subprocess.run([sys.executable, "-B", __file__, "--worker", stage,
                            "--binding", json.dumps(binding), "--stage-output", str(directory),
                            "--fixture-dir", str(fixture_dir), "--inputs", json.dumps(inputs),
                            "--binary", str(args.binary)],
                           stdout=stream, stderr=subprocess.STDOUT, check=True, timeout=40)

    def process_binding():
        binding = ui.x11_identity(deadline=time.monotonic() + 5)
        require(executing_desktop(binding, args.binary)["sha256"] == BINARY_SHA,
                "The executing desktop identity differs from the admitted image")
        return binding

    def wait_revision(database, previous, operation):
        wanted = previous["document"]["revision"] + 1
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            current = sqlite_state(database)
            require(current["document"]["id"] == previous["document"]["id"]
                    and current["document"]["generation"] == previous["document"]["generation"]
                    and previous["document"]["revision"] <= current["document"]["revision"] <= wanted,
                    "Unexpected project revision or identity")
            if current["document"]["revision"] == wanted:
                require(len(current["events"]) == len(previous["events"]) + 1
                        and json.loads(current["events"][-1][4])["type"] == operation,
                        "The installed gesture wrote a different operation")
                return current
            time.sleep(0.15)
        raise ValueError("The installed gesture did not reach the next durable revision")

    first = {}
    def first_ready(scratch):
        if not cold._empty_library_ready(scratch, storage_cohort=cohort):
            return False
        require(not first, "The installed path cannot be replayed")
        binding = first["binding"] = process_binding()
        step("create", binding)
        database = cold._safe_database(scratch / "data")
        deadline = time.monotonic() + 7
        while not (first.get("created")):
            try:
                cold.read_snapshot(scratch / "data", storage_cohort=cohort, expected_title=TITLE)
            except cold.ColdStartError:
                require(time.monotonic() < deadline, "The example was not committed")
                time.sleep(0.15)
                continue
            first["created"] = True
        original = sqlite_state(database)
        step("audio", binding)
        for stage, operation in (
            ("parent-voice", "import_measured_voice"),
            ("parent-cue", "upsert_transcript_segment"),
            ("locale-voice", "import_measured_voice"),
            ("locale-cue", "upsert_transcript_segment"),
            ("excluded-cue", "upsert_transcript_segment"),
        ):
            step(stage, binding)
            original = wait_revision(database, original, operation)
        step("deliver", binding)
        step("parent-profile", binding)
        parent = wait_revision(database, original, "upsert_deliverable")
        step("derive", binding)
        before = wait_revision(database, parent, "upsert_deliverable")
        step("locked-save", binding)
        blocked = sqlite_state(database)
        require(blocked == before, "The locked save mutated the project")
        step("unlocked-save", binding)
        saved = wait_revision(database, before, "upsert_deliverable")
        step("sidecar", binding)
        deadline = time.monotonic() + 12
        vtt = fixture_dir / "localized-square.vtt"
        while not vtt.is_file():
            require(time.monotonic() < deadline, "The one permitted sidecar was not observed")
            time.sleep(0.15)
        require(not vtt.is_symlink() and vtt.stat().st_size <= 1024, "The installed sidecar is outside bounds")
        require(sqlite_state(database) == saved, "Exporting the sidecar changed the saved project")
        first.update(before=before, blocked=blocked, saved=saved, vtt=vtt.read_bytes())
        return True

    cold_binding = {}
    def second_ready(scratch):
        try:
            cold.read_snapshot(scratch / "data", storage_cohort=cohort, expected_title=TITLE)
        except cold.ColdStartError:
            return False
        require(not cold_binding, "The cold observation cannot be replayed")
        binding = process_binding()
        require(binding["pid"] != first["binding"]["pid"], "The cold process reused the original PID")
        cold_binding.update(binding)
        step("reopen", binding, {"profile_name": "Square localized cut"})
        return True

    try:
        state["first_launch"] = run_probe(args.app_run, profile, seconds=330, ready_check=first_ready)
        require(state["first_launch"]["status"] == "WINDOW_OBSERVED"
                and sqlite_state(cold._safe_database(profile / "data")) == first["saved"],
                "Terminating the first window did not preserve its exact save")
        shutil.copyfile(profile / "app-run.log", evidence / "app-run-first.original.log")
        state["cold_launch"] = run_probe(args.app_run, profile, seconds=38, ready_check=second_ready)
        require(state["cold_launch"]["status"] == "WINDOW_OBSERVED", "The exact reopened window was not observed")
        reopened = sqlite_state(cold._safe_database(profile / "data"))
        state["readback"] = verify_variant_readback(
            first["before"], first["blocked"], first["saved"], reopened, first["vtt"], hashes,
        )
        require(file_sha(args.binary) == BINARY_SHA and file_sha(args.app_run) == APP_RUN_SHA
                and admit_checkout(args.candidate_checkout, SOURCE) == cohort,
                "The installed source or executable changed during observation")
        for leaf, name in (("parent.wav", "parent_voice"), ("locale.wav", "locale_voice")):
            original = fixture_dir / leaf
            require(original.is_file() and not original.is_symlink() and file_sha(original) == hashes[name],
                    "The synthetic source WAV changed during observation")
        state.update(status="VERIFIED_TECHNICAL", first_window=first["binding"], cold_window=cold_binding)
    except Exception:
        state["status"] = "NOT_VERIFIED"
        raise
    finally:
        with run_identity_path.open("x", encoding="utf-8") as stream:
            json.dump(state, stream, indent=2, sort_keys=True)
            stream.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--worker", choices=STAGES)
    parser.add_argument("--binding")
    parser.add_argument("--stage-output", type=Path)
    parser.add_argument("--fixture-dir", type=Path)
    parser.add_argument("--inputs")
    parser.add_argument("--app-run", type=Path)
    parser.add_argument("--binary", type=Path)
    parser.add_argument("--candidate-checkout", type=Path)
    parser.add_argument("--scratch", type=Path)
    args = parser.parse_args()
    if args.worker:
        temp = admitted_runner()
        require(args.binding and args.stage_output and args.fixture_dir and args.inputs and args.binary,
                "The worker needs the exact live binding and fixture paths")
        binding = json.loads(args.binding)
        require(type(binding.get("pid")) is int and binding["pid"] > 1
                and args.binary.is_relative_to(temp) and args.binary == args.binary.resolve(strict=True)
                and Path(f"/proc/{binding['pid']}/exe").resolve(strict=True) == args.binary
                and args.fixture_dir == args.fixture_dir.resolve(strict=True)
                and args.stage_output == args.stage_output.resolve(strict=True)
                and args.fixture_dir.is_dir() and args.fixture_dir.name == "fixtures"
                and args.fixture_dir.is_relative_to(temp)
                and args.stage_output == args.fixture_dir.parent / "observations" / args.worker,
                "The worker is outside the authenticated installed case")
        worker(args.worker, binding, args.stage_output, args.fixture_dir, json.loads(args.inputs))
    else:
        require(args.app_run and args.binary and args.candidate_checkout and args.scratch,
                "The installed observation requires the admitted extracted package and checkout")
        observe(args)


if __name__ == "__main__":
    main()
