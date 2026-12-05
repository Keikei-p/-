"""Focused regression tests for the release environment report."""

from datetime import datetime, timezone
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "tools/production/nico-release-environment.py"
spec = importlib.util.spec_from_file_location("environment_check", SCRIPT)
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class EnvironmentChecks(unittest.TestCase):
    def test_cloud_shell_metadata_failure_never_reports_command_content(self):
        with (
            patch.object(check.shutil, "which", return_value="/fake/gcloud"),
            patch.object(check.subprocess, "run") as run,
        ):
            run.return_value.returncode = 1
            run.return_value.stderr = "service account info is missing 'email' field"
            run.return_value.stdout = "private-token"
            self.assertEqual(check.command("gcloud", "test"), ("ADC_METADATA_INCOMPLETE", ""))

    def test_diagnostic_expires_at_tokyo_midnight(self):
        attempt = "rr005-retry-example"
        proof = {
            "mode": "authenticated-production",
            "attempt": attempt,
            "candidate": check.CANDIDATE,
            "diagnosticSha256": check.DIAGNOSTIC,
            "observedAt": "2026-12-05T14:59:00+00:00",
            "evidenceSha256": "a" * 64,
            "independentReviewSha256": "b" * 64,
            "checks": dict.fromkeys((
                "ownerHandoff", "partnerMembership", "independentUid",
                "currentCountRead", "fourFinanceGetAndListDenied",
            ), "PASS"),
        }
        record = {
            "issue_url": "https://api.github.com/repos/Keikei-p/-/issues/832",
            "user": {"login": "Keikei-p"},
            "body": json.dumps({"preCutoverDiagnostic": proof}),
        }
        self.assertEqual(
            check.diagnostic_status(record, attempt, datetime(2026, 12, 5, 15, tzinfo=timezone.utc), None, None),
            "DIAGNOSTIC_EXPIRED",
        )

    def test_partial_workspace_is_preserved_and_not_ready(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            attempt = "rr005-retry-partial"
            target = root / attempt
            target.mkdir()
            sentinel = target / "functions-journal.json"
            sentinel.write_text("{}")
            self.assertEqual(
                check.journal_status(root, attempt),
                ("ORIGINAL_EVIDENCE_UNAVAILABLE", "INCOMPLETE_PRESERVE_ATTEMPT"),
            )
            self.assertEqual(sentinel.read_text(), "{}")


if __name__ == "__main__":
    unittest.main()
