import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import linux_installed_large_master as probe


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
            probe, "_press_native"
        ) as press, patch.object(probe.time, "monotonic", side_effect=[10.0, 10.75]):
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
            probe._require_advance(1.00, 1.01, 3.0)
        with self.assertRaisesRegex(probe.ui.NotReady, "SEEK_NOT_OBSERVED"):
            probe._require_seek(1.00, 0.0)


if __name__ == "__main__":
    unittest.main()
