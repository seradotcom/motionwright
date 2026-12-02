import importlib
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path]):
    fixture = importlib.import_module("ci_linux_variant_path_input")
    observer = importlib.import_module("observe_installed_variant")


class SyntheticPathInputTests(unittest.TestCase):
    def test_fixture_html_accepts_only_closed_mode_and_inline_bundle(self):
        document = fixture.fixture_html("void 0", "controlled")
        self.assertIn('data-mode="controlled"', document)
        self.assertIn("script-src 'unsafe-inline'", document)
        self.assertNotIn("<script src=", document)
        with self.assertRaisesRegex(ValueError, "Invalid controlled input fixture"):
            fixture.fixture_html("void 0", "foreign")
        with self.assertRaisesRegex(ValueError, "Invalid controlled input fixture"):
            fixture.fixture_html("</ScRiPt><p>Injected</p>", "controlled")

    def test_classifies_without_retaining_input(self):
        cases = (("", "empty"), (fixture.VALUE[:6], "prefix"),
                 (fixture.VALUE, "exact"), ("/alternate", "other"))
        for observed, expected in cases:
            with self.subTest(expected=expected):
                self.assertEqual(observer.classify_keyboard_text(observed, fixture.VALUE), expected)

    def test_late_read_observes_exact_input_without_another_gesture(self):
        guard = Mock()
        read = Mock(side_effect=[fixture.VALUE[:6], fixture.VALUE])
        pump = Mock()
        with patch.object(fixture.time, "monotonic", side_effect=[0, 1]), \
             patch.object(fixture.time, "sleep"):
            result = observer.observe_keyboard_text(fixture.VALUE, guard, read, pump)
        self.assertEqual(result, {"immediate": "prefix", "observed": "exact", "reads": 2})
        self.assertEqual(guard.call_count, 3)
        self.assertEqual(read.call_count, 2)
        pump.assert_called_once_with()

    def test_budget_ends_without_revisiting_input(self):
        guard, read, pump = Mock(), Mock(return_value="unrelated"), Mock()
        with patch.object(fixture.time, "monotonic", side_effect=[0, 4]):
            result = observer.observe_keyboard_text(fixture.VALUE, guard, read, pump)
        self.assertEqual(result, {"immediate": "other", "observed": "other", "reads": 1})
        guard.assert_called_once_with()
        read.assert_called_once_with()
        pump.assert_not_called()
