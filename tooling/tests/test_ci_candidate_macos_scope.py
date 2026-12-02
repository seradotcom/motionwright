"""Keep a manual unsigned macOS bundle check separate from acceptance and other OS builds."""

from __future__ import annotations

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/package-candidate.yml"
SCOPE = "macos_bundle"
INTEGRATION_REF = "refs/heads/integrate/phase1-final-composition-20261027"


def job_source(text: str, name: str) -> str:
    match = re.search(r"(?m)^  " + re.escape(name) + r":\n", text)
    if not match:
        raise AssertionError(f"Missing candidate job: {name}")
    next_job = re.search(r"(?m)^  [a-z][a-z0-9-]*:\n", text[match.end():])
    end = match.end() + next_job.start() if next_job else len(text)
    return text[match.start():end]


class IsolatedMacOSBundleScopeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")

    def test_scope_is_explicit_manual_choice(self) -> None:
        options = self.workflow.split("      verification_scope:\n", 1)[1]
        options = options.split("      evidence_recipient_spki:\n", 1)[0]
        self.assertEqual(options.count("          - " + SCOPE + "\n"), 1)
        self.assertIn("          - all\n", options)

    def test_only_exact_canonical_first_attempt_uses_non_acceptance_projection(self) -> None:
        policy = job_source(self.workflow, "receipt-policy")
        admission = (
            "seradotcom/motionwright:workflow_dispatch:"
            + INTEGRATION_REF + ":" + SCOPE + ":1|"
        )
        self.assertEqual(policy.count(admission), 1)
        self.assertIn('"macos_bundle": "dev-macos-bundle-source"', policy)
        self.assertIn(
            "any(row[\"status\"] != \"NOT_RUN\" or row[\"independent\"] is not False",
            policy,
        )
        self.assertIn(
            'or creative["v05_release_ready"] is not False', policy
        )
        self.assertIn("python3 tooling/acceptance_policy.py", policy)
        self.assertIn("python3 tooling/creative_status_policy.py", policy)
        self.assertIn("F-G0=NOT_RUN G3=STOP", policy)

    def test_isolated_scope_skips_windows_and_linux_but_keeps_macos_package(self) -> None:
        for name in ("nsis-source-windows", "windows-contracts", "windows", "linux"):
            with self.subTest(job=name):
                body = job_source(self.workflow, name)
                self.assertIn("inputs.verification_scope != '" + SCOPE + "'", body)
        mac = job_source(self.workflow, "macos")
        self.assertIn(
            "github.event_name != 'workflow_dispatch' || "
            "inputs.verification_scope == 'all' || "
            "inputs.verification_scope == 'macos_bundle'",
            mac,
        )
        self.assertIn("    needs: receipt-policy\n", mac)
        self.assertIn("Build unsigned macOS DMG candidate", mac)
        self.assertIn("Read-only DMG mount, copy application and inspect macOS Mach-O", mac)
        self.assertIn("No unsigned application is force-launched", mac)

    def test_capture_uses_the_same_real_arm64_toolchain_cargo(self) -> None:
        mac = job_source(self.workflow, "macos")
        self.assertIn('test "$(uname -m)" = \'arm64\'', mac)
        self.assertIn("export RUSTUP_TOOLCHAIN='1.98.1'", mac)
        self.assertIn('rustc_executable="$(rustup which rustc)"', mac)
        self.assertIn('export RUSTC="$rustc_executable"', mac)
        self.assertIn('test "$(dirname "$cargo_executable")" = "$(dirname "$rustc_executable")"', mac)
        self.assertIn('cargo_executable="$(rustup which cargo)"', mac)
        self.assertIn('--expected-source "$GITHUB_SHA" --cargo "$cargo_executable"', mac)
        self.assertIn('-- "$cargo_executable" build --locked --release --bins', mac)
        self.assertIn("--target aarch64-apple-darwin", mac)
        self.assertNotIn("-- cargo build --locked", mac)

    def test_receipt_uses_required_arguments_before_optional_capture(self) -> None:
        mac = job_source(self.workflow, "macos")
        receipt = mac.split("      - name: Record exact macOS candidate artifact\n", 1)[1]
        receipt = receipt.split("      - name: ", 1)[0]
        required = 'set -- --git-sha "$GITHUB_SHA" --platform macos'
        optional = 'set -- "$@" --cargo-index '
        invocation = 'python3 tooling/package_receipt.py "$@" --arch "$arch" --artifact "$dmg"'
        self.assertLess(receipt.index(required), receipt.index(optional))
        self.assertLess(receipt.index(optional), receipt.index(invocation))
        self.assertIn("--require-cargo-binding", receipt)
        self.assertNotIn("cargo_args[@]", receipt)

    def test_common_upload_keeps_diagnostics_outside_attestation_subject_inputs(self) -> None:
        import sys
        sys.path.insert(0, str(ROOT / "tooling"))
        import candidate_attestation_input as attestation
        self.assertEqual(Path(attestation.__file__).resolve(),
                         (ROOT / "tooling/candidate_attestation_input.py").resolve())
        mac = job_source(self.workflow, "macos")
        upload = mac.split("          name: motionwright-macos-candidate\n", 1)[1]
        upload = upload.split("          if-no-files-found:", 1)[0]
        evidence = {Path(line.strip()).name for line in upload.splitlines()
                    if line.strip().startswith("ci-evidence/")}
        self.assertEqual(evidence, attestation.KNOWN_EVIDENCE_FILES["macos"])
        originals = mac.split("      - name: Preserve original isolated macOS dependency records\n", 1)[1]
        self.assertIn("inputs.verification_scope == 'macos_bundle'", originals)
        self.assertIn("            ci-evidence/macos-cargo-binding.json\n", originals)
        self.assertNotIn("            target/", originals)
        self.assertNotIn("frontend/archives", originals)

    def test_only_full_candidate_can_trigger_provenance_job(self) -> None:
        attestation = job_source(self.workflow, "attest-candidates")
        self.assertNotIn(SCOPE, attestation)
        self.assertIn("inputs.verification_scope == 'all'", attestation)
        self.assertIn("github.ref == 'refs/heads/main'", attestation)
        self.assertIn("needs: [linux, windows, macos]", attestation)


    def test_installed_first_use_is_explicit_and_uses_the_verified_copy(self) -> None:
        self.assertIn("      verify_macos_first_use:\n", self.workflow[:3000])
        self.assertRegex(
            self.workflow.split("      verify_macos_first_use:\n", 1)[1],
            r"^        description: [^\n]+\n        required: false\n"
            r"        type: boolean\n        default: false\n",
        )
        mac = job_source(self.workflow, "macos")
        before, first_use = mac.split("      - name: Observe installed macOS first use and cold reopen\n", 1)
        self.assertIn("python3 -B tooling/ci_macos_dependency_capture.py verify", before)
        self.assertIn("inputs.verification_scope == 'macos_bundle'", first_use)
        self.assertIn("inputs.verify_macos_first_use", first_use)
        self.assertIn("python3 -B tooling/macos_installed_first_use.py", first_use)
        self.assertIn("name: motionwright-macos-installed-first-use-", first_use)



    def test_first_use_gate_denies_other_contexts_before_accessibility(self) -> None:
        import sys
        sys.path.insert(0, str(ROOT / "tooling"))
        from macos_installed_first_use import admit_runner

        sha = "1" * 40
        expected = {
            "GITHUB_ACTIONS": "true", "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_REPOSITORY": "seradotcom/motionwright", "GITHUB_REF": INTEGRATION_REF,
            "GITHUB_WORKFLOW_REF": (
                "seradotcom/motionwright/.github/workflows/package-candidate.yml@" + INTEGRATION_REF
            ),
            "GITHUB_RUN_ATTEMPT": "1", "GITHUB_JOB": "macos",
            "GITHUB_SHA": sha, "GITHUB_WORKFLOW_SHA": sha, "GITHUB_RUN_ID": "459",
            "RUNNER_ENVIRONMENT": "github-hosted", "MW_MACOS_CANDIDATE_SCOPE": SCOPE,
            "MW_MACOS_VERIFY_FIRST_USE": "true",
        }
        self.assertEqual(admit_runner(expected, "Darwin", "arm64"), (sha, "459"))
        for name in expected:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "not_admitted"):
                admit_runner(dict(expected, **{name: "foreign"}), "Darwin", "arm64")
        with self.assertRaisesRegex(ValueError, "runner_not_admitted"):
            admit_runner(expected, "Darwin", "x86_64")

    def test_fresh_store_uses_the_library_already_opened_by_studio(self) -> None:
        source = (ROOT / "tooling/macos_installed_first_use.py").read_text(encoding="utf-8")
        first = source.split('stage = "launch_first"', 1)[1].split('stage = "launch_cold"', 1)[0]
        self.assertNotIn('press(ui, "Open project library", guard)', first)
        self.assertIn('controls(ui, "Create editable motion example", "AXButton", initial_library)', first)
        self.assertLess(first.index('"create-intent.json"'), first.index('first_ax.perform('))


    def test_cold_accessibility_records_foreign_web_area_without_using_it(self) -> None:
        import sys
        from unittest.mock import Mock

        sys.path.insert(0, str(ROOT / "tooling"))
        from macos_installed_first_use import controls

        ui = Mock()
        ui.top_window.return_value = "window"
        ui.ax.app = "app"
        ui.ax.owns.side_effect = lambda element: element in {"app", "window"}
        ui.ax.element_pid.side_effect = lambda element: {"window": 1, "web": 2}.get(element)
        ui.ax.equal.side_effect = lambda left, right: left == right
        def children(element, attribute="AXChildren"):
            if element == "web":
                self.fail("The observer must not descend into another process")
            return {("app", "AXWindows"): ("window",),
                    ("window", "AXChildren"): ("web",)}.get((element, attribute), ())
        ui.ax.children.side_effect = children
        ui.ax.text.side_effect = lambda element, attribute: {
            ("window", "AXTitle"): "Motionwright", ("window", "AXRole"): "AXWindow",
            ("web", "AXRole"): "AXWebArea",
        }.get((element, attribute), "")
        ui.ax.flag.return_value = False
        ui.ax.value.side_effect = lambda element, attribute: {
            ("web", "AXParent"): "window", ("web", "AXWindow"): "window",
            ("web", "AXTopLevelUIElement"): "unrelated", ("web", "AXLoaded"): "true",
        }.get((element, attribute))
        ui.ax.type_id.return_value = ui.ax.boolean_type
        ui.ax.boolean_value.return_value = True

        observation = {}
        self.assertIsNone(controls(ui, "Motion study", "AXHeading", observation, inspect_boundary=True))
        self.assertEqual(observation["foreign_boundary"], {
            "role": "AXWebArea", "parent_matches": True, "window_matches": True,
            "top_level_matches": False, "loaded": True,
        })
        self.assertFalse(observation["own_web_area"])
        self.assertFalse(observation["exact_target_observed"])
        ui.ax.perform.assert_not_called()

    def test_cold_reopen_reads_heading_only_in_the_attached_web_area(self) -> None:
        import sys
        from unittest.mock import Mock

        sys.path.insert(0, str(ROOT / "tooling"))
        import macos_installed_first_use as first_use

        ui = Mock()
        ui.top_window.return_value = "window"
        ui.await_target.side_effect = lambda lookup, _description: lookup()
        ax = ui.ax
        ax.app = "app"
        ax.owns.side_effect = lambda element: element in {"app", "window"}
        ax.element_pid.side_effect = lambda element: 1 if ax.owns(element) else 2
        ax.equal.side_effect = lambda left, right: left == right
        ax.flag.return_value = False
        ax.actions.return_value = ("AXPress",)
        ax.children.side_effect = lambda element, attribute="AXChildren": {
            ("app", "AXWindows"): ("window",),
            ("window", "AXChildren"): ("group",),
            ("group", "AXChildren"): ("web",),
            ("web", "AXChildren"): ("heading", "button"),
            ("heading", "AXChildren"): ("name",),
        }.get((element, attribute), ())
        attributes = {
            ("window", "AXTitle"): "Motionwright", ("window", "AXRole"): "AXWindow",
            ("group", "AXRole"): "AXGroup", ("web", "AXRole"): "AXWebArea",
            ("heading", "AXRole"): "AXHeading", ("name", "AXRole"): "AXStaticText",
            ("name", "AXValue"): "Motion study", ("button", "AXRole"): "AXButton",
            ("button", "AXTitle"): "Open project library",
        }
        relations = {
            ("group", "AXParent"): "window", ("group", "AXWindow"): "window",
            ("group", "AXTopLevelUIElement"): "window", ("web", "AXParent"): "group",
            ("heading", "AXParent"): "web", ("name", "AXParent"): "heading",
            ("button", "AXParent"): "web",
        }
        ax.text.side_effect = lambda element, key: attributes.get((element, key), "")
        ax.value.side_effect = lambda element, key: relations.get((element, key))

        self.assertEqual(first_use.cold_entry(ui, {}), ("opened", None))
        receipt = {}
        first_use.observe_cold_reopen(ui, lambda: None, receipt)
        self.assertEqual(receipt["cold_entry"], "opened")
        ui.await_target.assert_called_once()
        self.assertEqual(first_use.observe_project(ui, cold=True), "heading")
        self.assertIsNone(first_use.controls(ui, "Open project library", "AXButton", read_attached_heading=True))
        for key in (("group", "AXParent"), ("group", "AXWindow"),
                    ("group", "AXTopLevelUIElement"), ("heading", "AXParent"),
                    ("name", "AXParent")):
            with self.subTest(disconnected=key):
                original = relations[key]
                relations[key] = "unrelated"
                try:
                    self.assertIsNone(first_use.cold_entry(ui, {}))
                finally:
                    relations[key] = original
        attributes[("web", "AXRole")] = "AXGroup"
        self.assertIsNone(first_use.cold_entry(ui, {}))
        diagnostic = {}
        self.assertIsNone(first_use.controls(
            ui, "Motion study", "AXHeading", diagnostic, inspect_boundary=True,
        ))
        self.assertEqual(diagnostic["attached_group_diagnostic"], {
            "roles": {"AXGroup": 2, "AXHeading": 1, "AXButton": 1, "AXStaticText": 1},
            "exact_project_heading_observed": True,
            "exact_saved_project_button_observed": False,
            "exact_library_button_observed": True,
            "refused_edges": 0,
            "budget_reached": False,
        })
        relations[("heading", "AXParent")] = "unrelated"
        self.assertIsNone(first_use.controls(
            ui, "Motion study", "AXHeading", diagnostic, inspect_boundary=True,
        ))
        self.assertFalse(diagnostic["attached_group_diagnostic"]["exact_project_heading_observed"])
        self.assertEqual(diagnostic["attached_group_diagnostic"]["refused_edges"], 1)
        relations[("group", "AXWindow")] = "unrelated"
        diagnostic = {}
        self.assertIsNone(first_use.controls(
            ui, "Motion study", "AXHeading", diagnostic, inspect_boundary=True,
        ))
        self.assertNotIn("attached_group_diagnostic", diagnostic)
        ax.actions.assert_not_called()
        ax.perform.assert_not_called()

    def test_attached_group_diagnostic_uses_bounded_buckets_and_refuses_a_second_pid(self) -> None:
        import sys
        from unittest.mock import Mock

        sys.path.insert(0, str(ROOT / "tooling"))
        from macos_installed_first_use import diagnostic_attached_group

        ax = Mock()
        ax.element_pid.side_effect = lambda element: 3 if element == "foreign" else 2
        ax.equal.side_effect = lambda left, right: left == right
        ax.value.return_value = "group"
        ax.children.side_effect = lambda element: (
            ("foreign", *(f"child-{index}" for index in range(80))) if element == "group" else ()
        )
        ax.text.side_effect = lambda element, key: (
            ("AXGroup" if element == "group" else "other role with arbitrary text")
            if key == "AXRole" else ""
        )

        self.assertEqual(diagnostic_attached_group(ax, "group", 2, float("inf")), {
            "roles": {"AXGroup": 1, "other": 47},
            "exact_project_heading_observed": False,
            "exact_saved_project_button_observed": False,
            "exact_library_button_observed": False,
            "refused_edges": 1,
            "budget_reached": True,
        })
        ax.actions.assert_not_called()
        ax.perform.assert_not_called()

    def test_cold_timeout_keeps_its_result_when_group_diagnostics_are_unavailable(self) -> None:
        import sys
        from unittest.mock import Mock

        sys.path.insert(0, str(ROOT / "tooling"))
        from macos_installed_first_use import observe_cold_reopen

        ui = Mock()
        result = {}
        def timeout(_lookup, _description):
            result["cold_library_ax"]["foreign_child"] = True
            raise TimeoutError("original cold entry")
        ui.await_target.side_effect = timeout
        ui.ax.next_snapshot.side_effect = ValueError("snapshot became unavailable")
        with self.assertRaisesRegex(TimeoutError, "original cold entry"):
            observe_cold_reopen(ui, Mock(), result)
        self.assertEqual(result["cold_phase"], "find_entry")
        self.assertEqual(result["cold_timeout_ax"], {"diagnostic_unavailable": True})
        ui.ax.perform.assert_not_called()

    def test_cold_library_opens_the_current_project_with_its_reopen_label(self) -> None:
        import sys
        from unittest.mock import Mock, call, patch

        sys.path.insert(0, str(ROOT / "tooling"))
        import macos_installed_first_use as first_use

        ui, guard = Mock(), Mock()
        ui.ax.equal.side_effect = lambda left, right: left == right

        def await_control(lookup, description):
            control = lookup()
            if control is None:
                raise TimeoutError(description)
            return control

        ui.await_target.side_effect = await_control
        result = {}

        def controls(_ui, name, role, *args, **kwargs):
            if role == "AXHeading":
                return "saved-head" if result.get("cold_phase") == "observe_project_heading" else None
            names = (name,) if isinstance(name, str) else name
            if "Reopen Motion study" in names and result.get("cold_phase") == "select_saved_project":
                return "current-button"
            return "library-button" if "Open project library" in names else None

        ui.ax.text.return_value = "Reopen Motion study"
        with patch.object(first_use, "controls", side_effect=controls), patch.object(
            first_use, "press_selected_button",
        ) as press:
            first_use.observe_cold_reopen(ui, guard, result)
            self.assertEqual(press.call_args_list, [
                call(ui, "Open project library", "library-button", guard),
                call(ui, "Reopen Motion study", "current-button", guard),
            ])
        self.assertEqual(result["cold_phase"], "heading_verified")

    def test_cold_saved_button_is_reused_only_while_owned(self) -> None:
        import sys
        from unittest.mock import Mock

        sys.path.insert(0, str(ROOT / "tooling"))
        from macos_installed_first_use import observe_cold_reopen

        for owned in (True, False):
            with self.subTest(owned=owned):
                ui = Mock()
                ui.await_target.side_effect = [("saved", "save-button"), "heading"]
                ui.ax.owns.return_value = owned
                ui.ax.text.side_effect = lambda _element, key: {
                    "AXRole": "AXButton", "AXTitle": "Open Motion study",
                }.get(key, "")
                ui.ax.enabled.return_value = True
                ui.ax.actions.return_value = ("AXPress",)
                ui.ax.name.return_value = "AXPress"
                ui.ax.perform.return_value = 0
                result = {}
                if owned:
                    observe_cold_reopen(ui, lambda: None, result)
                    self.assertEqual(ui.await_target.call_count, 2)
                    ui.ax.perform.assert_called_once_with("save-button", "AXPress")
                    self.assertEqual(result["cold_phase"], "heading_verified")
                else:
                    with self.assertRaises(ValueError):
                        observe_cold_reopen(ui, lambda: None, result)
                    ui.ax.perform.assert_not_called()
                    self.assertEqual(result["cold_phase"], "select_saved_project")

    def test_selected_contract_runs_on_every_macos_only_attempt(self) -> None:
        policy = job_source(self.workflow, "receipt-policy")
        self.assertEqual(
            policy.count(
                "python3 -B -m unittest tooling.tests.test_ci_candidate_macos_scope "
                "tooling.tests.test_ci_candidate_linux_scope -v"
            ), 1,
        )


if __name__ == "__main__":
    unittest.main()
