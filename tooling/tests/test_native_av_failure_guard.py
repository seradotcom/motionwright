"""v0.1 synthetic *negative* tests for native renderer failure redaction.

These tests use private-looking fabricated text. They are not actual media
or a reproduced provider failure and cannot promote release acceptance.
"""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from native_av_failure_guard import (
    NativeCommandFailure, classify_native_command_failure,
)
import native_av_master_e2e


PRIVATE = (
    "job_ref=mc1:original-private-provider:render-123 "
    "ticket=super-secret-credential /home/owner/private/video.mp4"
)


def failure_bytes() -> bytes:
    return json.dumps({
        "native_render_e2e": "FAIL",
        "error": {
            "code": "Unavailable",
            "outcome_known": False,
            "message": "Native render failed. " + PRIVATE,
        },
        "receipts": [
            {
                "command": "driver.motion-canvas.render.start",
                "stage": "completed",
                "payload": {"result": {"data": {"job_ref": PRIVATE}}},
            },
            {
                "command": "driver.motion-canvas.render.status",
                "stage": "outcome_unknown",
                "payload": {"error": {
                    "code": "Timeout",
                    "message": "Command timed out: " + PRIVATE,
                }},
            },
            {
                "command": "driver.motion-canvas.render.status",
                "stage": "failed_known",
                "payload": {"error": {
                    "code": "Unavailable",
                    "message": "Provider capability generation is inactive. " + PRIVATE,
                }},
            },
        ],
        "opaque_provider_session": PRIVATE,
        "user_output_paths": ["/home/owner/private/video.mp4"],
    }).encode()


