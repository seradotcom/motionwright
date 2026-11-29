"""Bound a source-only Linux package build without claiming installed first-use acceptance."""

from __future__ import annotations

from pathlib import Path
import unittest

from tooling.tests.test_ci_candidate_macos_scope import job_source


ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/package-candidate.yml"
SOURCE_SCOPE = "linux_bundle"


class IsolatedLinuxBundleScopeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")

    def test_manual_choice_is_explicit_and_retains_full_scope(self):
        choices = self.workflow.split("      verification_scope:\n", 1)[1]
        choices = choices.split("      evidence_recipient_spki:\n", 1)[0]
        self.assertEqual(choices.count("          - linux_bundle\n"), 1)
        self.assertIn("          - all\n", choices)

    def test_only_first_exact_development_attempt_defers_formal_ledger(self):
        policy = job_source(self.workflow, "receipt-policy")
        self.assertEqual(policy.count(
            "seradotcom/motionwright:workflow_dispatch:refs/heads/"
            "integrate/phase1-final-composition-20261027:linux_bundle:1)"
        ), 1)
        self.assertIn('"linux_bundle": "dev-linux-bundle-source"', policy)
        self.assertIn('len(required) != 208', policy)
        self.assertIn('row["status"] != "NOT_RUN"', policy)
        self.assertIn('row["independent"] is not False', policy)
        self.assertIn('creative["v05_release_ready"] is not False', policy)
        self.assertIn("python3 tooling/acceptance_policy.py", policy)
        self.assertIn("python3 tooling/creative_status_policy.py", policy)
        self.assertIn("F-G0=NOT_RUN G3=STOP", policy)

    def test_only_linux_unsigned_package_job_is_selected(self):
        for name in ("nsis-source-windows", "windows-contracts", "windows"):
            with self.subTest(name=name):
                self.assertIn("inputs.verification_scope != 'linux_bundle'",
                              job_source(self.workflow, name))
        macos = job_source(self.workflow, "macos")
        self.assertNotIn("inputs.verification_scope == 'linux_bundle'", macos)
        linux = job_source(self.workflow, "linux")
        header = linux.split("    steps:\n", 1)[0]
        self.assertNotIn("inputs.verification_scope != 'linux_bundle'", header)
        self.assertIn("    needs: receipt-policy\n", linux)
        self.assertIn("Build unsigned Linux candidate bundles", linux)
        self.assertIn("Verify actual Linux candidate compiled reviewed registry GLib", linux)
        self.assertIn("grep -Fx 'glib v0.22.11' ci-evidence/glib-compiled-owner-tree.txt", linux)
        originals = linux[linux.index("      - name: Preserve original isolated Linux dependency records"):]
        self.assertIn("ci-evidence/glib-upstream-source.json", originals)
        self.assertIn("ci-evidence/glib-compiled-owner-tree.txt", originals)
        self.assertIn("Record exact Linux candidate artifacts", linux)
        self.assertIn("Inspect extracted Linux packages and launch a rootless AppImage window", linux)
        installed = job_source(self.workflow, "linux-first-use-installed")
        self.assertIn("inputs.verification_scope == 'linux_first_use'", installed)

    def test_aac31_readback_can_use_the_current_linux_package_without_building_renderers(self):
        installed = job_source(self.workflow, "linux-installed-aac31")
        self.assertIn("inputs.verification_scope == 'linux_bundle'", installed)
        self.assertIn("needs.linux.result == 'success'", installed)
        self.assertIn("if: inputs.installed_aac31_bundle_run == ''", installed)
        self.assertIn("name: motionwright-linux-candidate", installed)
        build = installed.split("      - name: Build the locked Native providers", 1)[1]
        readback = build.split('          if [[ -n "$AAC31_RETAINED_RENDER"', 1)[1].split(
            '            exit 0', 1,
        )[0]
        self.assertIn('"$AAC31_RESTORE_SHA256" =~ ^[a-f0-9]{64}$', readback)
        self.assertIn('cargo build --locked -p semwright-daemon -p semwright-cli --bins', readback)
        self.assertNotIn("aac31-retained-package.json", readback)
        self.assertNotIn("motion-canvas-driver", readback)
        self.assertIn('if [[ -n "$AAC31_BUNDLE_RUN" ]]; then', installed)
        self.assertIn('[[ -f "$RUNNER_TEMP/aac31-retained-package.json" ]]', installed)
        self.assertIn('--retained-render-run "$AAC31_RETAINED_RENDER"', installed)

    def test_common_upload_preserves_the_attestation_evidence_allowlist(self):
        import sys
        sys.path.insert(0, str(ROOT / "tooling"))
        import candidate_attestation_input as attestation
        self.assertEqual(Path(attestation.__file__).resolve(),
                         (ROOT / "tooling/candidate_attestation_input.py").resolve())
        linux = job_source(self.workflow, "linux")
        upload = linux.split("          name: motionwright-linux-candidate\n", 1)[1]
        upload = upload.split("          if-no-files-found:", 1)[0]
        evidence = {Path(line.strip()).name for line in upload.splitlines()
                    if line.strip().startswith("ci-evidence/")}
        self.assertEqual(evidence, attestation.KNOWN_EVIDENCE_FILES["linux"])
        originals = linux.split("      - name: Preserve original isolated Linux dependency records\n", 1)[1]
        for name in ("linux-appimage-prelaunch.json", "linux-cargo-binding.json"):
            self.assertIn("            ci-evidence/" + name + "\n", originals)
        self.assertIn("inputs.verification_scope == 'linux_bundle'", originals)

    def test_linux_bundle_prerequisites_require_fresh_indices_within_deadlines(self):
        installer = "tooling/ci_linux_candidate_apt.sh"
        for job, name, packages in (
            ("linux", "Install Linux desktop bundling prerequisites", "libwebkit2gtk-4.1-dev"),
            ("linux-first-use-installed",
             "Install Linux desktop bundling and system Python AT-SPI prerequisites",
             "libwebkit2gtk-4.1-dev"),
            ("linux-first-use-source",
             "Verify Ubuntu AT-SPI MatchRule binding headlessly before any build or UI effect",
             "--no-install-recommends python3-gi gir1.2-atspi-2.0 python3-cryptography"),
        ):
            with self.subTest(job=job):
                step = job_source(self.workflow, job).split("      - name: " + name, 1)[1]
                step = step.split("      - name:", 1)[0]
                self.assertRegex(step, r"(?m)^        timeout-minutes: [1-9][0-9]*$")
                self.assertIn("bash " + installer + " " + packages, step)
                self.assertNotIn("sudo apt-get", step)

        script = (ROOT / installer).read_text(encoding="utf-8")
        self.assertIn("set -euo pipefail", script)
        self.assertIn("https://archive.ubuntu.com/ubuntu/", script)
        update = next(line for line in script.splitlines() if line.rstrip().endswith(" update"))
        install = next(line for line in script.splitlines() if " install -y " in line)
        self.assertIn("--error-on=any update", update)
        self.assertRegex(update, r"timeout .* [1-9][0-9]*s sudo apt-get ")
        self.assertRegex(install, r"timeout .* [1-9][0-9]*s sudo apt-get ")
        self.assertIn('install -y "$@"', install)
        self.assertLess(script.index(update), script.index(install))

    def test_capture_uses_the_same_real_toolchain_cargo_for_metadata_and_build(self):
        linux = job_source(self.workflow, "linux")
        self.assertIn("export RUSTUP_TOOLCHAIN='1.98.1'", linux)
        self.assertIn('rustc_executable="$(rustup which rustc)"', linux)
        self.assertIn('export RUSTC="$rustc_executable"', linux)
        self.assertIn('test "$(dirname "$cargo_executable")" = "$(dirname "$rustc_executable")"', linux)
        self.assertIn('cargo_executable="$(rustup which cargo)"', linux)
        self.assertIn('--expected-source "$GITHUB_SHA" --cargo "$cargo_executable"', linux)
        self.assertIn('-- "$cargo_executable" build --locked --release --bins', linux)
        self.assertNotIn("-- cargo build --locked", linux)

    def test_attestation_remains_full_trusted_scope_only(self):
        attestation = job_source(self.workflow, "attest-candidates")
        self.assertNotIn(SOURCE_SCOPE, attestation)
        self.assertIn("inputs.verification_scope == 'all'", attestation)
        self.assertIn("github.ref == 'refs/heads/main'", attestation)

    def test_closed_source_guards_run_before_selected_package(self):
        policy = job_source(self.workflow, "receipt-policy")
        self.assertIn(
            "python3 -B -m unittest tooling.tests.test_ci_candidate_macos_scope "
            "tooling.tests.test_ci_candidate_linux_scope -v", policy
        )
        self.assertIn("python3 tooling/source_policy.py", policy)
        self.assertIn("python3 tooling/public_surface_policy.py", policy)


if __name__ == "__main__":
    unittest.main()
