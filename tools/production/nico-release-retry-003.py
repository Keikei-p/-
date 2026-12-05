#!/usr/bin/env python3
"""Prepare a new attempt alongside the rolled-back #835 journal."""

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from urllib.request import Request, build_opener
from zoneinfo import ZoneInfo

OPERATOR_SHA256 = "d65061e3ee77666bc997e6a9a9351bd478aacb083bcea7aa6eddb604c23892b0"
DIAGNOSTIC_URL = "https://nico-factory.web.app/finance-boundary-four.html"
BASELINE_DIAGNOSTIC_SHA256 = "bebf426882ccedf2a5e17d410277466e050ac7bfbdcba357e1911facc4f76249"
BASELINE_RULESET = "projects/sales-management-cc116/rulesets/dc07784a-18e7-494f-86a8-7326e2988c9e"
BASELINE_HOSTING = "sites/nico-factory/versions/5bcb1cbd823f82c3"
APPROVAL_ISSUE = "https://api.github.com/repos/Keikei-p/-/issues/832"
APPROVED_FILES = (
    "archive-evidence.json",
    "hosting-plan.json",
    "independent-review.json",
    "recovery-complete.json",
)
MODES = (
    "prepare", "status", "diagnostic-check", "rules-start", "rules-verify",
    "function-stage", "hosting", "rules-reconcile", "function-reconcile",
    "rules-rollback", "function-rollback", "hosting-rollback",
)


def verify_restored_baseline(operator):
    token = operator.run(
        ["gcloud", "auth", "application-default", "print-access-token", "--quiet"],
        capture=True,
    ).decode().strip()
    operator.require(len(token) > 30 and not any(ch.isspace() for ch in token),
                     "OPERATOR_ADC_REQUIRED")
    opener = build_opener(operator.NoRedirect())

    def read(url):
        request = Request(url, headers={"Authorization": "Bearer " + token,
                                        "x-goog-user-project": operator.PROJECT})
        with opener.open(request, timeout=30) as response:
            return json.load(response)

    release = read("https://firebaserules.googleapis.com/v1/projects/"
                   + operator.PROJECT + "/releases/cloud.firestore")
    operator.require(release["rulesetName"] == BASELINE_RULESET, "LIVE_RULES_BASELINE_CHANGED")
    versions = read("https://firebasehosting.googleapis.com/v1beta1/sites/nico-factory/releases?pageSize=1")
    operator.require(len(versions["releases"]) == 1
                     and versions["releases"][0]["version"]["name"] == BASELINE_HOSTING,
                     "LIVE_HOSTING_BASELINE_CHANGED")


def owner_comment(operator, comment_id):
    operator.require(re.fullmatch(r"[0-9]+", comment_id), "OWNER_COMMENT_ID_REQUIRED")
    comment = json.loads(operator.run(
        ["gh", "api", f"repos/{operator.REPO}/issues/comments/{comment_id}"], capture=True))
    operator.require(comment.get("issue_url") == APPROVAL_ISSUE
                     and comment.get("user", {}).get("login") == "Keikei-p",
                     "OWNER_DIAGNOSTIC_RECORD_REQUIRED")
    return json.loads(comment["body"])


def diagnostic_check(operator, comment_id, attempt):
    proof = owner_comment(operator, comment_id)["preCutoverDiagnostic"]
    operator.require(
        proof.get("mode") == "authenticated-production"
        and proof.get("attempt") == attempt
        and proof.get("candidate") == operator.CANDIDATE
        and proof.get("diagnosticSha256") == BASELINE_DIAGNOSTIC_SHA256
        and all(re.fullmatch(r"[0-9a-f]{64}", proof.get(key, ""))
                for key in ("evidenceSha256", "independentReviewSha256"))
        and all(proof.get("checks", {}).get(key) == "PASS"
                for key in ("ownerHandoff", "partnerMembership", "independentUid",
                            "currentCountRead", "fourFinanceGetAndListDenied")),
        "REAL_ACCOUNT_DIAGNOSTIC_NOT_ACCEPTED",
    )
    observed = datetime.fromisoformat(proof["observedAt"])
    now = datetime.now(timezone.utc)
    tokyo = ZoneInfo("Asia/Tokyo")
    operator.require(observed.tzinfo is not None and timedelta(0) <= now - observed <= timedelta(hours=24)
                     and observed.astimezone(tokyo).date() == now.astimezone(tokyo).date(),
                     "DIAGNOSTIC_DATE_EXPIRED")
    with build_opener(operator.NoRedirect()).open(
        Request(DIAGNOSTIC_URL, headers={"Cache-Control": "no-cache"}), timeout=30
    ) as response:
        served = response.read(1024 * 1024 + 1)
    operator.require(operator.digest(served) == BASELINE_DIAGNOSTIC_SHA256,
                     "BASELINE_DIAGNOSTIC_CHANGED")
    print("PRE_CUTOVER_DIAGNOSTIC_ACCEPTED; PRODUCTION_WRITES=0")