class NativeAVFailureRedactionTests(unittest.TestCase):
    def assert_closed(self, report: dict) -> None:
        exposed = json.dumps(report, sort_keys=True)
        for private in (PRIVATE, "super-secret", "owner/private",
                        "render-123", "original-private-provider"):
            self.assertNotIn(private, exposed)
        self.assertEqual(report["result"], "FAIL")
        self.assertIs(report["terminal_native_result_verified"], False)
        self.assertIs(report["decoded_media_verified"], False)
        self.assertIs(report["automatically_restarted_mutating_render"], False)
        self.assertIs(report["raw_cli_output_in_diagnostic"], False)
        self.assertIs(report["raw_argv_in_diagnostic"], False)
        self.assertIs(report["owner_connection_disclosed"], False)
        self.assertIs(report["native_job_references_disclosed"], False)
        self.assertIs(report["requires_original_job_owner_reconciliation"], True)

    def test_real_failure_shape_classified_but_private_journal_never_exposed(self) -> None:
        report = classify_native_command_failure(
            stdout=b"", stderr=failure_bytes(), exit_code=1)
        self.assert_closed(report)
        self.assertEqual(report["reason"], "provider_generation_inactive")
        self.assertEqual(report["source_outcome"], "UNKNOWN")
        self.assertEqual(report["reported_error_code"], "Unavailable")
        self.assertEqual(report["original_render_start_receipts_observed"], 1)
        self.assertIs(report["read_only_status_timeout_observed"], True)
        self.assertIs(report["read_only_status_unavailable_observed"], True)
        self.assertIs(report["provider_generation_inactive_observed"], True)

    def test_command_failure_exception_never_prints_private_output_or_argv(self) -> None:
        command = ["/home/owner/private/render", PRIVATE]
        with patch.object(
            native_av_master_e2e.subprocess, "run",
            return_value=SimpleNamespace(
                returncode=1, stdout=b"", stderr=failure_bytes(),
            ),
        ):
            with self.assertRaises(NativeCommandFailure) as caught:
                native_av_master_e2e.run_json(
                    command, env={"SUPER_SECRET": PRIVATE})
        self.assert_closed(caught.exception.diagnostic)
        self.assertNotIn(PRIVATE, str(caught.exception))
        self.assertNotIn("owner/private", str(caught.exception))
        self.assertNotIn("render-123", str(caught.exception))
        self.assertEqual(caught.exception.diagnostic["source_outcome"], "UNKNOWN")

    def test_timeout_never_prints_argv_or_declares_mutating_retry(self) -> None:
        with patch.object(
            native_av_master_e2e.subprocess, "run",
            side_effect=subprocess.TimeoutExpired([PRIVATE], 3),
        ):
            with self.assertRaises(NativeCommandFailure) as caught:
                native_av_master_e2e.run_json([PRIVATE], env={})
        self.assert_closed(caught.exception.diagnostic)
        self.assertEqual(caught.exception.diagnostic["reason"], "command_deadline")
        self.assertEqual(caught.exception.diagnostic["source_outcome"], "UNKNOWN")
        self.assertNotIn(PRIVATE, str(caught.exception))

    def test_malformed_native_json_fails_closed(self) -> None:
        report = classify_native_command_failure(
            stdout=b"", stderr=b"{ private paths not JSON " + PRIVATE.encode(),
            exit_code=1)
        self.assert_closed(report)
        self.assertEqual(report["reason"], "malformed_native_failure_response")

    def test_oversized_native_failure_is_never_truncated_and_forwarded(self) -> None:
        report = classify_native_command_failure(
            stdout=b"", stderr=PRIVATE.encode() * 10000, exit_code=1)
        self.assert_closed(report)
        self.assertEqual(report["reason"], "oversized_native_failure_response")

    def test_unknown_error_code_not_promoted_or_reproduced(self) -> None:
        raw = json.dumps({
            "error": {
                "code": PRIVATE,
                "outcome_known": False,
                "message": PRIVATE,
            },
            "receipts": [],
        }).encode()
        report = classify_native_command_failure(
            stdout=b"", stderr=raw, exit_code=1)
        self.assert_closed(report)
        self.assertEqual(report["reported_error_code"], "OtherOrMissing")
        self.assertEqual(report["source_outcome"], "UNKNOWN")

    def test_sdk_error_code_vocabulary_does_not_promote_outcome(self) -> None:
        # Canonical e64 ErrorCode wire vocabulary. This is diagnostic
        # classification only; a typed code is never native media evidence.
        sdk_codes = (
            "Unsupported", "Unavailable", "PermissionDenied", "ConsentRequired",
            "PolicyDenied", "NotFound", "AmbiguousTarget", "StaleReference",
            "BackendFailed", "Timeout", "InvalidArgument", "PluginProtocolError",
            "SandboxDenied", "Conflict", "Cancelled", "Internal",
            "ProtocolMismatch", "ResourceExhausted",
        )
        for code in sdk_codes:
            for outcome_known in (False, True):
                for acknowledged in (False, True):
                    with self.subTest(code=code, outcome_known=outcome_known,
                                      acknowledged=acknowledged):
                        receipts = []
                        if acknowledged:
                            receipts.append({
                                "command": "driver.motion-canvas.render.start",
                                "stage": "completed",
                                "request_id": "synthetic-vocabulary-original",
                                "payload": {"result": {"data": {"job_ref": PRIVATE}}},
                            })
                        raw = json.dumps({
                            "error": {"code": code, "outcome_known": outcome_known,
                                      "message": PRIVATE},
                            "receipts": receipts,
                        }).encode()
                        report = classify_native_command_failure(
                            stdout=raw, stderr=b"", exit_code=1)
                        self.assert_closed(report)
                        self.assertEqual(report["reported_error_code"], code)
                        self.assertEqual(
                            report["source_outcome"],
                            "UNKNOWN" if acknowledged or not outcome_known or code == "Timeout"
                            else "FAILED_NOT_MEDIA_VERIFIED",
                        )

    def test_non_sdk_error_code_spellings_and_types_stay_redacted(self) -> None:
        for code in (
            "InvalidArguments", "Unknown", "invalidargument", "TIMEOUT",
            "OtherOrMissing", PRIVATE, None, 17, True, [], {},
        ):
            for outcome_known in (False, True):
                with self.subTest(code=code, outcome_known=outcome_known):
                    raw = json.dumps({
                        "error": {"code": code, "outcome_known": outcome_known,
                                  "message": PRIVATE},
                        "receipts": [],
                    }).encode()
                    report = classify_native_command_failure(
                        stdout=raw, stderr=b"", exit_code=1)
                    self.assert_closed(report)
                    self.assertEqual(report["reported_error_code"], "OtherOrMissing")
                    self.assertEqual(
                        report["source_outcome"],
                        "FAILED_NOT_MEDIA_VERIFIED" if outcome_known else "UNKNOWN",
                    )

    def test_status_failure_without_proof_stays_unverified(self) -> None:
        raw = json.dumps({
            "error": {"code": "Unavailable", "outcome_known": True,
                      "message": PRIVATE},
            "receipts": [{"command": "driver.motion-canvas.render.status",
                          "stage": "failed_known",
                          "payload": {"error": {"code": "Unavailable",
                                               "message": PRIVATE}}}],
        }).encode()
        report = classify_native_command_failure(
            stdout=b"", stderr=raw, exit_code=1)
        self.assert_closed(report)
        self.assertEqual(report["source_outcome"], "FAILED_NOT_MEDIA_VERIFIED")
        self.assertFalse(report["provider_generation_inactive_observed"])

    def test_successful_json_command_unchanged(self) -> None:
        with patch.object(native_av_master_e2e.subprocess, "run",
                          return_value=SimpleNamespace(
                              returncode=0, stdout=b'{"ok":true}', stderr=b"",
                          )):
            self.assertEqual(
                native_av_master_e2e.run_json(["safe-cli"], env={}),
                {"ok": True},
            )

    def test_bad_success_json_never_echoes_private_output(self) -> None:
        with patch.object(native_av_master_e2e.subprocess, "run",
                          return_value=SimpleNamespace(
                              returncode=0, stdout=PRIVATE.encode(),
                              stderr=b"",
                          )):
            with self.assertRaises(NativeCommandFailure) as caught:
                native_av_master_e2e.run_json([PRIVATE], env={})
        self.assertNotIn(PRIVATE, str(caught.exception))
        self.assert_closed(caught.exception.diagnostic)


    def test_native_success_ambiguous_or_nonfinite_json_never_certifies_media(self) -> None:
        documents = [
            b'{"completed":true,"completed":false}',
            b'{"result":{"verified":true,"verified":false}}',
            b'{"result":NaN}',
            b'{"result":Infinity}',
            b'{"result":1e999}',
            b'{"result":not-json}',
        ]
        for response in documents:
            with self.subTest(response=response[:36]):
                with patch.object(native_av_master_e2e.subprocess, "run",
                                  return_value=SimpleNamespace(
                                      returncode=0, stdout=response,
                                      stderr=PRIVATE.encode(),
                                  )):
                    with self.assertRaises(NativeCommandFailure) as caught:
                        native_av_master_e2e.run_json([PRIVATE], env={})
                self.assert_closed(caught.exception.diagnostic)
                self.assertEqual(
                    caught.exception.diagnostic["reason"],
                    "malformed_native_success_response",
                )
                self.assertEqual(caught.exception.diagnostic["source_outcome"], "UNKNOWN")
                self.assertNotIn(PRIVATE, str(caught.exception))

    def test_native_success_oversize_fails_without_forwarding_payload(self) -> None:
        oversized = b'{"receipt":"' + b'a' * (2 * 1024 * 1024) + b'"}'
        with patch.object(native_av_master_e2e.subprocess, "run",
                          return_value=SimpleNamespace(
                              returncode=0, stdout=oversized, stderr=b"",
                          )):
            with self.assertRaises(NativeCommandFailure) as caught:
                native_av_master_e2e.run_json([PRIVATE], env={})
        self.assert_closed(caught.exception.diagnostic)
        self.assertEqual(
            caught.exception.diagnostic["reason"],
            "oversized_native_success_response",
        )
        self.assertEqual(caught.exception.diagnostic["source_outcome"], "UNKNOWN")
        self.assertNotIn("receipt", str(caught.exception))

    def test_ambiguous_failure_json_cannot_forge_typed_provider_cause(self) -> None:
        # Two contradictory error states in one envelope must never allow the
        # parser's last-key-wins behavior to invent an original-job outcome.
        ambiguous = (b'{"error":{"code":"Timeout","outcome_known":false,'
                     b'"outcome_known":true,"message":"Provider capability '
                     b'generation is inactive"}}')
        report = classify_native_command_failure(
            stdout=ambiguous, stderr=b"", exit_code=1
        )
        self.assert_closed(report)
        self.assertEqual(report["reason"], "malformed_native_failure_response")
        self.assertEqual(report["reported_error_code"], "OtherOrMissing")
        self.assertFalse(report["provider_generation_inactive_observed"])


