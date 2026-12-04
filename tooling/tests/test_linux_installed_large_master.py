from contextlib import closing
from hashlib import sha256
import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import linux_installed_large_master as probe
from linux_hybrid_original_receipt import Source, original_master, retained_large_master


STUDIO = {"window": "0x41", "pid": 401, "start_time": "512"}
LARGE = SimpleNamespace(
    id="00000000-0000-7000-8000-000000000001",
    sha256="1" * 64,
    size=16 * 1024 * 1024 + 1,
)
DIALOG = "0x42"


class InstalledLargeMasterObserverTests(unittest.TestCase):
    def test_dialog_must_be_new_and_transient_for_the_owned_studio_window(self):
        root = '  0x42 "Original MP4 playback": ()  720x480+0+0'
        properties = "_NET_WM_PID(CARDINAL) = 401\nWM_TRANSIENT_FOR(WINDOW): window id # 0x41"
        with patch.object(probe.ui, "x11_identity", return_value=STUDIO), patch.object(
            probe, "_x11_output", side_effect=[root, properties]
        ):
            self.assertEqual(probe.modal_xid(STUDIO, 20), DIALOG)
        for stale in (properties.replace("401", "404"), properties.replace("41", "40")):
            with patch.object(probe.ui, "x11_identity", return_value=STUDIO), patch.object(
                probe, "_x11_output", side_effect=[root, stale]
            ):
                with self.assertRaisesRegex(probe.ui.ProbeError, "MODAL_OWNER_CHANGED"):
                    probe.modal_xid(STUDIO, 20)

    def test_native_readback_binds_the_saved_receipt_then_seeks_and_plays_once(self):
        bridge, journal = Mock(), Mock()
        bridge.deadline = 50
        section, handoff, dialog, pause, slider, play = (object() for _ in range(6))
        # The clock reaches the observation deadline only if the fixture omits
        # the real readback after the value-set or Play acknowledgement.
        with patch.object(probe, "modal_xid", side_effect=[None, None, DIALOG]), patch.object(
            probe.aac, "select_saved_original", return_value=SimpleNamespace(node=section)
        ) as select, patch.object(probe.aac, "exact", return_value=handoff), patch.object(
            probe.aac, "invoke"
        ) as launch, patch.object(probe.aac, "wait_for", side_effect=lambda _b, op, **_:op()), patch.object(
            probe, "_dialog", return_value=dialog
        ), patch.object(probe, "_position", side_effect=[
            (slider, 0.0, 5.0), (slider, 1.01, 5.0), (slider, 1.27, 5.0)
        ]), patch.object(probe, "_control", side_effect=[play, play, pause]), patch.object(
            probe, "_press_native", return_value=11.0,
        ) as press, patch.object(probe.time, "monotonic", side_effect=[10.0, 10.75, 11.3]):
            bridge.call.return_value = True
            result = probe.observe_large_saved_master(bridge, STUDIO, LARGE, journal, seek_seconds=1.0)
        select.assert_called_once_with(bridge, STUDIO, journal, LARGE)
        launch.assert_called_once_with(bridge, STUDIO, handoff, journal, "open-native-large-master")
        press.assert_called_once_with(bridge, STUDIO, DIALOG, play, journal)
        bridge.call.assert_called_once_with(bridge.api.Value.set_current_value, slider, 1.0)
        self.assertEqual(result["receipt_id"], LARGE.id)
        self.assertEqual(result["master_sha256"], LARGE.sha256)
        self.assertEqual(result["native_xid"], DIALOG)
        self.assertEqual((result["seek_observed_seconds"], result["advance_observed_seconds"]), (1.01, 1.27))
        self.assertAlmostEqual(result["play_elapsed_seconds"], 0.3)

    def test_small_original_and_existing_dialog_fail_before_any_effect(self):
        bridge, journal = Mock(), Mock()
        with patch.object(probe.aac, "select_saved_original") as select:
            with self.assertRaisesRegex(probe.ui.ProbeError, "LARGE_MASTER_IDENTITY"):
                probe.observe_large_saved_master(bridge, STUDIO, SimpleNamespace(
                    id=LARGE.id, sha256=LARGE.sha256, size=LARGE.size-1,
                ), journal, seek_seconds=1)
            with patch.object(probe, "modal_xid", return_value=DIALOG):
                with self.assertRaisesRegex(probe.ui.ProbeError, "MODAL_ALREADY_PRESENT"):
                    probe.observe_large_saved_master(bridge, STUDIO, LARGE, journal, seek_seconds=1)
        select.assert_not_called()
        journal.put.assert_not_called()

    def test_play_cannot_dispatch_into_a_replaced_modal(self):
        control, bridge, journal = object(), Mock(), Mock()
        bridge.deadline = 50
        bridge.actions.return_value = ["click"]
        bridge.refresh_view.return_value = SimpleNamespace(
            role="button", name="Play", states=probe.READY,
        )
        bridge.owner_pid.return_value = STUDIO["pid"]
        with patch.object(probe, "modal_xid", return_value="0x43"):
            with self.assertRaisesRegex(probe.ui.ProbeError, "MODAL_OWNER_CHANGED"):
                probe._press_native(bridge, STUDIO, DIALOG, control, journal)
        bridge.invoke.assert_not_called()
        journal.put.assert_not_called()

    def test_stationary_playback_and_unobserved_seek_are_pending(self):
        with self.assertRaisesRegex(probe.ui.NotReady, "PLAYBACK_POSITION_HAS_NOT_ADVANCED"):
            probe._require_advance(0.00, 1.00, 1.01, 3.0, 0.3)
        with self.assertRaisesRegex(probe.ui.NotReady, "SEEK_NOT_OBSERVED"):
            probe._require_seek(1.00, 0.0)

    def test_linear_playback_from_old_position_does_not_prove_a_seek(self):
        for origin, observed, elapsed in ((0.0, 1.27, 1.4), (2.0, 2.27, 0.27)):
            with self.subTest(origin=origin), self.assertRaisesRegex(
                probe.ui.NotReady, "PLAYBACK_DOES_NOT_ATTEST_SEEK",
            ):
                probe._require_advance(origin, 1.0, observed, 5.0, elapsed)
        probe._require_advance(0.0, 1.0, 1.27, 5.0, 0.3)
        probe._require_advance(2.0, 1.0, 1.27, 5.0, 0.3)


class RetainedLargeMasterReceiptTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.database = self.root / "studio.sqlite3"
        self.source = Source(
            "1fd81186-f380-45d5-86e6-67482e1d8af1",
            "32fe4aa0-7699-4cf1-9ddc-432f31a84841",
            4, "78977341-b0e1-4a96-81b1-4d50a0d00a07",
        )
        self.master = self.root / "retained.mp4"
        # Opaque synthetic bytes exercise only the documented receipt binding.
        # Codec/decode evidence comes from the installed playback observation.
        with self.master.open("xb") as file:
            file.truncate(LARGE.size)
        zeros = bytes(1024 * 1024)
        digest = sha256()
        for _ in range(16):
            digest.update(zeros)
        digest.update(b"\0")
        self.identity = {"receipt_id": LARGE.id, "sha256": digest.hexdigest(), "size": LARGE.size}
        self.db = self.enterContext(closing(sqlite3.connect(self.database)))
        self.db.execute(
            "CREATE TABLE production_receipts(receipt_id,project_id,generation,revision,"
            "request_id,request_sha256,command,stage,payload_json)"
        )
        self.db.executescript(
            "CREATE TABLE production_receipt_order("
            "sequence INTEGER PRIMARY KEY AUTOINCREMENT, receipt_id TEXT NOT NULL UNIQUE, "
            "project_id TEXT NOT NULL);"
            "CREATE TRIGGER production_receipt_order_append AFTER INSERT ON production_receipts "
            "BEGIN INSERT INTO production_receipt_order(receipt_id,project_id) "
            "VALUES(NEW.receipt_id,NEW.project_id); END;"
        )
        self.context = {
            "schema": "motionwright.original-media-reopen/1",
            "deliverable_id": self.source.deliverable,
            "args": {"frame_count": 180, "fps_num": 30, "fps_den": 1, "sample_rate": 48000,
                     "channels": 2, "output_path": self.master.name},
        }
        self.insert("intent-large", "selection", "dispatching", {"original_media_reopen": self.context})
        self.insert(LARGE.id, "selection", "completed", {
            "original_media_reopen": self.context,
            "result": {
                "provenance_checked": True,
                "execution": {"dry_run": False, "provenance": {"provider": "driver:mlt-video"}},
                "data": {"profile": "h264-aac-mp4", "artifact": {
                    "root": "output", "path": self.master.name, "bytes": LARGE.size,
                    "sha256": self.identity["sha256"],
                }},
            },
        })
        self.insert("foreign-intent", "another-request", "dispatching", {})
        self.insert("foreign-result", "another-request", "completed", {})

    def insert(self, receipt_id, request_id, stage, payload):
        self.db.execute(
            "INSERT INTO production_receipts VALUES (?,?,?,?,?,?,?,?,?)",
            (receipt_id, self.source.project, self.source.generation, self.source.revision,
             request_id, "2" * 64, "driver.mlt-video.av.mux", stage, json.dumps(payload)),
        )
        self.db.commit()

    def test_selected_pair_rejects_another_saved_request_without_changing_aac31_scope(self):
        master, pair = retained_large_master(self.database, self.source, self.root, **self.identity)
        self.assertEqual((master.id, master.request_id, master.path), (LARGE.id, "selection", self.master))
        self.assertEqual({row[2] for row in pair}, {"2" * 64})
        self.assertEqual({row[3] for row in pair}, {"dispatching", "completed"})
        with self.assertRaisesRegex(ValueError, "expected one original completed AAC31 mux"):
            original_master(self.database, self.source, self.root)
        with self.assertRaisesRegex(ValueError, "differs from the admitted"):
            retained_large_master(self.database, self.source, self.root, **{**self.identity, "sha256": LARGE.sha256})

    def test_terminal_committed_before_dispatch_cannot_attest_the_original(self):
        self.db.execute("UPDATE production_receipt_order SET sequence=5 WHERE receipt_id='intent-large'")
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "large master receipts are out of commit order"):
            retained_large_master(self.database, self.source, self.root, **self.identity)

    def test_missing_or_foreign_order_mapping_cannot_attest_the_original(self):
        for mutation in (
            "DELETE FROM production_receipt_order WHERE receipt_id='intent-large'",
            "UPDATE production_receipt_order SET project_id='foreign' WHERE receipt_id='intent-large'",
        ):
            with self.subTest(mutation=mutation):
                self.db.execute(mutation)
                self.db.commit()
                with self.assertRaisesRegex(ValueError, "invalid large master receipt commit order"):
                    retained_large_master(self.database, self.source, self.root, **self.identity)
                self.db.execute("DELETE FROM production_receipt_order WHERE receipt_id='intent-large'")
                self.db.execute("INSERT INTO production_receipt_order VALUES (1,'intent-large',?)",
                                (self.source.project,))
                self.db.commit()

    def test_unknown_at_another_revision_in_the_same_request_is_not_hidden(self):
        self.insert("unknown", "selection", "outcome_unknown", {})
        self.db.execute("UPDATE production_receipts SET revision=3 WHERE receipt_id='unknown'")
        self.db.commit()
        with self.assertRaisesRegex(ValueError, "expected one original completed large master mux"):
            retained_large_master(self.database, self.source, self.root, **self.identity)

    def test_observer_checks_the_same_pair_and_media_before_and_after_playback(self):
        journal, bridge = Mock(), Mock()
        scope = {"database": self.database, "source": self.source, "output": self.root,
                 "seek_seconds": 1.0, **self.identity}
        with patch.object(probe, "observe_large_saved_master", return_value={"seek_observed_seconds": 1.0}) as observe:
            proof = probe.observe_retained_large_master(bridge, STUDIO, journal, **scope)
            self.assertEqual(proof, {
                "schema": "motionwright.installed-large-master-readback/1",
                "playback": {"seek_observed_seconds": 1.0},
                "retained_receipt_pair_unchanged": True,
                "render_dispatch_limit": 0,
            })
            self.assertEqual(observe.call_args.args[2].sha256, self.identity["sha256"])
            journal.put.assert_called_once_with("retained-large-master-observed", proof)
        journal.reset_mock()

        def alter_saved_pair(*_args, **_kwargs):
            self.db.execute("UPDATE production_receipts SET request_sha256=? WHERE request_id=?",
                            ("3" * 64, "selection"))
            self.db.commit()
            return {"seek_observed_seconds": 1.0}

        with patch.object(probe, "observe_large_saved_master", side_effect=alter_saved_pair):
            with self.assertRaisesRegex(probe.ui.ProbeError, "LARGE_MASTER_ORIGINAL_CHANGED"):
                probe.observe_retained_large_master(bridge, STUDIO, journal, **scope)
        journal.put.assert_not_called()

        with self.master.open("r+b") as file:
            file.write(b"changed MP4 header")
        with patch.object(probe, "observe_large_saved_master") as observe:
            with self.assertRaisesRegex(ValueError, "MP4 differs from the retained"):
                probe.observe_retained_large_master(bridge, STUDIO, journal, **scope)
        observe.assert_not_called()


if __name__ == "__main__":
    unittest.main()