def validate_previous(operator, source):
    operator.require(source.is_dir() and not source.is_symlink(), "ORIGINAL_WORKSPACE_REQUIRED")
    journal = operator.read(source / "functions-journal.json")
    plan = operator.read(source / "functions-plan.json")
    operator.require(
        journal.get("rules", {}).get("state") == "ROLLED_BACK"
        and journal.get("done") == [] and not journal.get("pending")
        and journal.get("planHash") == plan.get("planHash") == operator.FUNCTION_PLAN
        and journal.get("inventory") == plan.get("plan", {}).get("before"),
        "PREVIOUS_ROLLBACK_UNVERIFIED",
    )
    operator.require(
        not (source / "functions-journal.json.lock").exists(),
        "PREVIOUS_JOURNAL_LOCKED",
    )
    operator.require(
        operator.digest((source / "independent-review.json").read_bytes()) == operator.AUDIT_SHA
        and operator.read(source / "hosting-plan.json")["planHash"] == operator.HOSTING_PLAN
        and operator.read(source / "recovery-complete.json") == {
            "functionsPlanSha256": operator.FUNCTION_PLAN,
            "hostingPlanSha256": operator.HOSTING_PLAN,
            "rulesPlanHash": operator.RULES_PLAN,
        },
        "PREVIOUS_RELEASE_EVIDENCE_CHANGED",
    )


def prepare(operator, source):
    operator.require(not operator.WORK.exists() and not operator.WORK.is_symlink(),
                     "ATTEMPT_EXISTS_DO_NOT_OVERWRITE")
    validate_previous(operator, source)
    verify_restored_baseline(operator)
    operator.WORK.mkdir(mode=0o700)
    for name in APPROVED_FILES[:-1]:
        shutil.copyfile(source / name, operator.WORK / name)
    operator.run(
        ["node", operator.FUNCTIONS, "plan", str(operator.WORK / "archive-evidence.json"),
         str(operator.PLAN), str(operator.JOURNAL)],
        cwd=operator.CHECKOUT,
    )
    plan = operator.read(operator.PLAN)
    journal = operator.read(operator.JOURNAL)
    operator.require(
        plan == operator.read(source / "functions-plan.json")
        and plan["planHash"] == journal["planHash"] == operator.FUNCTION_PLAN
        and journal["done"] == [] and not journal.get("pending") and not journal.get("rules"),
        "RETRY_PLAN_OR_JOURNAL_MISMATCH",
    )
    validate_previous(operator, source)
    verify_restored_baseline(operator)
    shutil.copyfile(source / APPROVED_FILES[-1], operator.WORK / APPROVED_FILES[-1])
    print("RETRY_WORKSPACE_PREPARED; PRODUCTION_WRITES=0; NOT_APPROVED_FOR_DEPLOY")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operator", type=Path, help="Existing pinned #835 Python operator")
    parser.add_argument("attempt", help="New private directory name, e.g. rr005-retry-20261204")
    parser.add_argument("mode", choices=MODES)
    parser.add_argument("arguments", nargs="*")
    options = parser.parse_args()
    if not re.fullmatch(r"rr005-retry-[a-z0-9-]{1,32}", options.attempt):
        raise RuntimeError("INVALID_ATTEMPT_NAME")

    os.umask(0o077)
    path = options.operator.resolve(strict=True)
    if hashlib.sha256(path.read_bytes()).hexdigest() != OPERATOR_SHA256:
        raise RuntimeError("OPERATOR_HASH_MISMATCH")
    spec = importlib.util.spec_from_file_location("nico_original_operator", path)
    operator = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(operator)
    operator.require(operator.CHECKOUT.is_dir() and not operator.CHECKOUT.is_symlink(),
                     "EXISTING_APPROVED_CHECKOUT_REQUIRED")
    operator.ensure_checkout()
    source = operator.WORK
    operator.WORK = operator.ROOT / options.attempt
    operator.PLAN = operator.WORK / "functions-plan.json"
    operator.JOURNAL = operator.WORK / "functions-journal.json"
    operator.HOST = operator.WORK / "hosting-plan.json"
    operator.require(not operator.WORK.is_symlink(), "ATTEMPT_PATH_IS_SYMLINK")
    if options.mode == "prepare":
        operator.require(not options.arguments, "UNEXPECTED_ARGUMENT")
        prepare(operator, source)
    elif options.mode == "diagnostic-check":
        operator.require(len(options.arguments) == 1, "DIAGNOSTIC_COMMENT_REQUIRED")
        diagnostic_check(operator, options.arguments[0], options.attempt)
    elif options.mode == "rules-start":
        operator.require(len(options.arguments) == 2, "DIAGNOSTIC_AND_APPROVAL_COMMENTS_REQUIRED")
        proof_id, approval_id = options.arguments
        diagnostic_check(operator, proof_id, options.attempt)
        approval = owner_comment(operator, approval_id)
        cost = approval.get("costJpy", {})
        legacy_cost = (
            "mode" not in cost and cost.get("remainingWithRollback") == 350
            and cost.get("approvedCeiling") == 500
        )
        paid_cost = (
            options.attempt == "rr005-retry-20261205"
            and cost.get("mode") == "paid-no-free-minutes"
            and cost.get("remainingWithRollback") == 1502
            and cost.get("approvedCeiling") == 1700
        )
        operator.require(
            approval.get("releaseReadiness") == {
                "attempt": options.attempt, "diagnosticCommentId": proof_id,
            } and (legacy_cost or paid_cost)
            and approval.get("rulesCutover", {}).get("originals", {}).get("maxDocuments") == 1000,
            "RETRY_APPROVAL_DOES_NOT_MATCH_ATTEMPT",
        )
        operator.operate("rules-window", [approval_id])
        operator.operate("rules-apply", [approval_id])
    else:
        operator.operate(options.mode, options.arguments)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as exc:
        message = str(exc)
        safe = message if re.fullmatch(r"[A-Z0-9_]+", message) else "RETRY_OPERATOR_UNVERIFIED"
        print(f"STOP {safe}. Preserve both journals and inspect before retrying.", file=sys.stderr)
        sys.exit(1)
