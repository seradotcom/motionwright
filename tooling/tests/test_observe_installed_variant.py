import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import types
import unittest
from unittest.mock import MagicMock, Mock, patch
import wave

from tooling import observe_installed_variant as observer


class InstalledVariantObserverTests(unittest.TestCase):
    def test_voice_fixture_has_exact_pcm_clock_and_exclusive_path(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            paths = [root / "parent.wav", root / "locale.wav"]
            hashes = [observer.write_wav(path, seconds) for path, seconds in zip(paths, (6, 12), strict=True)]
            for path, seconds, digest in zip(paths, (6, 12), hashes, strict=True):
                with wave.open(str(path), "rb") as wav:
                    self.assertEqual((wav.getframerate(), wav.getnchannels(), wav.getsampwidth(),
                                      wav.getnframes()), (48_000, 2, 2, 48_000 * seconds))
                self.assertEqual(digest, hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertNotEqual(hashes[0], hashes[1])
            with self.assertRaises(FileExistsError):
                observer.write_wav(paths[0], 6)
            with self.assertRaisesRegex(ValueError, "clock is not admitted"):
                observer.write_wav(root / "foreign.wav", 7)
            self.assertFalse((root / "foreign.wav").exists())

    def test_admission_refuses_another_attempt_or_owner_connection(self):
        with tempfile.TemporaryDirectory() as directory:
            env = {"RUNNER_TEMP": directory, "GITHUB_ACTIONS": "true",
                   "RUNNER_ENVIRONMENT": "github-hosted", "GITHUB_RUN_ATTEMPT": "1"}
            with patch.object(observer.sys, "platform", "linux"), patch.dict(os.environ, env, clear=True):
                self.assertEqual(observer.admitted_runner(), Path(directory).resolve())
                with patch.dict(os.environ, {"GITHUB_RUN_ATTEMPT": "2"}):
                    with self.assertRaisesRegex(ValueError, "first isolated"):
                        observer.admitted_runner()
                with patch.dict(os.environ, {"MOTIONWRIGHT_SEMWRIGHT_CONNECTION": "foreign"}):
                    with self.assertRaisesRegex(ValueError, "first isolated"):
                        observer.admitted_runner()

    def test_rejects_foreign_executable_before_creating_scratch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            app_run = root / "AppRun"
            app_run.write_bytes(b"x" * 340)
            scratch = root / "disposable"
            with patch.object(observer, "admitted_runner", return_value=root):
                with self.assertRaisesRegex(ValueError, "not the exact admitted package"):
                    observer.verify_input(app_run, root / "foreign", scratch)
            self.assertFalse(scratch.exists())

    def test_pointer_root_focus_binds_only_the_observed_window_before_input(self):
        binding = {"window": "0x400001", "pid": 123}
        expected = int(binding["window"], 16)
        with patch.object(observer, "read_x11_focus", side_effect=[1, expected]) as read_focus, \
             patch.object(observer.subprocess, "run") as run:
            guard, journal = Mock(), Mock()
            observer.bind_keyboard_focus(binding, guard, journal, "voice-field")
            self.assertEqual(read_focus.call_count, 2)
            run.assert_called_once_with(
                ["xdotool", "windowfocus", "--sync", str(expected)], check=True, timeout=3,
            )
            self.assertEqual(guard.call_count, 2)
            self.assertEqual([call.args[0] for call in journal.put.call_args_list],
                             ["voice-field-focus-intent", "voice-field-focus-acknowledged"])

    def test_foreign_focus_cannot_be_changed(self):
        guard, journal = Mock(), Mock()
        with patch.object(observer, "read_x11_focus", return_value=12345), \
             patch.object(observer.subprocess, "run") as run:
            with self.assertRaisesRegex(ValueError, "foreign X11 window"):
                observer.bind_keyboard_focus({"window": "0x400001"}, guard, journal, "voice-field")
            run.assert_not_called()
            journal.put.assert_not_called()

    def test_pointer_root_must_be_replaced_by_exact_focus(self):
        guard, journal = Mock(), Mock()
        with patch.object(observer, "read_x11_focus", side_effect=[1, 1]), \
             patch.object(observer.subprocess, "run") as run:
            with self.assertRaisesRegex(ValueError, "focus was not established"):
                observer.bind_keyboard_focus({"window": "0x400001"}, guard, journal, "voice-field")
            self.assertEqual(run.call_count, 1)
            self.assertEqual([call.args[0] for call in journal.put.call_args_list],
                             ["voice-field-focus-intent"])

    def test_focus_receipts_pass_the_actual_disk_journal_name_gate(self):
        import importlib
        import sys

        with patch.object(sys, "path", [str(Path(observer.__file__).parent), *sys.path]):
            access = importlib.import_module("linux_first_use_accessible")
        journal = access.DiskJournal.__new__(access.DiskJournal)
        journal.fd = 42
        io = types.SimpleNamespace(
            open=Mock(return_value=43), fdopen=Mock(return_value=MagicMock()), fsync=Mock(),
            O_WRONLY=1, O_CREAT=2, O_EXCL=4, O_NOFOLLOW=8,
        )
        binding = {"window": "0x400001", "pid": 123}
        with patch.object(access, "os", io), patch.object(observer.subprocess, "run"), \
             patch.object(observer, "read_x11_focus", side_effect=[1, int(binding["window"], 16)]):
            observer.bind_keyboard_focus(binding, Mock(), journal, "voice-path")
            self.assertEqual([call.args[0] for call in io.open.call_args_list],
                             ["voice-path-focus-intent.json", "voice-path-focus-acknowledged.json"])
            for name in observer.FIELD_RECORD_KEYS.values():
                for event in ("intent", "returned", "readback"):
                    journal.put(name + "-input-" + event, {})
        self.assertEqual(len(set(observer.FIELD_RECORD_KEYS.values())), len(observer.FIELD_RECORD_KEYS))
        self.assertEqual(observer.FIELD_RECORD_KEYS["Destination · absolute path"], "sidecar-path")

    def test_delayed_full_text_requires_guarded_readback(self):
        expected = "/fixture/parent.wav"
        guard = Mock()
        read = Mock(side_effect=[expected[:8], expected])
        pump = Mock()
        with patch.object(observer.time, "monotonic", side_effect=[0, 1]), \
             patch.object(observer.time, "sleep"):
            result = observer.observe_keyboard_text(expected, guard, read, pump)
        self.assertEqual(result, {"immediate": "prefix", "observed": "exact", "reads": 2})
        self.assertEqual(guard.call_count, 3)
        self.assertEqual(read.call_count, 2)
        pump.assert_called_once_with()

    def test_exact_text_cannot_advance_after_focus_is_lost(self):
        expected = "/fixture/parent.wav"
        guard = Mock(side_effect=[None, ValueError("Focus changed")])
        read = Mock(return_value=expected)
        with self.assertRaisesRegex(ValueError, "Focus changed"):
            observer.observe_keyboard_text(expected, guard, read, Mock())
        read.assert_called_once_with()

    def test_invalid_text_readback_is_refused(self):
        with self.assertRaisesRegex(ValueError, "keyboard text readback is invalid"):
            observer.observe_keyboard_text("/fixture/parent.wav", Mock(), Mock(return_value=None), Mock())

    def test_saved_profile_identity_is_derived_from_an_exact_sqlite_slot(self):
        source = {"id": "12345678-2400-4000-8000-000000000001", "name": "Source profile",
                  "width": 640, "height": 360, "language": "en-US", "video_codec": "h264"}
        variant = {**source, "id": "abcdef12-2400-4000-8000-000000000002",
                   "name": "Square localized cut", "width": 1080, "height": 1080, "language": "es-MX"}
        state = {"document": {"deliverables": [source, variant]}}
        self.assertEqual(observer.saved_profile_binding(state, 1), {
            "id": variant["id"], "title": variant["name"], "format": "1080 × 1080 · ES-MX", "codec": "H.264",
        })
        colliding = {**variant, "id": "12345678-2400-4000-8000-000000000002"}
        with self.assertRaisesRegex(ValueError, "editor markers are not unique"):
            observer.saved_profile_binding({"document": {"deliverables": [source, colliding]}}, 1)

    def test_exact_profile_scope_refuses_foreign_duplicate_and_split_evidence(self):
        title, shape, codec = "Square localized cut", "1080 × 1080 · ES-MX", "H.264"
        expected = (title, shape, codec)
        scopes = [
            ["Square localized cut preview 1080 × 1080 · ES-MX H.264"],
            [title + shape + " " + codec],
        ]
        self.assertEqual(observer.profile_scope_index(scopes, expected), 1)
        self.assertIsNone(observer.profile_scope_index([[title], [shape, codec]], expected))
        self.assertIsNone(observer.profile_scope_index([[title, shape, "HEVC"]], expected))
        with self.assertRaisesRegex(ValueError, "Ambiguous observed profile"):
            observer.profile_scope_index([[title, shape, codec], [title + " " + shape + codec]], expected)
        marker = "profile:abcdef12"
        self.assertEqual(observer.profile_scope_index([[title, marker]], (title, marker)), 0)
        self.assertIsNone(observer.profile_scope_index([[title, "profile:12345678"]], (title, marker)))
        self.assertIsNone(observer.profile_scope_index([[title], [marker]], (title, marker)))

    def test_voice_selection_key_requires_the_complete_ordered_roster_and_previous_value(self):
        roster, parent, locale = observer.VOICE_ROSTER, observer.VOICE_ROSTER[1], observer.VOICE_ROSTER[2]
        self.assertEqual(observer.voice_typeahead_key(roster, roster[0], parent), "p")
        self.assertEqual(observer.voice_typeahead_key(roster, parent, locale), "l")
        for observed, current, target in (
            (roster[::-1], parent, locale),
            ((*roster, "Loud duplicate"), parent, locale),
            (roster, "Another take", locale),
            (roster, locale, locale),
            (roster, parent, roster[0]),
        ):
            with self.subTest(current=current, target=target):
                with self.assertRaises(ValueError):
                    observer.voice_typeahead_key(observed, current, target)

    def test_profile_control_requires_one_panel_and_excludes_a_foreign_homonym(self):
        def view(node, name):
            return types.SimpleNamespace(node=node, name=name, role="section", states={"visible"})

        panel = view("panel", "Delivery profiles")
        duplicate = view("duplicate", "Delivery profiles")
        with self.assertRaisesRegex(ValueError, "Expected one visible profile control"):
            observer.exact_profile_view([panel, duplicate], "Delivery profiles")
        wanted = view("wanted", "Output profile draft review")
        foreign = view("foreign", "Output profile draft review")
        inside = lambda node: node == wanted.node
        self.assertIs(observer.exact_profile_view([wanted, foreign], wanted.name, inside), wanted)
        with self.assertRaisesRegex(ValueError, "Expected one visible profile control"):
            observer.exact_profile_view([foreign], wanted.name, inside)

    def test_profile_ancestry_refuses_detached_and_cyclic_references(self):
        root, ancestor, leaf = (types.SimpleNamespace() for _ in range(3))
        root.get_parent = Mock(return_value=None)
        ancestor.get_parent = Mock(return_value=root)
        leaf.get_parent = Mock(return_value=ancestor)
        bridge = types.SimpleNamespace(call=lambda operation: operation())
        self.assertTrue(observer.within_profile(bridge, leaf, root))
        ancestor.get_parent.return_value = None
        self.assertFalse(observer.within_profile(bridge, leaf, root))
        ancestor.get_parent.return_value = leaf
        with self.assertRaisesRegex(ValueError, "Profile control ancestry is cyclic"):
            observer.within_profile(bridge, leaf, root)

    def test_selected_profile_requires_a_bijective_roster_and_one_pressed_target(self):
        parent = {"id": "12345678-2400-4000-8000-000000000001", "title": "Source profile",
                  "format": "640 × 360 · EN-US", "codec": "H.264"}
        variant = {"id": "abcdef12-2400-4000-8000-000000000002", "title": "Square localized cut",
                   "format": "1080 × 1080 · ES-MX", "codec": "H.264"}
        roster = [parent, variant]
        rows = [[item["title"], item["format"], item["codec"]] for item in roster]
        self.assertEqual(observer.selected_profile_index(rows, roster, variant["id"], [False, True]), 1)
        self.assertEqual(observer.selected_profile_index(rows[::-1], roster, variant["id"], [True, False]), 0)
        self.assertEqual(observer.selected_profile_index(rows[:1], roster[:1], parent["id"], [True]), 0)
        cases = (
            ([rows[0], rows[0]], roster, variant["id"], [False, True]),
            (rows, [parent, {**parent, "id": variant["id"]}], variant["id"], [False, True]),
            (rows, roster, "foreign", [False, True]),
            (rows, roster, variant["id"], [True, True]),
            (rows, roster, variant["id"], [True, False]),
            (rows, roster, variant["id"], [False, False]),
            ([rows[0] + [rows[1][0]], rows[1][1:]], roster, variant["id"], [False, True]),
        )
        for observed, durable, target, pressed in cases:
            with self.subTest(observed=observed, target=target, pressed=pressed):
                with self.assertRaises(ValueError):
                    observer.selected_profile_index(observed, durable, target, pressed)

    def test_profile_diagnostic_reports_distinct_label_and_selected_row_flags(self):
        saved = {"id": "abcdef12-2400-4000-8000-000000000002",
                 "title": "Square localized cut", "format": "1080 × 1080 · ES-MX", "codec": "H.264"}
        flags = observer.profile_heading_flags({saved["title"]}, {"profile:abcdef12"}, saved)
        self.assertEqual(flags, {"title_name": True, "title_text": False, "prefix_name": False,
                                 "prefix_text": True, "paired": True})
        self.assertFalse(observer.profile_heading_flags({saved["title"]}, {"profile:12345678"}, saved)["paired"])
        row = [saved["title"], saved["format"], saved["codec"]]
        self.assertTrue(observer.profile_index_flags([row], [True], [saved])["factory_selection"])
        self.assertFalse(observer.profile_index_flags([row], [False], [saved])["factory_selection"])
        duplicate = observer.profile_index_flags([row, row], [True, False], [saved])
        self.assertEqual(duplicate["exact_matches"], [2])
        self.assertFalse(duplicate["factory_selection"])
        split = observer.profile_index_flags([[row[0]], row[1:]], [True, False], [saved])
        self.assertEqual(split["exact_matches"], [0])
        self.assertFalse(split["factory_selection"])

    def test_profile_diagnostic_refuses_oversized_subtree_before_reading_any_children(self):
        root = types.SimpleNamespace(get_child_count=Mock(return_value=25), get_child_at_index=Mock())
        bridge = types.SimpleNamespace(call=lambda operation, *args: operation(*args),
                                       view=lambda node: types.SimpleNamespace(node=node, states=set()))
        with self.assertRaisesRegex(ValueError, "Profile label scope exceeded its budget"):
            observer.bounded_profile_views(bridge, root, 24)
        root.get_child_at_index.assert_not_called()

    def test_checkbox_accepts_only_the_unique_verb_for_the_requested_direction(self):
        self.assertEqual(observer.checkbox_action(["check"], True), "check")
        self.assertEqual(observer.checkbox_action(["uncheck"], False), "uncheck")
        for actions, checked in (
            (["uncheck"], True), (["check"], False), (["press"], True),
            (["check", "uncheck"], True), (["check", "check"], True), ([], False),
        ):
            with self.subTest(actions=actions, checked=checked):
                with self.assertRaisesRegex(ValueError, "direction"):
                    observer.checkbox_action(actions, checked)

    def test_sidecar_scopes_prune_only_exact_unrelated_branches(self):
        class Incomplete(RuntimeError):
            pass

        views = {
            "app": ("application", "Motionwright"),
            "outer": ("section", "OTIO owner cut review"),
            "panel": ("section", "Delivery profiles"),
            "editor": ("section", ""),
            "index": ("list", "Delivery profile index"),
            "draft": ("section", "Output profile draft review"),
            "other": ("section", "Native Motion Canvas production"),
            "propagate": ("section", "Propagate saved delivery setting"),
            "captions": ("section", "Caption sidecar export"),
            "path": ("entry", "Destination · absolute path"),
            "export": ("button", "Export sidecar"),
        }
        children = {
            "app": ["outer", "panel"], "outer": [None],
            "panel": ["index", "editor"], "editor": ["draft", "other", "propagate", "captions"],
            "other": [None], "propagate": [None], "captions": ["path", "export"],
        }

        def read_children(node):
            nodes = children.get(node, [])
            if None in nodes:
                raise Incomplete("ACCESSIBLE_TREE_INCOMPLETE")
            return nodes

        bridge = types.SimpleNamespace(
            view=lambda node: types.SimpleNamespace(node=node, role=views[node][0],
                                                    name=views[node][1], states={"visible"}),
            children=Mock(side_effect=read_children),
        )

        def read():
            return observer.sidecar_profile_views(bridge, "app", max_nodes=32, max_depth=12)

        output = read()
        self.assertEqual({item.node for item in output}, {"panel", "index", "draft", "captions", "path", "export"})
        visited = [call.args[0] for call in bridge.children.call_args_list]
        self.assertTrue({"outer", "other", "propagate"}.isdisjoint(visited))
        with self.assertRaisesRegex(ValueError, "tree budget"):
            observer.sidecar_profile_views(bridge, "app", max_nodes=8, max_depth=12)

        for node in ("index", "draft", "captions"):
            with self.subTest(scope=node):
                original = children.get(node, [])
                children[node] = [*original, None]
                with self.assertRaisesRegex(Incomplete, "ACCESSIBLE_TREE_INCOMPLETE"):
                    read()
                children[node] = original

        views["other"] = ("button", "Native Motion Canvas production")
        with self.assertRaisesRegex(Incomplete, "ACCESSIBLE_TREE_INCOMPLETE"):
            read()
        views["other"] = ("section", "Native Motion Canvas production")

        for node, alias in (("panel", "app"), ("draft", "editor"), ("captions", "editor")):
            with self.subTest(duplicate=node):
                children[alias].append(node)
                with self.assertRaisesRegex(ValueError, "Expected one visible profile control"):
                    read()
                children[alias].pop()

    def test_cli_has_one_closed_synthetic_stage_roster(self):
        self.assertEqual(len(observer.STAGES), len(set(observer.STAGES)))
        self.assertEqual(observer.STAGES[-5:],
                         ("locked-save", "unlocked-save", "sidecar", "reopen", "profile-diagnostic"))
        completed = subprocess.run(
            [observer.sys.executable, "-B", str(Path(observer.__file__)), "--worker", "render"],
            capture_output=True, text=True, check=False, timeout=7,
        )
        self.assertEqual(completed.returncode, 2)
        self.assertIn("invalid choice", completed.stderr)


if __name__ == "__main__":
    unittest.main()
