from __future__ import annotations

import base64
from contextlib import ExitStack
from hashlib import sha256
from importlib import import_module
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tarfile
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import linux_installed_aac31 as installed
import linux_installed_aac31_readback as readback
from linux_hybrid_original_receipt import Master, Source, original_master
from linux_hybrid_playback_frames import PlaybackFrame, marker, observe_playback


def frame(scene):
    pixels = bytearray(160 * 90 * 3)
    if scene:
        center, color = (40, b"\xff\x00\x00") if scene == "motion-canvas" else (70, b"\x00\xff\x00")
        for y in range(30, 50):
            for x in range(center - 7, center + 7):
                offset = (y * 160 + x) * 3
                pixels[offset:offset + 3] = color
    return PlaybackFrame(160, 90, 480, 3, bytes(pixels))


class InstalledAAC31ProofTests(unittest.TestCase):

    def test_retained_report_keeps_producer_identity_after_capturing_both_launch_logs(self):
        with tempfile.TemporaryDirectory() as folder, ExitStack() as mocked:
            root = Path(folder).resolve()
            evidence, profile = root / "evidence", root / "profile"
            evidence.mkdir()
            profile.mkdir()
            master = Master("original-id", "original-request", "2" * 64, root / "original.mp4", 80)
            source = {"project": "project", "generation": "generation", "revision": 11, "deliverable": "profile"}
            lock = json.loads((Path(installed.__file__).resolve().parents[1] / "SOURCE_LOCK.json")
                              .read_text(encoding="utf-8"))
            request = {
                "source": source, "evidence": str(evidence), "profile": str(profile),
                "database": str(profile / "data/studio.sqlite3"), "output": str(root),
                "binary": str(root / "desktop"), "app_run": str(root / "AppRun"), "seconds": 120,
                "source_sha": "a" * 40, "semwright_sha": lock["dependencies"]["semwright"]["revision"],
                "retained_master": {"render_run_id": "12345", "receipt_id": master.id,
                                    "sha256": master.sha256, "bytes": master.size},
                "wave": str(root / "source.wav"), "wave_sha256": "4" * 64,
                "ffprobe": str(root / "ffprobe"), "ffprobe_sha256": "5" * 64,
                "ffmpeg": str(root / "ffmpeg"), "ffmpeg_sha256": "6" * 64,
            }
            phases = []

            def launch(_app_run, scratch, *, seconds, window_interaction, owner_connection):
                (scratch / "app-run.log").write_text(f"window {len(phases) + 1}", encoding="utf-8")
                self.assertTrue(window_interaction(scratch))

            def observe_window(_path, _evidence, phase, binding, *_unused, **_options):
                phases.append(phase)
                return {"master": {"id": master.id, "sha256": master.sha256}, "binding": binding}

            for key, value in {
                "admit_retained_master": master, "admitted_owner_connection": root / "owner.json",
                "rows": [("original dispatch",), ("original result",)], "original_master": master,
                "observe_clock": {"frame_count": 31},
                "executing_desktop": {"binary": "synthetic scope"}, "publish": None,
            }.items():
                mocked.enter_context(patch.object(installed, key, return_value=value))
            for key in ("supervise_own_processes", "owned_process_scope"):
                mocked.enter_context(patch.object(installed, key, side_effect=lambda *_: ExitStack()))
            mocked.enter_context(patch.object(installed, "_run_probe", side_effect=launch))
            mocked.enter_context(patch.object(installed, "observe_window", side_effect=observe_window))
            mocked.enter_context(patch.object(installed.ui, "x11_identity",
                                              side_effect=[{"pid": 1}, {"pid": 2}]))
            report = installed._observe_installed(
                root / "request.json", request, verify_retained_original=True,
                local_request_sha256="7" * 64,
            )
            self.assertEqual(report["retained_render_run_id"], "12345")
            self.assertEqual(report["render_dispatch_limit"], 0)
            self.assertEqual(phases, ["play-retained", "reopen"])
            self.assertEqual((evidence / "play-retained-app-run.log").read_bytes(), b"window 1")
            self.assertEqual((evidence / "reopen-app-run.log").read_bytes(), b"window 2")
            installed.publish.assert_called_with(evidence / "installed-aac31.json", report)

    def test_local_readback_binds_the_complete_request_before_observation(self):
        run_local = getattr(installed, "run_local_readback", None)
        self.assertIsNotNone(run_local, "explicit local readback entry point is missing")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder).resolve() / "request.json"
            request = {"retained_master": {"render_run_id": "123"}, "connection": "/owner/connection.json"}
            raw = json.dumps(request).encode()
            path.write_bytes(raw)
            digest = sha256(raw).hexdigest()
            with (patch.object(installed.sys, "platform", "linux"), patch.dict(os.environ, {}, clear=True),
                  patch.object(installed, "_observe_installed", return_value={"readback": True}) as observe):
                self.assertEqual(run_local(path, request_sha256=digest), {"readback": True})
                self.assertTrue(observe.call_args.kwargs["verify_retained_original"])
                self.assertEqual(observe.call_args.kwargs["local_request_sha256"], digest)
                self.assertEqual(observe.call_args.args[:2], (path, request))
                observe.reset_mock()
                with self.assertRaisesRegex(ValueError, "local AAC31 request digest differs"):
                    run_local(path, request_sha256="0" * 64)
                with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
                    with self.assertRaisesRegex(ValueError, "local Linux"):
                        run_local(path, request_sha256=digest)
                path.write_bytes(b"{}")
                with self.assertRaisesRegex(ValueError, "retained AAC31"):
                    run_local(path, request_sha256=sha256(b"{}").hexdigest())
                observe.assert_not_called()

    def test_local_readback_does_not_admit_the_actions_entry_point(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder).resolve() / "request.json"
            source_sha = "a" * 40
            path.write_bytes(json.dumps({"source_sha": source_sha}).encode())
            with (patch.object(installed.sys, "platform", "linux"),
                  patch.dict(os.environ, {}, clear=True),
                  patch.object(installed, "_observe_installed", return_value={"actions": True}) as observe):
                with self.assertRaisesRegex(ValueError, "original Linux Actions execution"):
                    installed.run_installed(path, verify_retained_original=True)
                observe.assert_not_called()
                with patch.dict(os.environ, {
                    "GITHUB_ACTIONS": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
                    "GITHUB_RUN_ATTEMPT": "1", "GITHUB_SHA": source_sha,
                }):
                    self.assertEqual(installed.run_installed(path, verify_retained_original=True), {"actions": True})
                self.assertNotIn("local_request_sha256", observe.call_args.kwargs)

    def test_local_phase_selection_cannot_dispatch_or_inspect_delivery(self):
        binding = {"pid": 9001, "window": "0x42", "start_time": "100"}
        digest = "a" * 64
        arguments = (binding, time.monotonic() + 90, Mock(), Mock(), Mock())
        with patch.object(installed, "observe_stage", return_value={}) as stage:
            for phase in ("play-retained", "reopen"):
                installed.observe_window(Path("request"), Path("evidence"), phase, *arguments,
                                         local_request_sha256=digest)
            self.assertEqual([c.args[2] for c in stage.call_args_list], [
                "open-project-play-retained", "navigate-play-retained",
                "find-saved-play-retained", "play-retained",
                "open-project-reopen", "navigate-reopen", "find-saved-reopen", "reopen",
            ])
            self.assertTrue(all(c.kwargs["local_request_sha256"] == digest for c in stage.call_args_list))
            stage.reset_mock()
            for phase, inspect in (("render", False), ("reopen", True), ("find-saved-reopen", False)):
                with self.assertRaisesRegex(ValueError, "local AAC31 phase"):
                    installed.observe_window(Path("request"), Path("evidence"), phase, *arguments,
                                             inspect_delivery=inspect, local_request_sha256=digest)
            stage.assert_not_called()

    def test_local_worker_checks_digest_and_phase_before_any_ui(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder).resolve() / "request.json"
            request = {"retained_master": {"render_run_id": "123"}, "connection": "/owner/connection.json"}
            raw = json.dumps(request).encode()
            path.write_bytes(raw)
            args = ["aac31", "--request", str(path), "--binding", "{}", "--seconds", "30",
                    "--local-readback-request-sha256", sha256(raw).hexdigest()]
            with (patch.object(installed.sys, "platform", "linux"), patch.dict(os.environ, {}, clear=True),
                  patch.object(installed, "worker", return_value={}) as worker):
                for phase in ("create", "render", "check-source", "inspect-delivery", "navigate-render"):
                    with patch.object(sys, "argv", args + ["--worker", phase]):
                        with self.assertRaisesRegex(ValueError, "local AAC31 phase"):
                            installed.main()
                worker.assert_not_called()
                for phase in ("find-saved-reopen", "reopen"):
                    with patch.object(sys, "argv", args + ["--worker", phase]), patch("builtins.print"):
                        installed.main()
                    worker.assert_called_once_with(request, phase, {}, 30)
                    worker.reset_mock()
                path.write_bytes(raw + b" ")
                with patch.object(sys, "argv", args + ["--worker", "reopen"]):
                    with self.assertRaisesRegex(ValueError, "local AAC31 request digest differs"):
                        installed.main()
                worker.assert_not_called()

    def test_readback_admits_only_the_current_package_or_the_exact_retained_origin(self):
        # Exercise source admission on Windows as well as Linux. No resource
        # limits, runner calls, CLI processes or installed binary are invoked.
        with patch.dict(sys.modules, {"resource": Mock()}):
            ci = import_module("linux_installed_aac31_ci")
        with tempfile.TemporaryDirectory() as folder, ExitStack() as setup:
            runner = Path(folder).resolve()
            bundle = runner / "aac31-candidate"
            bundle.mkdir()
            (bundle / "Motionwright.AppImage").write_bytes(b"packaged identity fixture")
            (bundle / "linux-candidate.json").write_bytes(b"{}")
            source_sha, run_id = "a" * 40, "124"
            env = {
                "GITHUB_SHA": source_sha, "GITHUB_RUN_ID": run_id, "RUNNER_OS": "Linux",
                "GITHUB_ACTIONS": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
                "GITHUB_RUN_ATTEMPT": "1", "GITHUB_JOB": "linux-installed-aac31",
                "GITHUB_REPOSITORY": "seradotcom/motionwright",
                "GITHUB_REF": "refs/heads/integrate/phase1-final-composition-20261027",
                "DISPLAY": ":1", "DBUS_SESSION_BUS_ADDRESS": "test-only",
                "RUNNER_TEMP": str(runner),
            }
            setup.enter_context(patch.dict(ci.os.environ, env, clear=True))
            setup.enter_context(patch.object(ci.sys, "platform", "linux"))
            setup.enter_context(patch.object(ci.shutil, "which", return_value="/usr/bin/bwrap"))
            setup.enter_context(patch.object(ci.shutil, "disk_usage",
                                             return_value=SimpleNamespace(free=2**34)))
            setup.enter_context(patch.object(ci.native, "HYBRID", True))
            exact = setup.enter_context(patch.object(ci.native, "exact_inputs"))
            locked = setup.enter_context(patch.object(ci.installed, "source_inputs",
                                                     return_value={"checkout": source_sha}))
            args, inputs = ci.admit_candidate(bundle, None, readback_only=True)
            self.assertEqual(inputs["candidate_origin"], {"source_sha": source_sha, "run_id": run_id})
            self.assertEqual(inputs["source"], {"checkout": source_sha})
            self.assertEqual(args.candidate_receipt, bundle / "linux-candidate.json")
            locked.assert_called_once_with(args)
            exact.assert_not_called()
            other = runner / "unbound-package"
            other.mkdir()
            with self.assertRaisesRegex(ci.installed.ScenarioError, "AAC31_READBACK_CURRENT_PACKAGE_PATH"):
                ci.admit_candidate(other, None, readback_only=True)

            retained = runner / "aac31-retained-package.json"
            history = {"source_sha": "b" * 40, "run_id": "123", "render_step": "skipped"}
            retained.write_text(json.dumps(history), encoding="utf-8")
            changed = setup.enter_context(patch.object(ci.source, "git", return_value=b""))
            _, inputs = ci.admit_candidate(bundle, retained, readback_only=True)
            self.assertEqual(inputs["candidate_origin"], history)
            changed.return_value = b"apps/studio/src/App.tsx"
            with self.assertRaisesRegex(ci.installed.ScenarioError, "AAC31_RETAINED_PRODUCT_SOURCE_CHANGED"):
                ci.admit_candidate(bundle, retained, readback_only=True)
            exact.assert_not_called()
    def test_unpaired_readback_selectors_stop_before_recipient_and_package_admission(self):
        with patch.dict(sys.modules, {"resource": Mock()}):
            ci = import_module("linux_installed_aac31_ci")
        base = ["aac31", "--bundle", "candidate", "--sandbox-profile", "policy"]
        for flag, value in (("--retained-render-run", "123"), ("--restore-sha256", "a" * 64)):
            with self.subTest(flag=flag), patch.object(sys, "argv", base + [flag, value]), patch.object(
                ci, "verify_recipient",
            ) as recipient, patch.object(ci, "admit_candidate") as admit:
                with self.assertRaisesRegex(ci.installed.ScenarioError, "AAC31_OBSERVATION_INPUTS_INVALID"):
                    ci.main()
                recipient.assert_not_called()
                admit.assert_not_called()

    def test_navigation_and_source_check_close_before_the_only_create_worker(self):
        binding = {"pid": 9001, "window": "0x42", "start_time": "100"}
        report = {"phase": "render", "binding": binding}
        with patch.object(installed, "observe_stage", side_effect=[{}, {}, {}, {}, report]) as stage, patch.object(
            installed, "await_original", return_value=Mock(),
        ) as original:
            result = installed.observe_window(Path("request.json"), Path("evidence"), "render", binding,
                                             time.monotonic() + 300, Mock(), Mock(), Mock())
        self.assertEqual(result, report)
        self.assertEqual([call.args[2] for call in stage.call_args_list],
                         ["open-project-render", "navigate-render", "check-source", "create", "render"])
        self.assertEqual([call.kwargs.get("limit") for call in stage.call_args_list],
                         [25, 25, 30, 90, None])
        original.assert_called_once()

        with patch.object(installed, "observe_stage", side_effect=[{}, {}, TimeoutError("source observer hung")]) as stage:
            with self.assertRaises(TimeoutError):
                installed.observe_window(Path("request.json"), Path("evidence"), "render", binding,
                                         time.monotonic() + 300, Mock(), Mock(), Mock())
        self.assertEqual([call.args[2] for call in stage.call_args_list], ["open-project-render", "navigate-render", "check-source"])

        with patch.object(installed, "observe_stage", side_effect=[{}, {}, report]) as stage:
            result = installed.observe_window(Path("request.json"), Path("evidence"), "render", binding,
                                             time.monotonic() + 75, Mock(), Mock(), Mock(),
                                             inspect_delivery=True)
        self.assertEqual(result, report)
        self.assertEqual([call.args[2] for call in stage.call_args_list], ["open-project-render", "navigate-render", "inspect-delivery"])

        with tempfile.TemporaryDirectory() as folder, patch.object(
            installed, "observe_stage", side_effect=[{}, TimeoutError("transition stalled"), {}],
        ) as stage:
            with self.assertRaises(TimeoutError):
                installed.observe_window(Path("request.json"), Path(folder), "render", binding,
                                         time.monotonic() + 75, Mock(), Mock(), Mock(),
                                         inspect_delivery=True)
        self.assertEqual([call.args[2] for call in stage.call_args_list],
                         ["open-project-render", "navigate-render", "capture-window"])

    def test_retained_original_navigation_never_checks_or_dispatches_a_render(self):
        binding = {"pid": 9001, "window": "0x42", "start_time": "100"}
        with patch.object(installed, "observe_stage", return_value={"playback": ["played"]}) as stage, patch.object(
            installed, "await_original",
        ) as await_render:
            playback, reopened = installed.RETAINED_PHASES
            self.assertEqual((playback, reopened), ("play-retained", "reopen"))
            report = installed.observe_window(
                Path("request"), Path("evidence"), playback, binding, time.monotonic() + 90,
                Mock(), Mock(), Mock(),
            )
        self.assertEqual(report["playback"], ["played"])
        self.assertEqual([call.args[2] for call in stage.call_args_list],
                         ["open-project-play-retained", "navigate-play-retained",
                          "find-saved-play-retained", "play-retained"])
        await_render.assert_not_called()

    def test_retained_find_failure_stops_before_selection_without_retry(self):
        binding = {"pid": 9001, "window": "0x42", "start_time": "100"}
        with patch.object(installed, "observe_stage", side_effect=[{}, {}, TimeoutError("Find stalled")]) as stage:
            with self.assertRaisesRegex(TimeoutError, "Find stalled"):
                installed.observe_window(Path("request"), Path("evidence"), "reopen", binding,
                                         time.monotonic() + 90, Mock(), Mock(), Mock())
        self.assertEqual([call.args[2] for call in stage.call_args_list],
                         ["open-project-reopen", "navigate-reopen", "find-saved-reopen"])

    def test_retained_archive_checks_the_last_member_before_creating_the_namespace(self):
        stem = "mw-hybrid-" + "a" * 20
        cas = "fd12950f-8495-47fa-b6d7-d5698b852366"
        files = {name: name.encode() for name in sorted(readback.original_members(stem, cas))}
        manifest = {
            "schema": "motionwright.aac31.retained-original/1",
            "render_run_id": "123",
            "render_source_sha": "a" * 40,
            "render_seal_sha256": "b" * 64,
            "source": {},
            "project_title": "Phase 1 AAC 31-frame qualification fixture",
            "stem": stem,
            "cas": cas,
            "master": {},
            "files": {
                name: {"bytes": len(data), "sha256": sha256(data).hexdigest()}
                for name, data in files.items()
            },
        }
        last = next(reversed(files))
        files[last] = b"!" + files[last][1:]
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:xz") as archive:
            for name, data in {"original.json": json.dumps(manifest).encode(), **files}.items():
                member = tarfile.TarInfo(name)
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))
        packed = buffer.getvalue()
        environment = {"GITHUB_RUN_ID": "124", "AAC31_ORIGINAL_0": base64.b64encode(packed).decode()}
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, environment, clear=True), patch.object(
            readback, "original_master",
        ) as original:
            runner = Path(folder)
            with self.assertRaisesRegex(readback.installed.ScenarioError, "retained original member was replaced"):
                readback.recover_inputs(runner, "123", sha256(packed).hexdigest())
            self.assertEqual(list(runner.iterdir()), [])
            original.assert_not_called()

    def test_retained_original_requires_the_exact_terminal_receipt_and_bytes(self):
        receipt = "fd12950f-8495-47fa-b6d7-d5698b852366"
        original = Master(receipt, receipt, "a" * 64, 256, Path("original.mp4"))
        retained = {"render_run_id": "45979215157", "receipt_id": receipt,
                    "sha256": original.sha256, "bytes": original.size}
        with patch.object(installed, "original_master", return_value=original):
            self.assertEqual(installed.admit_retained_master(retained, Mock(), Mock(), Mock()), original)
            with self.assertRaisesRegex(ValueError, "retained AAC31 original differs"):
                installed.admit_retained_master({**retained, "sha256": "b" * 64}, Mock(), Mock(), Mock())
            with self.assertRaisesRegex(ValueError, "invalid retained AAC31"):
                installed.admit_retained_master({**retained, "bytes": True}, Mock(), Mock(), Mock())

    def test_button_scan_does_not_read_unrelated_document_names(self):
        bridge = installed.ReviewBridge.__new__(installed.ReviewBridge)
        bridge.deadline = None
        bridge.roles = {1: "text", 2: "button"}
        bridge.states = {"visible": "visible", "enabled": "enabled"}
        bridge._button_names_only = True
        bridge._section_names_only = False
        state = SimpleNamespace(contains=lambda value: value in {"visible", "enabled"})
        unrelated = SimpleNamespace(get_role=lambda: 1, get_state_set=lambda: state,
                                    get_name=Mock(side_effect=AssertionError("unrelated IPC")))
        control = SimpleNamespace(get_role=lambda: 2, get_state_set=lambda: state,
                                  get_name=lambda: "Check hybrid sources")
        self.assertEqual(bridge.view(unrelated).name, "")
        self.assertEqual(bridge.view(control).name, "Check hybrid sources")
        unrelated.get_name.assert_not_called()

    def test_exact_accessible_button_uses_one_action_without_coordinate_visibility(self):
        binding = {"pid": 9001, "window": "0x42", "start_time": "100"}
        enabled = frozenset({"visible", "enabled", "sensitive"})
        button = installed.ui.View("check", "button", "Check hybrid sources", enabled, frozenset())
        bridge = SimpleNamespace(deadline=time.monotonic() + 5,
                                 owner_pid=lambda _: binding["pid"], actions=lambda _: ["press"],
                                 refresh_view=Mock(return_value=button), invoke=Mock(return_value=True))

        with patch.object(installed.ui, "x11_identity", return_value=binding):
            journal = Mock()
            installed.invoke(bridge, binding, button, journal, "check-source")
            bridge.invoke.assert_called_once_with("check", 0)
            self.assertEqual([entry.args[0] for entry in journal.put.call_args_list],
                             ["check-source-intent", "check-source-acknowledged"])

            for changed in ({"visible"}, enabled | {"defunct"}):
                with self.subTest(changed=changed):
                    bridge.refresh_view.return_value = installed.ui.View(
                        button.node, button.role, button.name, frozenset(changed), frozenset(),
                    )
                    journal.reset_mock()
                    bridge.invoke.reset_mock()
                    with self.assertRaisesRegex(ValueError, "target changed"):
                        installed.invoke(bridge, binding, button, journal, "check-source")
                    bridge.invoke.assert_not_called()
                    journal.put.assert_not_called()

    def test_playback_requires_the_two_observed_scene_markers_in_order(self):
        red, green, blank = map(frame, ("motion-canvas", "manim", None))
        self.assertEqual([marker(value) for value in (red, green, blank)],
                         ["motion-canvas", "manim", None])
        captures = iter((blank, red, green))
        start = time.monotonic_ns()
        first, second = observe_playback(
            lambda: next(captures), play_intent_ns=start, deadline_ns=start + 1_000_000_000,
        )
        self.assertEqual((first[0], second[0]), (red, green))
        self.assertLess(first[1], second[1])
        start = time.monotonic_ns()
        with self.assertRaisesRegex(ValueError, "two authored scenes"):
            observe_playback(lambda: red, play_intent_ns=start, deadline_ns=start + 50_000_000)

    def test_viewport_is_measured_after_scrolling_and_before_one_play(self):
        binding = {"pid": 9001, "window": "0x42", "start_time": "100"}
        player = installed.ui.View("player", "video", installed.PLAYER, frozenset({"visible"}), frozenset())
        buttons = frozenset({"visible", "showing", "enabled", "sensitive"})
        play = installed.ui.View("play", "button", "Play", buttons, frozenset())
        attempts = []

        def scroll(node, _):
            self.assertEqual(node, "player")
            attempts.append("scroll")
            return True

        def view(node):
            if node == "play":
                return play
            return installed.ui.View("player", "video", installed.PLAYER,
                                     frozenset({"visible", "showing"}), frozenset())

        def extents(node, _):
            self.assertEqual(node, "player")
            self.assertEqual(attempts[0], "scroll")
            return SimpleNamespace(x=64, y=120, width=160, height=90)

        def start(node, index):
            self.assertEqual((node, index), ("play", 0))
            attempts.append("play")
            return True

        def capture(_, x, y, width, height):
            self.assertEqual((x, y, width, height), (64, 120, 160, 90))
            self.assertEqual(attempts, ["scroll", "play"])
            observed = next(frames)
            return SimpleNamespace(get_width=lambda:160, get_height=lambda:90,
                                   get_rowstride=lambda:480, get_n_channels=lambda:3,
                                   get_pixels=lambda:observed.pixels)

        frames = iter(map(frame, ("motion-canvas", "manim")))
        api = SimpleNamespace(Component=SimpleNamespace(scroll_to=scroll, get_extents=extents),
                              ScrollType=SimpleNamespace(ANYWHERE=0), CoordType=SimpleNamespace(SCREEN=0))
        bridge = SimpleNamespace(api=api, deadline=time.monotonic() + 5, pump=lambda:None,
                                 owner_pid=lambda _:9001, call=lambda f,*a:f(*a),
                                 view=view, refresh_view=view, children=lambda n:["play"] if n=="player" else [],
                                 actions=lambda _:["click"], invoke=start)
        panel = SimpleNamespace(get_width=lambda:1440, get_height=lambda:940)
        gdk = SimpleNamespace(get_default_root_window=lambda:panel, pixbuf_get_from_window=capture)
        with tempfile.TemporaryDirectory() as scratch, patch.object(
            installed.ui, "x11_identity", return_value=binding,
        ):
            evidence = Path(scratch)
            result = installed.player_proof(bridge, binding, player, Mock(), gdk, evidence)
            self.assertEqual(attempts, ["scroll", "play"])
            self.assertEqual([sample["scene"] for sample in result], ["motion-canvas", "manim"])
            for sample in result:
                self.assertEqual(sha256((evidence / sample["original"]).read_bytes()).hexdigest(),
                                 sample["sha256"])

    def test_selects_digest_in_the_original_receipt_row_even_if_completed_card_repeats_it(self):
        digest = "a" * 64
        receipt = "fd12950f-8495-47fa-b6d7-d5698b852366"
        review = "Review saved original " + receipt
        master = Master(receipt, receipt, digest, 256, Path("master.mp4"))
        ready = frozenset({"visible", "showing", "enabled", "sensitive"})

        def item(node, role, name):
            return installed.ui.View(node, role, name, ready, frozenset())

        code = Mock(get_interfaces=Mock(return_value=["Text"]))
        footer = Mock(get_interfaces=Mock(return_value=["Text"]))
        expected_footer = (installed.METADATA +
                           "Read-only recovery; export permissions from an earlier session are not restored.")
        views = {
            "deliver": item("deliver", "button", "Deliver"),
            "check": item("check", "button", "Check hybrid sources"),
            "create": item("create", "button", "Create hybrid master"),
            "find": item("find", "button", "Find saved MP4s"),
            "complete": item("complete", "status", "Completed original hybrid master"),
            "completed-digest": item("completed-digest", "text", digest),
            "saved": item("saved", "section", "Saved original MP4s"),
            "row": item("row", "list item", ""),
            "unrelated-row": item("unrelated-row", "list item", ""),
            "unrelated-review": item("unrelated-review", "button", review),
            "saved-digest": item(code, "section", ""),
            "review": item("review", "button", review),
            "player": item("player", "video", installed.PLAYER),
            "player-region": item("player-region", "section", "Native master playback review"),
            "outside-metadata": item("outside-metadata", "text", installed.METADATA),
            footer: item(footer, "section", ""),
        }
        children = {"complete": ["completed-digest"],
                    "saved": ["find", "row", "outside-metadata"],
                    "player-region": ["player", footer],
                    "row": [code, "review"],
                    "unrelated-row": ["unrelated-review"]}
        initial = ["deliver", "check", "create", "find", "complete", "completed-digest", "saved",
                   "unrelated-row", "unrelated-review"]
        action = []

        def invoke(_, __, target, ___, stage):
            action.append((target.node, stage))
            if stage == "select-original":
                children["saved"].append("player-region")

        def tree(_, *, buttons_only=False, section_headers_only=False):
            if ("review", "select-original") in action:
                raise AssertionError("Traversal escaped the retained panel after Select")
            if section_headers_only:
                return [views["saved"]]
            known = initial + (["row", "saved-digest", "review"] if ("find", "find-saved") in action else [])
            return [views[node] for node in known + ["player", "outside-metadata"]]

        bridge = installed.ReviewBridge.__new__(installed.ReviewBridge)
        bridge.tree = tree
        bridge.pump = Mock()
        views[code] = views["saved-digest"]
        bridge.view = views.__getitem__
        def panel_children(node, *, count_may_be_pending=False):
            if count_may_be_pending:
                self.assertEqual(node, "saved")
            return children.get(node, ())

        bridge.children = panel_children
        bridge.deadline = time.monotonic() + 5
        bridge.api = SimpleNamespace(Text=SimpleNamespace(
            get_character_count=Mock(side_effect=lambda node: len(expected_footer) if node is footer else 64),
            get_text=Mock(side_effect=lambda node, start, end: expected_footer if node is footer else digest),
        ))
        with patch.object(installed, "invoke", side_effect=invoke), patch.object(
            installed, "original_master", return_value=master,
        ), patch.object(
            installed, "same_window",
        ), patch.object(installed, "player_proof", return_value=["played"]):
            installed.find_saved_original(bridge, {}, Mock())
            result = installed.operate_window(
                {"evidence": "."}, "play-retained", {}, bridge, Mock(), Mock(), Mock(), Mock(), Mock(),
            )
        self.assertEqual(result["master"]["sha256"], digest)
        self.assertEqual(action, [("find", "find-saved"), ("review", "select-original")])

        bridge.api.Text.get_text.assert_any_call(code, 0, 64)
        bridge.api.Text.get_text.assert_any_call(footer, 0, len(expected_footer))
        with patch.object(installed, "same_window"):
            bridge.api.Text.get_text.side_effect = None
            bridge.api.Text.get_text.return_value = expected_footer.replace("1.03 s", "1.30 s")
            with self.assertRaisesRegex(installed.ui.NotReady, "MISSING_AAC31_VIDEO_METADATA"):
                installed.saved_review_player(bridge, {}, views["saved"])
            views[footer] = item(footer, "text", installed.METADATA)
            self.assertEqual(installed.saved_review_player(bridge, {}, views["saved"]).node, "player")
            views["saved"] = item("saved", "section", "Different panel")
            with self.assertRaisesRegex(ValueError, "AAC31 saved review panel changed"):
                installed.saved_review_player(bridge, {}, views["saved"])
            views["saved"] = item("saved", "section", installed.SAVED_SECTION)

            bridge.api.Text.get_text.return_value = "b" * 64
            with self.assertRaisesRegex(installed.ui.NotReady, "MISSING_EXACT_AAC31_CONTROL"):
                installed.saved_review_control(bridge, {}, views["saved"], master)

            bridge.api.Text.get_text.reset_mock()
            bridge.api.Text.get_character_count.side_effect = None
            bridge.api.Text.get_character_count.return_value = 65
            with self.assertRaisesRegex(installed.ui.NotReady, "MISSING_EXACT_AAC31_CONTROL"):
                installed.saved_review_control(bridge, {}, views["saved"], master)
            bridge.api.Text.get_text.assert_not_called()

            views[code] = item(code, "section", digest)
            self.assertEqual(installed.saved_review_control(bridge, {}, views["saved"], master).node, "review")
            views["legacy-digest"] = item("legacy-digest", "text", digest)
            children["row"].append("legacy-digest")
            with self.assertRaisesRegex(installed.ui.ProbeError, "AMBIGUOUS_EXACT_AAC31_CONTROL"):
                installed.saved_review_control(bridge, {}, views["saved"], master)

    def test_only_the_opted_in_child_count_sentinel_remains_pending(self):
        child = object()
        panel = SimpleNamespace(
            get_child_count=Mock(side_effect=[-1, 1, -1, -2, installed.ui.MAX_NODES + 1]),
            get_child_at_index=Mock(return_value=child),
        )
        bridge = installed.ReviewBridge.__new__(installed.ReviewBridge)
        bridge.deadline = time.monotonic() + 10
        self.assertEqual(installed.wait_for(
            bridge, lambda: bridge.children(panel, count_may_be_pending=True), seconds=2,
        ), [child])
        with self.assertRaisesRegex(installed.ui.ProbeError, "ACCESSIBLE_CHILD_LIMIT"):
            bridge.children(panel)
        for _ in range(2):
            with self.assertRaisesRegex(installed.ui.ProbeError, "ACCESSIBLE_CHILD_LIMIT"):
                bridge.children(panel, count_may_be_pending=True)
        panel.get_child_at_index.assert_called_once_with(0)

    def test_saved_section_discovery_skips_row_contents_and_requires_one_panel(self):
        ready = frozenset({"visible"})
        views = {
            "app": installed.ui.View("app", "other", "", ready, frozenset()),
            "row": installed.ui.View("row", "list item", "", ready, frozenset()),
            "panel": installed.ui.View("panel", "section", installed.SAVED_SECTION, ready, frozenset()),
            "duplicate": installed.ui.View("duplicate", "section", installed.SAVED_SECTION, ready, frozenset()),
        }
        children = {"app": ["row", "panel"]}
        bridge = installed.ReviewBridge.__new__(installed.ReviewBridge)
        bridge.view = views.__getitem__
        bridge.children = children.__getitem__
        bridge.tree = lambda binding, *, section_headers_only: bridge.saved_section_headers("app")
        with patch.object(installed, "same_window") as check_owner:
            self.assertEqual(installed.saved_section(bridge, {}).node, "panel")
            check_owner.assert_called_once_with(bridge, {}, views["panel"])
            children["app"].append("duplicate")
            with self.assertRaisesRegex(installed.ui.ProbeError, "AMBIGUOUS_AAC31_SAVED_SECTION"):
                installed.saved_section(bridge, {})

    def test_recovery_rejects_substituted_bytes_or_a_second_mux_dispatch(self):
        source = Source("735370d7-4c68-4382-b081-ecd3d8687f11",
                        "3c6e0f63-f976-4904-a671-b8348f1a0936", 11,
                        "897e54a3-de24-474b-8e70-365e5e8af251")
        receipt_id = "fd12950f-8495-47fa-b6d7-d5698b852366"
        with tempfile.TemporaryDirectory() as directory, ExitStack() as cleanup:
            root = Path(directory).resolve()
            master = root / "master.mp4"
            content = b"opaque receipt-binding control"
            master.write_bytes(content)
            digest = sha256(content).hexdigest()
            context = {
                "schema": "motionwright.original-hybrid-media-reopen/1",
                "deliverable_id": source.deliverable,
                "args": {"frame_count": 31, "fps_num": 30, "fps_den": 1,
                         "sample_rate": 48_000, "channels": 2, "output_path": master.name},
            }
            result = {
                "original_media_reopen": context,
                "result": {
                    "execution": {"dry_run": False, "provenance": {"provider": "driver:mlt-video"}},
                    "provenance_checked": True,
                    "data": {"artifact": {"root": "output", "path": master.name,
                                          "bytes": len(content), "sha256": digest}},
                },
            }
            database = root / "studio.sqlite3"
            db = sqlite3.connect(database)
            cleanup.callback(db.close)
            db.execute(
                "CREATE TABLE production_receipts(receipt_id,project_id,generation,revision,"
                "request_id,request_sha256,command,stage,payload_json)"
            )
            def insert(id_, stage, payload):
                db.execute(
                    "INSERT INTO production_receipts VALUES(?,?,?,?,?,?,?,?,?)",
                    (id_, source.project, source.generation, source.revision,
                     "aac31", "0" * 64, "driver.mlt-video.av.mux", stage, json.dumps(payload)),
                )
                db.commit()

            insert("77f261ce-74e1-47e7-8f79-5405462c0100", "dispatching",
                   {"original_media_reopen": context})
            insert(receipt_id, "completed", result)
            original = original_master(database, source, root)
            self.assertEqual((original.id, original.sha256), (receipt_id, digest))
            master.write_bytes(b"x" * len(content))
            with self.assertRaisesRegex(ValueError, "differs from"):
                original_master(database, source, root)
            master.write_bytes(content)
            insert("77b5d9a9-d98c-437a-b895-f8dc33a5b73e", "dispatching",
                   {"original_media_reopen": context})
            with self.assertRaisesRegex(ValueError, "one original completed"):
                original_master(database, source, root)


if __name__ == "__main__":
    unittest.main()
