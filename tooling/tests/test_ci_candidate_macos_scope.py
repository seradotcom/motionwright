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

    def test_retained_ax_scope_is_read_only_and_does_not_build(self) -> None:
        mac = job_source(self.workflow, "macos")
        observe = job_source(self.workflow, "macos-retained-cold-ax")
        self.assertIn("!inputs.observe_retained_macos_cold_ax", mac.split("needs:", 1)[0])
        self.assertIn("inputs.verification_scope == 'macos_bundle'", observe)
        self.assertIn("!inputs.verify_macos_first_use", observe)
        self.assertIn("actions: read", observe)
        self.assertIn("actions/artifacts/15287076721/zip", observe)
        self.assertIn("macos_installed_first_use.py --retained-cold-ax", observe)
        self.assertNotIn("cargo build", observe)
        witness, effects = observe.split("      - name: Verify the retained installation", 1)
        self.assertNotIn("create-intent", witness)
        self.assertIn("        if: inputs.verify_macos_first_use", effects)
        self.assertIn("macos_installed_first_use.py --retained-first-use", effects)
        self.assertIn("path: retained-product-source", witness)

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