class MotionFailureClassDiagnosticTests(unittest.TestCase):
    def classify(self, message):
        from native_av_failure_guard import classify_native_command_failure
        envelope = {"error": {"code": "BackendFailed", "message": message, "outcome_known": True}, "receipts": []}
        return classify_native_command_failure(
            stdout=json.dumps(envelope).encode(), stderr=b"", exit_code=1,
        )

    def test_allowlisted_motion_category_is_reported(self):
        report = self.classify("Motion Canvas segment 2 render failed (category: browser_launch)")
        self.assertEqual(report["reported_motion_failure_class"], "browser_launch")

    def test_unknown_category_is_never_echoed(self):
        report = self.classify("Motion Canvas segment 1 render failed (category: secret_path_x)")
        self.assertEqual(report["reported_motion_failure_class"], "unclassified")

    def test_free_text_messages_add_no_motion_category(self):
        report = self.classify("Motion Canvas segment 1 render failed (category: browser_launch) /home/x")
        self.assertNotIn("reported_motion_failure_class", report)
        self.assertNotIn("reported_motion_failure_class", self.classify("anything else"))

    def test_failure_message_names_only_closed_values(self):
        from native_av_failure_guard import NativeCommandFailure
        report = self.classify("Motion Canvas segment 1 render failed (category: vite_build)")
        text = str(NativeCommandFailure(report))
        self.assertIn("motion_failure_class=vite_build", text)
        self.assertIn("error_code=BackendFailed", text)

    def test_message_is_fingerprinted_never_echoed(self):
        import hashlib
        from native_av_failure_guard import NativeCommandFailure
        report = self.classify("Stale revision 42 at /home/private/x")
        self.assertEqual(report["reported_message_fingerprint"],
                         hashlib.sha256(b"Stale revision 42 at /home/private/x").hexdigest()[:16])
        self.assertEqual(report["reported_message_shape_fingerprint"],
                         hashlib.sha256(b"Stale revision # at /home/private/x").hexdigest()[:16])
        self.assertNotIn("private", str(NativeCommandFailure(report)))

    def test_failed_protocol_steps_are_named_with_closed_codes_only(self):
        from native_av_failure_guard import classify_native_command_failure
        receipts = [
            {"command": "driver.motion-canvas.render.start", "stage": "failed",
             "payload": {"error": {"code": "Conflict", "message": "secret"}}},
            {"command": "/home/x evil", "stage": "failed",
             "payload": {"error": {"code": "Weird"}}},
        ]
        envelope = {"error": {"code": "Conflict", "message": "m", "outcome_known": True}, "receipts": receipts}
        report = classify_native_command_failure(
            stdout=json.dumps(envelope).encode(), stderr=b"", exit_code=1)
        self.assertEqual(report["failed_receipt_commands"], ["driver.motion-canvas.render.start:Conflict"])

    def test_upstream_fingerprints_are_forwarded_only_when_hex(self):
        from native_av_failure_guard import classify_native_command_failure
        prints = {"full": "0123456789abcdef", "shape": "fedcba9876543210",
                  "prefixes": ["00112233aabbccdd"]}
        envelope = {"error": {"code": "Conflict", "outcome_known": True,
                              "message_fingerprints": prints}, "receipts": []}
        report = classify_native_command_failure(
            stdout=json.dumps(envelope).encode(), stderr=b"", exit_code=1)
        self.assertEqual(report["reported_message_fingerprint"], "0123456789abcdef")
        self.assertEqual(report["reported_message_prefix_fingerprints"], ["00112233aabbccdd"])
        prints["shape"] = "/home/private"
        report = classify_native_command_failure(
            stdout=json.dumps(envelope).encode(), stderr=b"", exit_code=1)
        self.assertNotIn("reported_message_fingerprint", report)


if __name__ == "__main__":
    unittest.main()
