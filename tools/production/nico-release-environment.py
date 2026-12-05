#!/usr/bin/env python3
"""Read-only NICO release environment check. Never runs a release runner."""

import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

PROJECT = "sales-management-cc116"
REPO = "Keikei-p/-"
MAIN = "aabd81b90a09284b032a30009338a75f0456316b"
CANDIDATE = "243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72"
RETRY_HEAD = "144ca91e8c8b73bca162acf54890169ed258f7fb"
DIAGNOSTIC = "bebf426882ccedf2a5e17d410277466e050ac7bfbdcba357e1911facc4f76249"
PLANS = {
    "functionsPlanSha256": "2614071e0537f39ab4832a36c02c3c1bd3f440e828ca6f8fe653a2346ffee8cc",
    "hostingPlanSha256": "ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e",
    "rulesPlanHash": "78825425cc8faea1d05f6434332bb6498a1c8260b15da6a4d4f1e5feb46463ee",
}
PINS = {
    "nico-cloud-shell-operator-003.py": "d65061e3ee77666bc997e6a9a9351bd478aacb083bcea7aa6eddb604c23892b0",
    "nico-release-retry-003.py": "e6b2438ca5b48309620a9ff1fe29926e7f63918dc453d8af36389ec6fab6a005",
}
TOKYO = timezone(timedelta(hours=9))


def command(name, *args):
    executable = shutil.which(name)
    if executable is None:
        return "TOOL_MISSING", ""
    try:
        result = subprocess.run(
            [executable, *args], capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=25, check=False,
        )
    except subprocess.TimeoutExpired:
        return "TIMEOUT", ""
    except OSError:
        return "UNAVAILABLE", ""
    if result.returncode:
        if "service account info is missing 'email' field" in result.stderr:
            return "ADC_METADATA_INCOMPLETE", ""
        return "COMMAND_FAILED", ""
    return "PASS", result.stdout.strip()


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_json(path):
    return json.loads(path.read_bytes())


def check(action):
    try:
        return "PASS" if action() else "MISMATCH"
    except FileNotFoundError:
        return "MISSING_FILE"
    except (OSError, ValueError, TypeError, KeyError):
        return "UNREADABLE_EVIDENCE"


def check_journal(work, original=None):
    journal = read_json(work / "functions-journal.json")
    plan = read_json(work / "functions-plan.json")
    hosting = read_json(work / "hosting-plan.json")
    if (
        journal.get("planHash") != PLANS["functionsPlanSha256"]
        or plan.get("planHash") != PLANS["functionsPlanSha256"]
        or hosting.get("planHash") != PLANS["hostingPlanSha256"]
        or read_json(work / "recovery-complete.json") != PLANS
    ):
        return "PLAN_MISMATCH"
    if (work / "functions-journal.json.lock").exists() or journal.get("pending"):
        return "RECONCILE_REQUIRED"
    if original is None:
        valid = (
            journal.get("rules", {}).get("state") == "ROLLED_BACK"
            and journal.get("done") == []
            and journal.get("inventory") == plan["plan"]["before"]
            and digest(work / "independent-review.json")
            == "ab0a03c88bbb3620f344aed29b1fe003a0d7332aec0ccbb0b938638a0bd045a9"
            and (work / "archive-evidence.json").is_file()
        )
        return "ROLLED_BACK" if valid else "ORIGINAL_STATE_UNVERIFIED"
    if plan != read_json(original / "functions-plan.json") or hosting != read_json(original / "hosting-plan.json"):
        return "PLAN_MISMATCH"
    if journal.get("done") == [] and not journal.get("rules"):
        if journal.get("inventory") != plan["plan"]["before"]:
            return "PLAN_MISMATCH"
        for name in ("archive-evidence.json", "independent-review.json"):
            if digest(work / name) != digest(original / name):
                return "PLAN_MISMATCH"
        return "PREPARED"
    return "EXISTING_ATTEMPT_USE_STATUS"


def journal_status(root, attempt):
    original = root / "rr005"
    target = root / attempt
    if root.is_symlink() or original.is_symlink() or target.is_symlink():
        return "UNSAFE_PATH", "UNSAFE_PATH"
    try:
        previous = check_journal(original)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        previous = "ORIGINAL_EVIDENCE_UNAVAILABLE"
    if not target.exists():
        return previous, "NOT_CREATED"
    try:
        return previous, check_journal(target, original)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return previous, "INCOMPLETE_PRESERVE_ATTEMPT"


