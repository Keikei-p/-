#!/usr/bin/env python3
"""Prepare only the review draft for the frozen #834 release.
No network requests, Firebase changes, approval posting, or credential reads.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path

BASE = Path(__file__).resolve().parents[2] / "docs/release-handoff/2026-12-03"
AUDIT = "ab0a03c88bbb3620f344aed29b1fe003a0d7332aec0ccbb0b938638a0bd045a9"
CANDIDATE = "243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def build():
    template = json.loads((BASE / "owner-approval-incomplete.json").read_bytes())
    audit_bytes = (BASE / "independent-review.json").read_bytes()
    evidence_bytes = (BASE / "compatibility-evidence-aggregate.json").read_bytes()
    audit = json.loads(audit_bytes)
    evidence = json.loads(evidence_bytes)
    if (digest(audit_bytes) != AUDIT or audit["candidate"] != CANDIDATE
        or audit["result"] != "PASS" or audit["blockingFindings"]
        or not all(x == "PASS" for x in audit["checks"].values())
        or template["candidate"] != CANDIDATE
        or template["functionsPlanSha256"] != audit["functionsPlanSha256"]
        or template["rulesCutover"]["rulesPlanHash"] != audit["rulesPlanHash"]
        or evidence["auditSha256"] != AUDIT or evidence["candidate"] != CANDIDATE
        or evidence["reviewedMain"] != template["rulesCutover"]["reviewedMainSha"]
        or [x["commentId"] for x in evidence["statements"]] != [7367543025,7371234029,7372115689,7372193574]):
        raise ValueError("FROZEN_EVIDENCE_MISMATCH")
    # Hash the actual new aggregate, not a claimed original receipt.
    # The operator must verify this aggregation is acceptable before final approval.
    template["rulesCutover"]["compatibility"]["evidenceSha256"] = digest(evidence_bytes)
    template["rulesCutover"]["exclusiveWindow"] = False
    template["rulesCutover"]["originals"]["exclusiveBusinessWriteWindow"] = False
    template["costJpy"]["freeTier"]["exclusiveBudgetWindow"] = False
    template["costJpy"]["fxEvidenceSha256"] = None
    template["costJpy"]["taxEvidenceSha256"] = None
    template["costJpy"]["asOf"] = None
    template["rulesCutover"]["originals"]["reviewedAt"] = None
    template["rulesCutover"]["originals"]["maxDocuments"] = None
    # Historical cost observations cannot be treated as fresh, even if recorded.
    return template


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--output", required=True, type=Path,
                   help="New draft JSON file inside an authorized private directory")
    args = p.parse_args()
    os.umask(0o077)
    output = args.output.expanduser()
    parent = output.parent
    if not parent.is_dir() or parent.stat().st_mode & 0o077:
        raise SystemExit("STOP: use an existing private 0700 directory")
    with output.open("xb") as f:
        f.write((json.dumps(build(), indent=2) + "\n").encode())
    print("DRAFT_CREATED_NOT_EXECUTABLE")
    print("Missing: actual current FX/tax/billing evidence and timestamps; actual document ceiling and review time; live exclusive business/build window; Owner formal issue comment.")
    print("No approved production change has been executed.")


if __name__ == "__main__":
    main()
