#!/usr/bin/env python3
"""Observe one localized square cut in the exact packaged Linux desktop."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import time
import uuid
import wave

if __package__:
    from .linux_installed_variant_oracle import verify_variant_output, verify_variant_persistence
    from .observe_installed_branch_comparison import require, sqlite_state
else:
    from linux_installed_variant_oracle import verify_variant_output, verify_variant_persistence
    from observe_installed_branch_comparison import require, sqlite_state

SOURCE = "4fb268dae8b1f38f5639d9e3976b553b134af3a3"
BINARY_SHA = "6a6990173dd1d5c59bb01863fff23ace277a63d76a9783e2cb63019190391a6f"
BINARY_BYTES = 90_752_416
APP_RUN_SHA = "a72802cda52048606985d52d68d4888f0f1d03a5284ccc76bc185bec4e500940"
TITLE = "Motion study"
PARENT = "Parent timing fixture"
LOCALE = "Localized timing fixture"
VOICE_ROSTER = ("Unbound / single transcript only", PARENT + " · 6/1s", LOCALE + " · 12/1s")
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
    "unlocked-save", "sidecar", "reopen", "profile-diagnostic",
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


def saved_profile_roster(snapshot):
    profiles = snapshot["document"]["deliverables"]
    require(1 <= len(profiles) <= 2, "The saved profile roster differs")
    ids = [profile["id"] for profile in profiles]
    require(len(set(ids)) == len(ids) and all(str(uuid.UUID(value)) == value for value in ids),
            "The saved profile identity is invalid")
    require(all(profile["video_codec"] == "h264" for profile in profiles), "The synthetic profile codec differs")
    return [{
        "id": profile["id"], "title": profile["name"],
        "format": f'{profile["width"]} × {profile["height"]} · {profile["language"].upper()}',
        "codec": "H.264",
    } for profile in profiles]


def saved_profile_binding(snapshot, index):
    profiles = saved_profile_roster(snapshot)
    require(0 <= index < len(profiles), "The saved profile index differs")
    require(len({profile["id"][:8] for profile in profiles}) == len(profiles),
            "The profile editor markers are not unique")
    return profiles[index]


def profile_stage_binding(snapshot, index):
    profiles = saved_profile_roster(snapshot)
    require(0 <= index < len(profiles), "The saved profile index differs")
    return {"profiles": profiles, "selected_id": profiles[index]["id"]}


def profile_matching_indices(scopes, expected):
    parts = tuple(" ".join(value.split()) for value in expected)
    combined = re.compile(r" *".join(re.escape(part) for part in parts))
    indices = []
    for index, labels in enumerate(scopes):
        literals = {" ".join(label.split()) for label in labels if isinstance(label, str)}
        if set(parts) <= literals or any(combined.fullmatch(label) for label in literals):
            indices.append(index)
    return indices


def profile_scope_index(scopes, expected):
    indices = profile_matching_indices(scopes, expected)
    require(len(indices) <= 1, "Ambiguous observed profile")
    return indices[0] if indices else None


def profile_heading_flags(names, texts, saved_profile):
    title, marker = saved_profile["title"], "profile:" + saved_profile["id"][:8]
    return {
        "title_name": title in names, "title_text": title in texts,
        "prefix_name": marker in names, "prefix_text": marker in texts,
        "paired": profile_scope_index([names | texts], (title, marker)) == 0,
    }


def profile_index_flags(rows, pressed, roster):
    matches = [profile_matching_indices(rows, (item["title"], item["format"], item["codec"])) for item in roster]
    return {
        "exact_matches": [len(indices) for indices in matches], "pressed": pressed,
        "factory_selection": len(roster) == len(rows) == 1 and matches == [[0]] and pressed == [True],
    }


def selected_profile_index(rows, roster, target_id, pressed=None):
    require(1 <= len(rows) == len(roster) <= 2, "The observed and durable profile rosters differ")
    identities = [profile["id"] for profile in roster]
    require(len(set(identities)) == len(identities) and target_id in identities,
            "The selected profile is outside the durable roster")
    matches = [profile_matching_indices(rows, (profile["title"], profile["format"], profile["codec"]))
               for profile in roster]
    require(all(len(indices) == 1 for indices in matches)
            and len({indices[0] for indices in matches}) == len(rows),
            "The observed rows do not match the durable roster one-to-one")
    target = matches[identities.index(target_id)][0]
    require(pressed is None or pressed == [index == target for index in range(len(rows))],
            "The exact durable target is not the only pressed profile")
    return target


def exact_profile_view(views, label, within=None, role=None):
    matches = [item for item in views if item.name == label and "visible" in item.states
               and "defunct" not in item.states and (role is None or item.role == role)
               and (within is None or within(item.node))]
    require(len(matches) == 1, f"Expected one visible profile control: {label}")
    return matches[0]


def within_profile(bridge, node, ancestor):
    seen = []
    for _ in range(16):
        if node == ancestor:
            return True
        if node is None:
            return False
        require(node not in seen, "Profile control ancestry is cyclic")
        seen.append(node)
        node = bridge.call(node.get_parent)
    return False


def bounded_profile_views(bridge, root, limit):
    entries, pending = [], [root]
    while pending:
        item = bridge.view(pending.pop())
        entries.append(item)
        if "defunct" not in item.states:
            count = bridge.call(item.node.get_child_count)
            require(type(count) is int and 0 <= count <= limit - len(entries) - len(pending),
                    "Profile label scope exceeded its budget")
            children = [bridge.call(item.node.get_child_at_index, index) for index in range(count)]
            require(all(child is not None for child in children), "Profile label scope changed")
            pending.extend(reversed(children))
    return entries


def profile_label_sources(bridge, root, *, limit=None):
    from linux_first_use_accessible import walk

    entries = walk(bridge, root) if limit is None else bounded_profile_views(bridge, root, limit)
    names, texts = set(), set()
    for item in entries:
        if "visible" not in item.states or "defunct" in item.states:
            continue
        names.add(item.name)
        if "Text" in bridge.call(item.node.get_interfaces):
            count = bridge.call(bridge.api.Text.get_character_count, item.node)
            if type(count) is int and 0 < count <= 384:
                texts.add(bridge.call(bridge.api.Text.get_text, item.node, 0, count))
    return names, texts


def labels_in(bridge, root, *, limit=None):
    names, texts = profile_label_sources(bridge, root, limit=limit)
    return names | texts


def profile_editor_matches(bridge, draft, pid, expected):
    parent = bridge.call(draft.node.get_parent)
    require(parent is not None and bridge.owner_pid(parent) == pid, "The profile editor owner differs")
    children = bridge.children(parent)
    require(children.count(draft.node) == 1, "The profile editor anchor is ambiguous")
    index = children.index(draft.node)
    return index > 0 and profile_scope_index([labels_in(bridge, children[index - 1], limit=24)],
                                             (expected["title"], "profile:" + expected["id"][:8])) == 0


def profile_index_buttons(bridge, listing, count, guard):
    from linux_first_use_accessible import unique

    nodes = bridge.children(listing.node)
    rows = [bridge.view(node) for node in nodes]
    require(len(rows) == count and all(row.role == "list item" for row in rows),
            "The observed row roster differs from the saved profiles")
    buttons = [unique([item for item in bounded_profile_views(bridge, row.node, 24)
                       if item.role == "button" and "visible" in item.states and "defunct" not in item.states],
                      "PROFILE_INDEX_ROW_BUTTON") for row in rows]
    for item in buttons:
        guard(item)
    return nodes, buttons


def profile_index_match(bridge, listing, expected, guard):
    _, buttons = profile_index_buttons(bridge, listing, 2, guard)
    match = profile_scope_index([labels_in(bridge, item.node, limit=24) for item in buttons],
                                (expected["title"], expected["format"], expected["codec"]))
    require(match is not None, "The exact saved variant row was not found")
    return buttons[match]


def checkbox_action(actions, checked):
    verb = "check" if checked else "uncheck"
    require(tuple(actions) == (verb,), "The checkbox does not expose one action in the required direction")
    return verb


def voice_typeahead_key(roster, previous, target):
    require(tuple(roster) == VOICE_ROSTER and previous in VOICE_ROSTER and previous != target
            and target in VOICE_ROSTER[1:], "The exact voice roster, prior selection or destination differs")
    key = target[0].lower()
    require([option for option in roster if option.lower().startswith(key)] == [target],
            "The voice selection key does not identify one option")
    return key


def select_voice_option(bridge, control, previous, target, binding, guard, journal, mark_intent):
    from linux_first_use_accessible import NotReady, unique, walk
    from linux_installed_aac31 import wait_for

    candidates = []
    for item in walk(bridge, control.node):
        if "Selection" not in bridge.call(item.node.get_interfaces):
            continue
        rows = bridge.children(item.node)
        if len(rows) == len(VOICE_ROSTER) and tuple(bridge.call(row.get_name) for row in rows) == VOICE_ROSTER:
            candidates.append((item, rows))
    owner, rows = unique(candidates, "PRECISE_VOICE_TAKE_SELECTION")
    pid = binding["pid"]
    require(all(bridge.owner_pid(row) == pid for row in rows), "The voice roster owner differs")
    selection = bridge.api.Selection

    def read_selected():
        guard(owner)
        if bridge.call(selection.get_n_selected_children, owner.node) != 1:
            raise NotReady("VOICE_SELECTION_NOT_UNIQUE")
        selected = bridge.call(selection.get_selected_child, owner.node, 0)
        require(selected is not None and bridge.owner_pid(selected) == pid, "The selected voice owner differs")
        return bridge.call(selected.get_name)

    def focused():
        guard(control)
        current = bridge.refresh_view(control.node)
        require((current.role, current.name) == ("combo box", "Voice take")
                and {"visible", "enabled", "sensitive"} <= current.states
                and "defunct" not in current.states
                and read_x11_focus() == int(binding["window"], 16)
                and bridge.call(control.node.get_state_set).contains(bridge.api.StateType.FOCUSED),
                "The exact voice control is no longer focused")

    bind_keyboard_focus(binding, lambda: guard(control), journal, "voice-selection")
    require(bridge.focus_title(control.node), "The exact voice control could not be focused")
    focused()
    actual = read_selected()
    require(actual == previous, "The voice selection does not match its exact prior value")
    current_rows = bridge.children(owner.node)
    require(current_rows == rows, "The voice roster changed before selecting")
    key = voice_typeahead_key([bridge.call(row.get_name) for row in current_rows], actual, target)
    focused()
    mark_intent()
    # A user-driven type-ahead key dispatches the select's change event.
    subprocess.run(["xdotool", "key", "--clearmodifiers", key], check=True, timeout=3)

    def observed():
        focused()
        if read_selected() != target:
            raise NotReady("EXACT_VOICE_SELECTION_NOT_OBSERVED")
        focused()

    wait_for(bridge, observed, seconds=4)


def sidecar_profile_views(bridge, owner, *, max_nodes, max_depth):
    panel_key = ("section", "Delivery profiles")
    scopes = (
        ("list", "Delivery profile index"),
        ("section", "Output profile draft review"),
        ("section", "Caption sidecar export"),
    )
    # These named subtrees in the admitted App/DeliveryProfiles cannot own
    # any of the required scopes. Unknown branches remain strict.
    outside_panel = {
        ("section", "OTIO owner cut review"),
        ("section", "HyperFrames editable source"),
        ("section", "Portable project"),
    }
    outside_scopes = {("section", name) for name in (
        "Retained output profile drafts", "Output profile settings", "Variant content",
        "Narrative cut continuity review", "Delivery variant impact comparison",
        "Propagate saved delivery setting", "Localized text", "Delivery text overrides",
        "Native MLT dissolve intent", "Native Motion Canvas production",
        "Canonical audiovisual mastering", "Verified native MP4 delivery",
        "Verify portable MP4 integrity", "OpenTimelineIO export",
    )}
    visited = 0

    def read(root, targets=None, excluded=()):
        pending, found = [(root, 0)], []
        nonlocal visited
        while pending:
            node, depth = pending.pop()
            require(depth <= max_depth and visited < max_nodes, "Sidecar scope exceeded its tree budget")
            visited += 1
            item = bridge.view(node)
            key = (item.role, item.name)
            if "defunct" in item.states or key in excluded:
                continue
            if targets is None or key in targets:
                found.append(item)
                if targets is not None:
                    continue
            children = bridge.children(node)
            require(visited + len(pending) + len(children) <= max_nodes, "Sidecar scope exceeded its tree budget")
            pending.extend((child, depth + 1) for child in reversed(children))
        return found

    panel = exact_profile_view(read(owner, {panel_key}, outside_panel), panel_key[1], role=panel_key[0])
    headers = read(panel.node, scopes, outside_scopes)
    required = [exact_profile_view(headers, name, role=role) for role, name in scopes]
    return [panel, *(item for header in required for item in read(header.node))]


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

    def guard_control(item, scope=None):
        same_window(bridge, binding, item)
        require(scope is None or within_profile(bridge, item.node, scope.node),
                "The profile control was detached from its admitted scope")

    def press(label, step, control=None, scope=None):
        def ready():
            item = control if control is not None else exact(bridge, binding, label, button=True)
            item = bridge.refresh_view(item.node)
            if scope is not None:
                guard_control(item, scope)
            require(item.name == label and item.role == "button"
                    and "visible" in item.states and "defunct" not in item.states,
                    "The exact installed button changed before dispatch")
            if not {"enabled", "sensitive"} <= item.states:
                raise ui.NotReady("THE_EXACT_BUTTON_IS_NOT_READY")
            return item
        invoke(bridge, binding, wait_for(bridge, ready, seconds=9), journal, step)

    def fill(label, value, control=None, scope=None):
        require(value.isascii() and 0 < len(value) <= 192, "Unadmitted fixture input")
        item = view(label) if control is None else bridge.refresh_view(control.node)
        item = bring_into_view(bridge, binding, item)
        if scope is not None:
            guard_control(item, scope)
            require(item.name == label, "The exact editor name changed")
        require(item.role in {"entry", "text"}
                and {"editable", "enabled", "sensitive"} <= item.states
                and "Text" in bridge.call(item.node.get_interfaces), "The exact editor is unavailable")
        key = FIELD_RECORD_KEYS[label]
        bind_keyboard_focus(binding, lambda: same_window(bridge, binding, item), journal, key)
        require(bridge.focus_title(item.node), "The exact editor could not be focused")

        def require_focus():
            guard_control(item, scope)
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

    def select_voice(name, control, scope):
        control = bring_into_view(bridge, binding, bridge.refresh_view(control.node))
        guard_control(control, scope)
        previous, target = VOICE_ROSTER[:2] if name == PARENT else VOICE_ROSTER[1:]
        def mark_intent():
            journal.put("voice-selection-intent", {
                "binding": binding, "take": name, "method": "typeahead", "automatic_retry": False,
            })
        select_voice_option(bridge, control, previous, target, binding,
                            lambda item: guard_control(item, scope), journal, mark_intent)
        journal.put("voice-selection-observed", {"binding": binding, "selected_once": True})

    def checkbox(labels, checked, step=None, *, views, scope, index=None):
        candidates = [item for item in views if item.name in labels and item.role == "check box"
                      and "visible" in item.states and "defunct" not in item.states
                      and within_profile(bridge, item.node, scope.node)]
        if index is None:
            item = ui.unique(candidates, "PRECISE_VARIANT_CHECKBOX")
        else:
            require(len(candidates) == 2, "The two authored scene checkboxes were not observed")
            item = candidates[index]
        item = bring_into_view(bridge, binding, item)
        current = bridge.refresh_view(item.node)
        guard_control(current, scope)
        require(current.name in labels and current.role == "check box"
                and {"visible", "enabled", "sensitive"} <= current.states,
                "The exact checkbox changed")
        state = bridge.call(current.node.get_state_set)
        if state.contains(Atspi.StateType.CHECKED) == checked:
            return
        require(step is not None, "Source timing was not locked at the initial save")
        verb = checkbox_action(bridge.actions(current.node), checked)
        journal.put(step + "-intent", {"binding": binding, "action": verb, "automatic_retry": False})
        require(bridge.invoke(current.node, 0) is True, "The checkbox was not acknowledged")
        journal.put(step + "-acknowledged", {"binding": binding, "action": verb})

        def observed():
            latest = bridge.refresh_view(current.node)
            guard_control(latest, scope)
            require(latest.name in labels and latest.role == "check box" and "defunct" not in latest.states,
                    "The checkbox changed during readback")
            if bridge.call(latest.node.get_state_set).contains(Atspi.StateType.CHECKED) != checked:
                raise ui.NotReady("EXACT_CHECKBOX_STATE_NOT_OBSERVED")

        wait_for(bridge, observed, seconds=3)
        journal.put(step + "-observed", {"binding": binding, "checked": checked})

    def timed_cue(start, end, text):
        fill("New transcript start", start)
        fill("New transcript end", end)
        fill("New transcript text", text)
        press("Add manual segment", "add-manual-segment")

    def assert_locked_conflict(review, draft, panel):
        guard_control(review, panel)
        guard_control(draft, panel)
        findings, messages = labels_in(bridge, review.node), labels_in(bridge, draft.node)
        require(any(REVIEW_CODE in text for text in findings)
                and any(FIT_CONFLICT in text for text in messages)
                and not any("SAVE UNCONFIRMED" in text for text in messages),
                "The exact retryable localized timing conflict was not observed")
        journal.put("locked-conflict-observed", {"binding": binding, "retryable_draft": True})

    def inspect_profile_diagnostic():
        require(isinstance(inputs, dict) and set(inputs) == {"profiles"}
                and isinstance(inputs["profiles"], list) and len(inputs["profiles"]) == 1,
                "The diagnostic needs the exact factory profile")
        roster = inputs["profiles"]
        report = {"binding": binding, "phase": "tree"}

        def matches(views, name, root=None):
            return [item for item in views if item.name == name and "visible" in item.states
                    and "defunct" not in item.states
                    and (root is None or within_profile(bridge, item.node, root.node))]

        try:
            snapshot = bridge.tree(binding)
            report["views"] = len(snapshot)
            panels = matches(snapshot, "Delivery profiles")
            report["panel_roles"] = [item.role for item in panels[:8]]
            report["panel_count"] = len(panels)
            if len(panels) != 1:
                return
            panel = panels[0]
            guard_control(panel)
            report["phase"] = "index"
            listings = matches(snapshot, "Delivery profile index", panel)
            report["index_count"] = len(listings)
            report["index_roles"] = [item.role for item in listings[:8]]
            if len(listings) == 1:
                listing = listings[0]
                guard_control(listing, panel)
                children = bridge.children(listing.node)
                require(len(children) <= 4, "Diagnostic profile index exceeds its row budget")
                rows = [bridge.view(node) for node in children]
                report["row_roles"] = [row.role for row in rows]
                button_counts, labels, pressed = [], [], []
                for row in rows:
                    guard_control(row, listing)
                    buttons = [item for item in bounded_profile_views(bridge, row.node, 24)
                               if item.role == "button" and "visible" in item.states
                               and "defunct" not in item.states]
                    button_counts.append(len(buttons))
                    if len(buttons) != 1:
                        labels.append(set())
                        pressed.append(False)
                        continue
                    current = bridge.refresh_view(buttons[0].node)
                    guard_control(current, row)
                    require(current.role == "button" and "defunct" not in current.states,
                            "Diagnostic card is no longer a live button")
                    labels.append(labels_in(bridge, current.node, limit=24))
                    pressed.append(bridge.call(current.node.get_state_set).contains(Atspi.StateType.PRESSED))
                report["row_button_counts"] = button_counts
                report["index_flags"] = profile_index_flags(labels, pressed, roster)

            report["phase"] = "heading"
            drafts = matches(snapshot, "Output profile draft review", panel)
            report["draft_count"] = len(drafts)
            if len(drafts) != 1:
                return
            draft = bridge.refresh_view(drafts[0].node)
            guard_control(draft, panel)
            report["draft_name_matches"] = draft.name == "Output profile draft review"
            report["draft_role"] = draft.role
            report["draft_defunct"] = "defunct" in draft.states
            if report["draft_defunct"]:
                return
            parent = bridge.call(draft.node.get_parent)
            require(parent is not None and within_profile(bridge, parent, panel.node),
                    "Diagnostic draft parent is outside the delivery panel")
            report["draft_parent_role"] = bridge.view(parent).role
            siblings = bridge.children(parent)
            report["draft_sibling_count"] = len(siblings)
            if siblings.count(draft.node) != 1:
                return
            index = siblings.index(draft.node)
            report["preceding"] = []
            for node in reversed(siblings[max(0, index - 4):index]):
                current = bridge.view(node)
                guard_control(current, panel)
                names, texts = profile_label_sources(bridge, node, limit=24)
                report["preceding"].append({"role": current.role,
                                            **profile_heading_flags(names, texts, roster[0])})
            report["phase"] = "finished"
        finally:
            journal.put("profile-diagnostic-observed", report)


    def profile_stage():
        require(isinstance(inputs, dict) and set(inputs) == {"profiles", "selected_id"}
                and isinstance(inputs["profiles"], list) and 1 <= len(inputs["profiles"]) <= 2,
                "The profile stage is missing its exact SQLite binding")
        roster, target_id = inputs["profiles"], inputs["selected_id"]
        profile = next((candidate for candidate in roster if candidate["id"] == target_id), None)
        require(profile is not None, "The exact target is outside the durable profile roster")
        if stage == "reopen":
            require(profile["title"] == "Square localized cut", "The saved variant binding differs")
            press("Deliver", "open-deliver")
        if stage == "sidecar":
            bridge.pump()
            owner = ui.unique([app for app in bridge.applications() if bridge.pid(app) == binding["pid"]],
                              "SIDECAR_APPLICATION")
            snapshot = sidecar_profile_views(bridge, owner, max_nodes=ui.MAX_NODES, max_depth=ui.MAX_DEPTH)
        else:
            snapshot = bridge.tree(binding)
        panel = exact_profile_view(snapshot, "Delivery profiles", role="section")
        guard_control(panel)
        journal.put("profile-tree-observed", {"binding": binding, "views": len(snapshot)})

        def control(label, scope=panel, role=None):
            return exact_profile_view(snapshot, label,
                                      lambda node: within_profile(bridge, node, scope.node), role)

        draft = control("Output profile draft review", role="section")
        listing = control("Delivery profile index", role="list")
        guard_control(listing, panel)
        row_nodes, buttons = profile_index_buttons(bridge, listing, len(roster),
                                                   lambda item: guard_control(item, listing))

        def current_profile(*, require_pressed=True, pending=False):
            guard_control(panel)
            guard_control(listing, panel)
            visible_draft = bridge.refresh_view(draft.node)
            guard_control(visible_draft, panel)
            require((visible_draft.name, visible_draft.role) == ("Output profile draft review", "section")
                    and "defunct" not in visible_draft.states, "The bound profile editor is no longer current")
            require(bridge.children(listing.node) == row_nodes, "The admitted profile rows changed")
            labels, pressed = [], []
            for row, button in zip(row_nodes, buttons, strict=True):
                current = bridge.refresh_view(button.node)
                guard_control(current, listing)
                require(current.role == "button" and "visible" in current.states
                        and "defunct" not in current.states and within_profile(bridge, current.node, row),
                        "The exact profile button no longer belongs to its row")
                if any(profile_matching_indices([{current.name}], (item["title"], item["format"], item["codec"]))
                       for item in roster):
                    labels.append({current.name})
                else:
                    labels.append(labels_in(bridge, current.node, limit=24))
                pressed.append(bridge.call(current.node.get_state_set).contains(Atspi.StateType.PRESSED))
            enforce_pressed = require_pressed and not pending
            index = selected_profile_index(labels, roster, target_id, pressed if enforce_pressed else None)
            if pending and pressed != [i == index for i in range(len(buttons))]:
                raise ui.NotReady("EXACT_PROFILE_SELECTION_NOT_CURRENT")
            return buttons[index]

        def verify_editor():
            current_profile()

        if stage == "reopen":
            row = current_profile(require_pressed=False)
            invoke(bridge, binding, row, journal, "select-saved-variant")
            wait_for(bridge, lambda: current_profile(pending=True), seconds=4)
            journal.put("cold-variant-observed", {"binding": binding, "profile_id": target_id})
            return

        verify_editor()
        journal.put("profile-selection-observed", {"binding": binding, "profile_id": target_id,
                                                   "roster_size": len(roster)})
        if stage == "derive":
            press("Derive selected", "derive-one-profile", control("Derive selected", role="button"), panel)
            return
        if stage == "sidecar":
            captions = control("Caption sidecar export", role="section")
            guard_control(captions, panel)
            fill("Destination · absolute path", str(fixture_dir / "localized-square.vtt"),
                 control("Destination · absolute path", captions, "entry"), captions)
            verify_editor()
            press("Export sidecar", "export-exact-localized-sidecar",
                  control("Export sidecar", captions, "button"), captions)
            return

        settings = control("Output profile settings")
        save = control("Save profile", settings, "button")

        def edit(label, value):
            verify_editor()
            fill(label, value, control(label, settings, "entry"), settings)

        lock_labels = {"Lock source timing"}
        if stage == "parent-profile":
            captions = control("Caption sidecar export", role="section")
            edit("Language / locale", "en-US")
            verify_editor()
            select_voice(PARENT, control("Voice take", settings, "combo box"), settings)
            verify_editor()
            checkbox({"Sidecar"}, True, "enable-sidecar", views=snapshot, scope=captions)
            verify_editor()
            press("Save profile", "save-parent-profile", save, settings)
        elif stage == "locked-save":
            content = control("Variant content", role="section")
            review = control("Narrative cut continuity review", role="section")
            edit("Profile name", "Square localized cut")
            edit("Width", "1080")
            edit("Height", "1080")
            edit("Language / locale", "es-MX")
            verify_editor()
            select_voice(LOCALE, control("Voice take", settings, "combo box"), settings)
            verify_editor()
            press("Customize cut", "customize-cut", control("Customize cut", content, "button"), content)
            verify_editor()
            checkbox({"Include"}, False, "omit-settle", views=snapshot, scope=content, index=1)
            checkbox(lock_labels, True, views=snapshot, scope=settings)
            verify_editor()
            press("Save profile", "request-locked-localized-save", save, settings)
            verify_editor()
            assert_locked_conflict(review, draft, panel)
        elif stage == "unlocked-save":
            checkbox(lock_labels, False, "explicitly-unlock-source-timing", views=snapshot, scope=settings)
            verify_editor()
            press("Save profile", "save-unlocked-localized-variant", save, settings)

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
        elif stage == "profile-diagnostic":
            inspect_profile_diagnostic()
        elif stage in {"parent-profile", "derive", "locked-save", "unlocked-save", "sidecar", "reopen"}:
            profile_stage()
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
    hashes = {} if args.profile_diagnostic else {
        "parent_voice": write_wav(fixture_dir / "parent.wav", 6),
        "locale_voice": write_wav(fixture_dir / "locale.wav", 12),
    }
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
        if args.profile_diagnostic:
            require(len(original["document"]["deliverables"]) == 1,
                    "The delivery diagnostic needs an unmodified factory profile list")
            first["factory"] = original
            step("deliver", binding)
            step("profile-diagnostic", binding, {"profiles": [saved_profile_binding(original, 0)]})
            require(sqlite_state(database) == first["factory"], "The delivery diagnostic changed the SQLite store")
            return True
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
        step("parent-profile", binding, profile_stage_binding(original, 0))
        parent = wait_revision(database, original, "upsert_deliverable")
        step("derive", binding, profile_stage_binding(parent, 0))
        before = wait_revision(database, parent, "upsert_deliverable")
        variant = profile_stage_binding(before, 1)
        step("locked-save", binding, variant)
        blocked = sqlite_state(database)
        require(blocked == before, "The locked save mutated the project")
        step("unlocked-save", binding, variant)
        saved = wait_revision(database, before, "upsert_deliverable")
        state["persistence"] = verify_variant_persistence(before, blocked, saved, hashes)
        step("sidecar", binding, profile_stage_binding(saved, 1))
        deadline = time.monotonic() + 12
        vtt = fixture_dir / "localized-square.vtt"
        while not vtt.is_file():
            require(time.monotonic() < deadline, "The one permitted sidecar was not observed")
            time.sleep(0.15)
        require(not vtt.is_symlink() and vtt.stat().st_size <= 1024, "The installed sidecar is outside bounds")
        require(sqlite_state(database) == saved, "Exporting the sidecar changed the saved project")
        first.update(saved=saved, vtt=vtt.read_bytes())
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
        step("reopen", binding, profile_stage_binding(first["saved"], 1))
        return True

    try:
        state["first_launch"] = run_probe(args.app_run, profile, seconds=120 if args.profile_diagnostic else 330,
                                           ready_check=first_ready)
        if args.profile_diagnostic:
            require(state["first_launch"]["status"] == "WINDOW_OBSERVED"
                    and sqlite_state(cold._safe_database(profile / "data")) == first["factory"]
                    and not list(fixture_dir.iterdir()),
                    "The diagnostic did not preserve the factory project and empty fixtures")
            require(file_sha(args.binary) == BINARY_SHA and file_sha(args.app_run) == APP_RUN_SHA
                    and admit_checkout(args.candidate_checkout, SOURCE) == cohort,
                    "The installed source or executable changed during diagnosis")
            state.update(status="PROFILE_DIAGNOSTIC_OBSERVED", profile_unchanged=True)
            return
        require(state["first_launch"]["status"] == "WINDOW_OBSERVED"
                and sqlite_state(cold._safe_database(profile / "data")) == first["saved"],
                "Terminating the first window did not preserve its exact save")
        shutil.copyfile(profile / "app-run.log", evidence / "app-run-first.original.log")
        state["cold_launch"] = run_probe(args.app_run, profile, seconds=38, ready_check=second_ready)
        require(state["cold_launch"]["status"] == "WINDOW_OBSERVED", "The exact reopened window was not observed")
        reopened = sqlite_state(cold._safe_database(profile / "data"))
        state["readback"] = verify_variant_output(first["saved"], reopened, first["vtt"], state["persistence"])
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
    parser.add_argument("--profile-diagnostic", action="store_true")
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