def diagnostic_status(record, attempt, now, evidence, review):
    try:
        if record.get("issue_url") != f"https://api.github.com/repos/{REPO}/issues/832":
            return "WRONG_ISSUE"
        if record.get("user", {}).get("login") != "Keikei-p":
            return "OWNER_RECORD_REQUIRED"
        proof = json.loads(record["body"])["preCutoverDiagnostic"]
        if (
            proof.get("mode") != "authenticated-production"
            or proof.get("attempt") != attempt
            or proof.get("candidate") != CANDIDATE
            or proof.get("diagnosticSha256") != DIAGNOSTIC
            or any(proof["checks"].get(k) != "PASS" for k in (
                "ownerHandoff", "partnerMembership", "independentUid",
                "currentCountRead", "fourFinanceGetAndListDenied",
            ))
        ):
            return "DIAGNOSTIC_MISMATCH"
        for path, key in ((evidence, "evidenceSha256"), (review, "independentReviewSha256")):
            if not re.fullmatch(r"[0-9a-f]{64}", proof.get(key, "")):
                return "DIAGNOSTIC_HASH_MISSING"
            if path is not None and check(lambda: digest(path) == proof[key]) != "PASS":
                return "DIAGNOSTIC_HASH_UNVERIFIED"
        observed = datetime.fromisoformat(proof["observedAt"])
        if (
            not observed.tzinfo
            or not timedelta(0) <= now - observed <= timedelta(hours=24)
            or observed.astimezone(TOKYO).date() != now.astimezone(TOKYO).date()
        ):
            return "DIAGNOSTIC_EXPIRED"
        return "CURRENT_HASHES_VERIFIED" if evidence and review else "CURRENT_RECORD_HASH_FIELDS_ONLY"
    except (ValueError, KeyError, TypeError, AttributeError):
        return "INVALID_DIAGNOSTIC_RECORD"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def live_baselines(token):
    opener = build_opener(NoRedirect())
    endpoints = {
        "rulesBaseline": (
            f"https://firebaserules.googleapis.com/v1/projects/{PROJECT}/releases/cloud.firestore",
            lambda result: result["rulesetName"] == f"projects/{PROJECT}/rulesets/dc07784a-18e7-494f-86a8-7326e2988c9e",
        ),
        "hostingBaseline": (
            "https://firebasehosting.googleapis.com/v1beta1/sites/nico-factory/releases?pageSize=1",
            lambda result: result["releases"][0]["version"]["name"] == "sites/nico-factory/versions/5bcb1cbd823f82c3",
        ),
    }
    statuses = {}
    for label, (url, matches) in endpoints.items():
        try:
            req = Request(url, headers={"Authorization": f"Bearer {token}", "x-goog-user-project": PROJECT})
            with opener.open(req, timeout=15) as response:
                statuses[label] = "PASS" if matches(json.load(response)) else "BASELINE_CHANGED"
        except HTTPError as error:
            statuses[label] = f"HTTP_{error.code}"
        except (URLError, OSError, KeyError, IndexError, ValueError, TypeError):
            statuses[label] = "READ_UNVERIFIED"
    return statuses


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path.home() / ".nico-release-003-cloud")
    parser.add_argument("--runner-dir", type=Path, required=True)
    parser.add_argument("--attempt", required=True)
    parser.add_argument("--diagnostic-comment")
    parser.add_argument("--diagnostic-evidence", type=Path)
    parser.add_argument("--muse-review", type=Path)
    parser.add_argument("--live", action="store_true", help="GET only: pinned GitHub refs and Firebase release metadata")
    args = parser.parse_args()
    if not re.fullmatch(r"rr005-retry-[a-z0-9-]{1,32}", args.attempt):
        parser.error("invalid attempt name")
    if args.diagnostic_comment and not re.fullmatch(r"[0-9]+", args.diagnostic_comment):
        parser.error("diagnostic comment must be a numeric ID")
    tools = {name: bool(shutil.which(name)) for name in ("git", "gh", "node", "gcloud", "firebase", "pwsh")}
    nd, version = command("node", "-p", "process.versions.node.split('.')[0]")
    node_status = nd if nd != "PASS" else ("PASS" if version.isdecimal() and int(version) >= 22 else "NODE_22_REQUIRED")
    checkout = args.root / "checkout"
    head, ref = command("git", "-C", str(checkout), "rev-parse", "HEAD")
    dirty, changes = command("git", "--no-optional-locks", "-C", str(checkout), "status", "--porcelain", "--untracked-files=no")
    original, attempt = journal_status(args.root, args.attempt)
    report = {
        "project": PROJECT,
        "scope": "READ_ONLY_NO_DEPLOY",
        "tools": tools,
        "node": node_status,
        "fixedCheckout": "PASS" if head == dirty == "PASS" and ref == MAIN and not changes else "UNVERIFIED",
        "runnerPins": {name: check(lambda: digest(args.runner_dir / name) == expected) for name, expected in PINS.items()},
        "originalJournal": original,
        "newJournal": attempt,
        "productionApproval": "NOT_EVALUATED",
    }
    if args.live:
        remote, sha = command("gh", "api", f"repos/{REPO}/git/ref/heads/main", "--jq", ".object.sha")
        report["githubMain"] = remote if remote != "PASS" else ("PASS" if sha == MAIN else "REF_CHANGED")
        for pr, pin in (("831", CANDIDATE), ("837", RETRY_HEAD)):
            code, sha = command("gh", "api", f"repos/{REPO}/pulls/{pr}", "--jq", ".head.sha")
            report[f"githubPR{pr}"] = code if code != "PASS" else ("PASS" if sha == pin else "REF_CHANGED")
        adc, token = command("gcloud", "auth", "application-default", "print-access-token", "--quiet")
        if adc == "PASS" and (len(token) < 30 or any(c.isspace() for c in token)):
            adc = "ADC_TOKEN_UNUSABLE"
        report["adc"] = adc
        if adc == "PASS":
            report.update(live_baselines(token))
        if args.diagnostic_comment:
            code, body = command("gh", "api", f"repos/{REPO}/issues/comments/{args.diagnostic_comment}")
            try:
                report["diagnostic"] = code if code != "PASS" else diagnostic_status(
                    json.loads(body), args.attempt, datetime.now(timezone.utc), args.diagnostic_evidence, args.muse_review,
                )
            except ValueError:
                report["diagnostic"] = "INVALID_GITHUB_RESPONSE"
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
