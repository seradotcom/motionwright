from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import linux_first_use_accessible as ui
import linux_installed_runtime_cli as runtime


PROJECT = "21111111-2222-4333-8444-555555555555"
GENERATION = "12222222-3333-4444-8555-666666666666"
PIN = "79b26b4164408356a53d1257765c2c2c0b344b25"
DIGEST = "3" * 64
WINDOW = {"pid": 321, "xid": 4321, "start_time": 58}
PIN_TEXT = f"Motionwright source pin {PIN[:12]}… is dependency evidence, not a binary source-revision attestation."
READY = f"Semwright CLI 1.0.0 matches supported 1.0.0; executable {DIGEST[:12]}… and connection f42884f6d1c2… were locally validated. {PIN_TEXT}"
INCOMPATIBLE = f"Semwright CLI 99.0.0 is present, but Motionwright currently supports 1.0.0. {PIN_TEXT}"


class Node(str):
    def get_text_iface(self):
        return self if self.text is not None else None

    def get_interfaces(self):
        return ["Text"] if self.text is not None else []


class RuntimeCliObserverTests(unittest.TestCase):
    def setUp(self):
        self.bridge, self.journal = Mock(deadline=float("inf")), Mock()
        panel = Node("panel")
        panel.text = None
        self.panel = ui.View(panel, "section", "Runtime boundaries", frozenset({"visible"}), frozenset())
        self.bridge.tree.return_value = [self.panel]
        self.bridge.refresh_view.return_value = self.panel
        self.bridge.owner_pid.return_value = WINDOW["pid"]
        self.bridge.call.side_effect = lambda method, *args: method(*args)
        self.bridge.api.Text.get_character_count.side_effect = lambda node: len(node.text)
        self.bridge.api.Text.get_text.side_effect = lambda node, start, end: node.text[start:end]

    def show(self, detail, badge, *, project=PROJECT, outside="", duplicate=False):
        group = Node("group")
        group.text = f"Semwright production runtime\n{detail}\n{badge}\n"
        badge_node = Node("badge")
        badge_node.text = badge
        other = Node("remote")
        other.text = outside
        resource = Node("resource")
        resource.text = f"Required resource: project:{project}. Visible resource."
        visible = frozenset({"visible"})
        nodes = {
            self.panel.node: self.panel,
            group: ui.View(group, "section", "Semwright production runtime", visible, frozenset()),
            badge_node: ui.View(badge_node, "section", "", visible, frozenset()),
            other: ui.View(other, "section", "Remote Semwright Platform", visible, frozenset()),
            resource: ui.View(resource, "other", "", visible, frozenset()),
        }
        root_children = [group, other, resource]
        if duplicate:
            alias = Node("duplicate")
            alias.text = group.text
            nodes[alias] = ui.View(alias, "section", nodes[group].name, visible, frozenset())
            root_children.insert(1, alias)
        children = {self.panel.node: root_children, group: [badge_node]}
        self.bridge.view.side_effect = nodes.__getitem__
        self.bridge.children.side_effect = lambda node: children.get(node, [])

    def test_reads_the_complete_text_of_a_named_webkit_group(self):
        self.show(READY, "READY")
        result = self.observe()
        self.assertEqual(result["executable_sha256_prefix"], DIGEST[:12])
        self.journal.put.assert_called_once_with("runtime-cli-observed", result)

    def test_refuses_other_or_ambiguous_runtime_groups(self):
        self.show(READY.replace(DIGEST[:12], "a" * 12), "READY", outside=READY)
        with self.assertRaises(runtime.RuntimeCliMismatch):
            self.observe()
        self.show(READY, "READY", duplicate=True)
        with self.assertRaisesRegex(ui.ProbeError, "AMBIGUOUS_RUNTIME_CLI_ROW"):
            self.observe()
        self.journal.put.assert_not_called()

    def observe(self, *, observed="1.0.0", sha=DIGEST):
        with patch.object(ui, "x11_identity", return_value=WINDOW):
            return runtime.observe_runtime_cli(
                self.bridge, WINDOW, self.journal, project_id=PROJECT, generation=GENERATION,
                revision=17, sdk_pin=PIN, observed_version=observed, expected_version="1.0.0", executable_sha256=sha,
            )

    def test_ready_matches_digest_in_its_own_badge_and_takes_no_action(self):
        self.show(READY, "READY")
        result = self.observe()
        self.assertEqual(result["cli_status"], "ready")
        self.assertEqual(result["executable_sha256_prefix"], DIGEST[:12])
        self.assertEqual(result["observed_version"], "1.0.0")
        self.assertFalse(result["host_authority_observed"])
        self.assertFalse(result["broker_registry_observed"])
        self.journal.put.assert_called_once_with("runtime-cli-observed", result)
        self.bridge.invoke.assert_not_called()

    def test_incompatible_requires_the_actual_versions_without_projecting_a_digest(self):
        self.show(INCOMPATIBLE, "INCOMPATIBLE")
        result = self.observe(observed="99.0.0")
        self.assertEqual((result["cli_status"], result["observed_version"], result["expected_version"]),
                         ("incompatible", "99.0.0", "1.0.0"))
        self.assertIsNone(result["executable_sha256_prefix"])
        self.bridge.invoke.assert_not_called()

    def test_ready_fails_for_wrong_pin_digest_badge_source_and_unrelated_body(self):
        cases = (
            (READY.replace(PIN[:12], "a" * 12), "READY", PROJECT, ""),
            (READY.replace(DIGEST[:12], "a" * 12), "READY", PROJECT, ""),
            (READY, "UNAVAILABLE", PROJECT, ""),
            (READY, "READY", GENERATION, ""),
            ("irrelevant", "READY", PROJECT, READY),
            (READY, "READY INCOMPATIBLE", PROJECT, ""),
        )
        for detail, state, project, outside in cases:
            with self.subTest(detail=detail, state=state, project=project):
                self.show(detail, state, project=project, outside=outside)
                with self.assertRaises(ValueError):
                    self.observe()
                self.journal.put.assert_not_called()

    def test_incompatible_fails_for_unavailable_or_different_actual_versions(self):
        for detail, status in ((INCOMPATIBLE, "UNAVAILABLE"),
                               (INCOMPATIBLE.replace("99.0.0", "98.0.0"), "INCOMPATIBLE"),
                               (INCOMPATIBLE.replace("supports 1.0.0", "supports 2.0.0"), "INCOMPATIBLE")):
            with self.subTest(detail=detail, status=status):
                self.show(detail, status)
                with self.assertRaises(ValueError):
                    self.observe(observed="99.0.0", sha=None)
                self.journal.put.assert_not_called()

    def test_mismatch_reports_only_allowlisted_badges_and_comparison_results(self):
        cases = (
            (READY.replace(DIGEST[:12], "a" * 12) + " private visible text", "READY", "1.0.0",
             ["READY"], True, True, False, True),
            (INCOMPATIBLE.replace("99.0.0", "98.0.0"), "INCOMPATIBLE", "99.0.0",
             ["INCOMPATIBLE"], True, False, False, False),
            (READY, "UNAVAILABLE", "1.0.0",
             ["UNAVAILABLE"], False, True, True, True),
        )
        for detail, badge, version, badges, status, observed, executable, digest_required in cases:
            with self.subTest(badge=badge, version=version, executable=executable):
                self.show(detail, badge)
                with self.assertRaises(runtime.RuntimeCliMismatch) as rejected:
                    self.observe(observed=version, sha=DIGEST if digest_required else None)
                self.assertEqual(rejected.exception.diagnostic, {
                    "badges": badges,
                    "badge_matches": status,
                    "exact_row_matches": False,
                    "observed_version_matches": observed,
                    "expected_version_matches": True,
                    "sdk_pin_matches": True,
                    "executable_digest_required": digest_required,
                    "executable_digest_matches": executable,
                })
                self.journal.put.assert_not_called()
                self.bridge.invoke.assert_not_called()

    def test_pending_boundary_settles_under_the_same_pid_and_xid(self):
        self.show("Validating the owner-provisioned connection and digest-pinned Semwright CLI.", "CHECKING")
        original_walk = ui.walk
        calls = 0

        def walk(bridge, node):
            nonlocal calls
            calls += 1
            if calls == 2:
                self.show(READY, "READY")
            return original_walk(bridge, node)

        with patch.object(ui, "walk", side_effect=walk):
            result = self.observe()
        self.assertEqual(result["cli_status"], "ready")
        self.assertEqual(calls, 2)
        self.bridge.invoke.assert_not_called()

    def test_window_owner_change_is_a_hard_failure(self):
        self.show(READY, "READY")
        self.bridge.owner_pid.side_effect = [WINDOW["pid"], WINDOW["pid"] + 1]
        with self.assertRaisesRegex(ValueError, "owner changed"):
            self.observe()
        self.journal.put.assert_not_called()


if __name__ == "__main__":
    unittest.main()
