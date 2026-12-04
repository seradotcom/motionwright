"""Source-only checks for the selected cross-platform SQLite history roster."""

import ast
import hashlib
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/storage-sqlite-boundary-crossos.yml"
STORAGE = ROOT / "crates/storage/src/lib.rs"
SNAPSHOT = (
    "history_snapshot_never_mixes_unvalidated_external_revision",
    "history_snapshot_forward_never_mixes_unvalidated_external_revision",
)


class HistoryCrossOsSelectionTests(unittest.TestCase):
    def test_both_source_guards_bind_snapshot_cases(self):
        source = WORKFLOW.read_text(encoding="utf-8")
        catalogs = [
            "{" + section.split("\n          for rel,cases in wanted.items():", 1)[0]
            for section in source.split("\n          wanted={")[1:]
        ]
        self.assertEqual(len(catalogs), 2)
        definitions = STORAGE.read_text(encoding="utf-8")
        for catalog in catalogs:
            wanted = ast.literal_eval(catalog)
            self.assertEqual(len(wanted), 4)
            self.assertEqual(sum(map(len, wanted.values())), 11)
            self.assertEqual(wanted["crates/storage/src/lib.rs"], SNAPSHOT)
            for name in SNAPSHOT:
                self.assertEqual(definitions.count("fn " + name + "("), 1)
        self.assertEqual(source.count('"expected_total_invocations_per_OS":11'), 2)
        self.assertEqual(source.count('"bound_SQLite_cases":11'), 2)

    def test_reviewed_composed_storage_source_pins_are_exact_in_both_jobs(self):
        source = WORKFLOW.read_text(encoding="utf-8")
        expected = {
            "crates/storage/src/lib.rs": "c99e1f15e0926a4ad02efc4b74fdacb9659325708b815f671bfe362b2354dabe",
            "crates/storage/src/code_installations.rs": "bb680cf4df1c69efd96ade5aa67579e11dd347d483d26a732c292e1c82935758",
            "crates/storage/src/portability.rs": "5f21ef317d9e27d4ff7ed8eebb8daa22528143b4ab27f8c1fc68238bd585ccbd",
            "crates/storage/Cargo.toml": "6aaa94fe94f3a905aa9fa866c7119f4f31ae4dd350418eb363c9bd7befa1dc73",
            "crates/storage/src/bundle_export_unix.rs": "61a31e6d255ea0331b12957b02d8281cfe15f54f2f929e03d9fd78cd13beabb7",
            "crates/storage/src/bundle_export_windows.rs": "b0f88151c36c209ca040ac3ca6b49d381f415d8d083ecbbd7d5d230a65a35f96",
            "crates/storage/src/file_import.rs": "9f611342d55082d921bffbb7ca20b95094868a77f26d3cf0b74d007514799d2a",
            "Cargo.lock": "d0dbfeb608fda08313b007dabf710d67d33e78972bc73ed7029c2fa6aef3c7c2",
            "SOURCE_LOCK.json": "6c72f02185c77620860b3a845e105260fe70acf27b7d5b5b755b2ac9b2731e31",
        }
        maps = re.findall(r"^          pins=(\{[^\n]+\})$", source, flags=re.M)
        self.assertEqual(len(maps), 2, "G0 and real CrossOS must bind the same reviewed inputs")
        self.assertEqual(source.count('foundation_reviewed_source="d17a9dfbdaf26959e0018877c7c176e3dee6161c"'), 2)
        self.assertEqual(source.count('source_lock_reviewed_source="93fc4159bd6f5fac0a8de3e12821a4bdfc5dea13"'), 2)
        self.assertEqual(source.count('workspace_lock_source="8e216ee95643c30be712c37dbaf2e076c6eb6c80"'), 2)
        self.assertEqual(source.count('sqlite_path_reviewed_source="c014e126dc539cbf6f3e547851b51243a75208a0"'), 2)
        self.assertEqual(source.count('code_installations_source="213c7178b8a6f748756ee777fc86f6fda3405dbd"'), 2)
        self.assertEqual(source.count('code_installations_source if rel=="crates/storage/src/code_installations.rs"'), 2)
        self.assertEqual(source.count('apply_receipt_reviewed_source="5096aa583edf65a4d5ca5f167264e54ea70ba8c1"'), 2)
        self.assertEqual(source.count('store_snapshot_source="e18ea05dcf62bfbfa5022ee53c669bc71935384d"'), 2)
        self.assertEqual(source.count('store_snapshot_source if rel=="crates/storage/src/lib.rs"'), 2)
        self.assertEqual(source.count('apply_receipt_reviewed_source if rel=="crates/storage/Cargo.toml"'), 2)
        self.assertEqual(source.count('sqlite_path_reviewed_source if rel=="crates/storage/src/portability.rs"'), 2)
        self.assertIn('source_lock_reviewed_source if rel=="SOURCE_LOCK.json"', source)
        self.assertIn('workspace_lock_source if rel=="Cargo.lock"', source)
        origin = "foundation_reviewed_source if rel in ('crates/storage/src/bundle_export_unix.rs', 'crates/storage/src/bundle_export_windows.rs', 'crates/storage/src/file_import.rs')"
        self.assertEqual(source.count(origin), 2, "Foundation inputs keep their reviewed provenance")
        for raw in maps:
            pins = ast.literal_eval(raw)
            for rel, sha in expected.items():
                self.assertEqual(pins[rel], sha)
                self.assertEqual(hashlib.sha256((ROOT / rel).read_bytes()).hexdigest(), sha)

    def test_real_os_matrix_selects_two_history_cases(self):
        source = WORKFLOW.read_text(encoding="utf-8")
        start = source.index("          suites=[")
        end = source.index("          env=dict(", start)
        suites = source[start:end]
        self.assertEqual(suites.count('("history-snapshot",'), 1)
        self.assertIn(
            '("history-snapshot",["cargo","test","--locked","-p",'
            '"motionwright-storage","--lib","history_snapshot_","--","--test-threads=1"]',
            suites,
        )
        for name in SNAPSHOT:
            self.assertIn('"tests::' + name + '"', suites)
        self.assertEqual(suites.count('("late-writer",'), 1)
        self.assertEqual(suites.count('("event-cursor",'), 1)

    def test_case_accounting_is_scoped_and_not_physical_g2(self):
        source = WORKFLOW.read_text(encoding="utf-8")
        self.assertIn('len(report["suites"])==6', source)
        self.assertIn('report["tests_executed"]==11', source)
        self.assertIn('"selected_SQLite_cases":report["tests_executed"]', source)
        self.assertNotIn("REAL_SQLITE_G2", source)
        self.assertNotIn('"G2_selected_tests":report["tests_executed"]', source)
        self.assertIn('"filesystem_SQLite_crash_atomicity":"NOT_ESTABLISHED"', source)


    def test_incremental_sqlite_source_gate_does_not_restamp_formal_acceptance(self):
        workflow = WORKFLOW.read_text(encoding="utf-8")
        g0 = workflow.split("  g0-source-policy:", 1)[1].split(
            "\n  real-sqlite-concurrency:", 1)[0]
        source_step = g0.split(
            "- name: Enforce public source and conformance policies", 1)[1].split(
            "\n      - name: Verify selected SQLite snapshot", 1)[0]
        for policy in ("source_policy", "public_surface_policy"):
            self.assertEqual(source_step.count("tooling/" + policy + ".py"), 1)
        # Formal assessed ledgers are verified separately from incremental G0.
        self.assertNotIn("tooling/acceptance_policy.py", source_step)
        self.assertNotIn("tooling/creative_status_policy.py", source_step)
        formal = (ROOT / ".github/workflows/package-candidate.yml").read_text(
            encoding="utf-8")
        self.assertIn("tooling/acceptance_policy.py", formal)
        self.assertIn("tooling/creative_status_policy.py", formal)


    def test_integrate_push_selects_two_macos_cases_without_replaying_11x2(self):
        source = WORKFLOW.read_text(encoding="utf-8")
        self.assertIn(
            "branches: [main, 'integrate/phase1-final-composition-20261027']",
            source,
        )
        original = source.split("  real-sqlite-concurrency:\n", 1)[1].split(
            "\n  macos-history-export-selected:\n", 1
        )[0]
        selected = source.split("  macos-history-export-selected:\n", 1)[1]
        self.assertIn("os: [windows-latest, macos-latest]", original)
        self.assertIn(
            "if: github.event_name != 'push' || github.ref != "
            "'refs/heads/integrate/phase1-final-composition-20261027'",
            original,
        )
        self.assertIn(
            "if: github.event_name == 'push' && github.ref == "
            "'refs/heads/integrate/phase1-final-composition-20261027'",
            selected,
        )
        self.assertIn("runs-on: macos-latest", selected)
        self.assertIn('test "$RUNNER_OS" = macOS', selected)
        self.assertNotIn("windows-latest", selected)
        self.assertIn(
            "run_one orphan-history "
            "tests::history_refuses_orphan_original_event_created_by_external_sqlite_writer",
            selected,
        )
        self.assertIn(
            "run_one foreign-kind-export "
            "portability::tests::export_rejects_foreign_event_kind_before_publishing_backup",
            selected,
        )
        self.assertIn('"selected_case_count": 2', selected)
        self.assertIn('"status": "PASS_EXACT_TWO"', selected)
        self.assertIn('"formal_G2": "NOT_GRANTED"', selected)
        self.assertIn("if: always()", selected)
        self.assertIn('mkdir -m 700 "$work/evidence"', selected)
        self.assertIn('echo "MW_MACOS_TWO=$work/evidence" >> "$GITHUB_ENV"', selected)
        self.assertIn('echo "CARGO_TARGET_DIR=$work/target" >> "$GITHUB_ENV"', selected)
        self.assertIn("path: ${{ env.MW_MACOS_TWO || 'missing-macos-two-originals' }}", selected)
        self.assertEqual(selected.count("run_one orphan-history "), 1)
        self.assertEqual(selected.count("run_one foreign-kind-export "), 1)


if __name__ == "__main__":
    unittest.main()
