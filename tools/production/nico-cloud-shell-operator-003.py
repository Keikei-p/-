#!/usr/bin/env python3
"""Portable operator for the frozen NICO release. No credentials in Git.
Run on an authenticated Linux Cloud Shell; recovery is GET-only.
The original reviewed Node runners retain all production write gates.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.parse
import urllib.request
import zipfile

MAIN = "aabd81b90a09284b032a30009338a75f0456316b"
CANDIDATE = "243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72"
BASE = "23f0f2d52be3590afe3dc0433fa037a51501be99"
AUDIT_COMMIT = "3050bb7e67e5007fd08066fe4cad6edbcc86cd35"
AUDIT_SHA = "ab0a03c88bbb3620f344aed29b1fe003a0d7332aec0ccbb0b938638a0bd045a9"
FUNCTION_PLAN = "2614071e0537f39ab4832a36c02c3c1bd3f440e828ca6f8fe653a2346ffee8cc"
HOSTING_PLAN = "ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e"
RULES_PLAN = "78825425cc8faea1d05f6434332bb6498a1c8260b15da6a4d4f1e5feb46463ee"
LOCK_SHA = "d5aac49f35f465be5ac6770368faa9bc6ea8aac239b23ebc6fb1668cb20fce50"
PROJECT = "sales-management-cc116"
REPO = "Keikei-p/-"
URL = "https://github.com/" + REPO + ".git"
ROOT = Path.home() / ".nico-release-003-cloud"
CHECKOUT = ROOT / "checkout"
WORK = ROOT / "rr005"
PLAN = WORK / "functions-plan.json"
JOURNAL = WORK / "functions-journal.json"
HOST = WORK / "hosting-plan.json"
FUNCTIONS = "tools/production/nico-release-003-functions.mjs"
RULES = "tools/production/nico-release-003-rules.mjs"


def require(ok, code):
    if not ok:
        raise RuntimeError(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def run(args, capture=False, env=None, cwd=None):
    return subprocess.run(args, cwd=cwd, env=env, check=True,
                          stdout=subprocess.PIPE if capture else None,
                          stderr=subprocess.DEVNULL if capture else None).stdout


def git(*args, capture=True):
    return run(["git", *args], capture=capture, cwd=CHECKOUT)


def read(path):
    return json.loads(path.read_bytes())


def exclusive(path, data):
    with path.open("xb") as f:
        f.write(data)


def js(value):
    return (json.dumps(value, indent=2) + "\n").encode()


def ensure_checkout():
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, exist_ok=True)
    require(not ROOT.is_symlink() and ROOT.stat().st_mode & 0o077 == 0, "PRIVATE_HOME_REQUIRED")
    run(["gh", "auth", "status"], capture=True)
    require(int(run(["node", "-p", "process.versions.node.split('.')[0]"], True)) >= 22, "NODE_22_REQUIRED")
    if not CHECKOUT.exists():
        run(["git", "clone", "--single-branch", "--branch", "main", URL, str(CHECKOUT)])
    require(git("remote", "get-url", "origin").decode().strip() == URL, "REMOTE_MISMATCH")
    require(git("rev-parse", "HEAD").decode().strip() == MAIN, "REVIEWED_MAIN_CHANGED")
    require(git("branch", "--show-current").decode().strip() == "main", "MAIN_CHECKOUT_REQUIRED")
    require(not git("status", "--porcelain", "--untracked-files=no").strip(), "CLEAN_CHECKOUT_REQUIRED")
    remote = json.loads(run(["gh", "api", f"repos/{REPO}/git/ref/heads/main"], True))
    require(remote["object"]["sha"] == MAIN, "REMOTE_MAIN_MOVED")
    git("fetch", "--no-tags", "origin", CANDIDATE, BASE, AUDIT_COMMIT, capture=False)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def recover():
    # Never replace a journal, including an incomplete recovery.
    require(not WORK.exists(), "EXISTING_STATE_DO_NOT_OVERWRITE")
    token = run(["gcloud", "auth", "application-default", "print-access-token", "--quiet"], True).decode().strip()
    require(len(token) > 30 and not any(c.isspace() for c in token), "OPERATOR_ADC_REQUIRED")
    opener = urllib.request.build_opener(NoRedirect())
    def get(url, binary=False):
        u = urllib.parse.urlsplit(url)
        require(u.scheme == "https" and u.netloc in ("storage.googleapis.com", "firebaserules.googleapis.com"), "UNAPPROVED_READ")
        req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "x-goog-user-project": PROJECT}, method="GET")
        with opener.open(req, timeout=60) as response:
            data = response.read(20 * 1024 * 1024 + 1)
        require(len(data) <= 20 * 1024 * 1024, "RESPONSE_TOO_LARGE")
        return data if binary else json.loads(data)

    lock_bytes = (CHECKOUT / "tools/production/nico-release-003-functions-lock.json").read_bytes()
    require(digest(lock_bytes) == LOCK_SHA, "PACKAGE_PIN_CHANGED")
    lock = json.loads(lock_bytes)
    pr = json.loads(run(["gh", "api", f"repos/{REPO}/pulls/831"], True))
    require(pr["head"]["sha"] == CANDIDATE, "CANDIDATE_CHANGED")
    audit = git("show", AUDIT_COMMIT + ":docs/release-handoff/2026-12-03/independent-review.json")
    require(digest(audit) == AUDIT_SHA, "AUDIT_BYTES_CHANGED")
    active = get(f"https://firebaserules.googleapis.com/v1/projects/{PROJECT}/releases/cloud.firestore")
    baseline = f"projects/{PROJECT}/rulesets/dc07784a-18e7-494f-86a8-7326e2988c9e"
    require(active["rulesetName"] == baseline, "RULES_ALREADY_CHANGED_RECOVERY_STOP")
    old = get("https://firebaserules.googleapis.com/v1/" + baseline)
    source = old["source"]["files"]
    require(len(source) == 1 and source[0]["name"] == "firestore.rules", "RULES_SOURCE_MISMATCH")
    data = source[0]["content"].encode()
    blob = hashlib.sha1(("blob " + str(len(data)) + "\0").encode() + data).hexdigest()
    require(blob == "6d3f165791188394d473417414e34208cd56bae6", "RULES_BASELINE_BLOB_CHANGED")
    storage = "https://storage.googleapis.com/storage/v1/b/" + lock["bucket"]
    meta = get(storage)
    require(str(meta["projectNumber"]) == lock["number"] and meta["iamConfiguration"]["publicAccessPrevention"] == "enforced" and meta["iamConfiguration"]["uniformBucketLevelAccess"]["enabled"] is True, "PRIVATE_BUCKET_REQUIRED")
    pins = {x["generation"] for x in lock["packages"]}
    matches = {g: [] for g in pins}
    page = ""
    seen = set()
    while True:
        require(page not in seen, "PAGE_LOOP")
        seen.add(page)
        params = {"versions": "true", "fields": "nextPageToken,items(name,generation)"}
        if page:
            params["pageToken"] = page
        items = get(storage + "/o?" + urllib.parse.urlencode(params))
        for item in items.get("items", []):
            if item["generation"] in pins:
                matches[item["generation"]].append(item["name"])
        page = items.get("nextPageToken", "")
        if not page:
            break

    def archive(source, sha, size=None):
        require(source["bucket"] == lock["bucket"] and re.fullmatch(r"\d+", source["generation"]), "INVALID_ARCHIVE_PIN")
        url = storage + "/o/" + urllib.parse.quote(source["object"], safe="") + "?generation=" + source["generation"]
        m = get(url)
        require(m["bucket"] == source["bucket"] and m["name"] == source["object"] and str(m["generation"]) == source["generation"], "ARCHIVE_IDENTITY_MISMATCH")
        b = get(url + "&alt=media", True)
        require(len(b) == int(m["size"]) and (size is None or len(b) == size) and digest(b) == sha, "ARCHIVE_DIGEST_MISMATCH")
        return b

    packages = {}
    for spec in lock["packages"]:
        names = matches[spec["generation"]]
        require(len(names) == 1, "GENERATION_NOT_UNIQUE")
        source = {"bucket": lock["bucket"], "object": names[0], "generation": spec["generation"]}
        b = archive(source, spec["sha256"], spec["size"])
        with zipfile.ZipFile(io.BytesIO(b)) as z:
            found = set()
            for info in z.infolist():
                name = info.filename.replace("\\", "/")
                if name.endswith("/"):
                    require(any(k.startswith(name) for k in spec["entries"]), "UNEXPECTED_ZIP_DIRECTORY")
                    continue
                require(name in spec["entries"] and name not in found, "UNEXPECTED_ZIP_ENTRY")
                require(digest(z.read(info)) == spec["entries"][name]["sha256"], "ZIP_ENTRY_CHANGED")
                found.add(name)
            require(found == set(spec["entries"]), "ZIP_ENTRY_MISSING")
        packages[spec["name"]] = source
    for target in lock["targets"]:
        archive(target["source"], target["rollbackSha256"])
    WORK.mkdir(mode=0o700)
    evidence = WORK / "archive-evidence.json"
    exclusive(evidence, js({"format": "nico-release-ready-003-fixed-archive-v1", "project": PROJECT, "candidate": CANDIDATE, "lockSha256": LOCK_SHA, "sourcePackages": packages}))
    exclusive(WORK / "independent-review.json", audit)
    run(["node", FUNCTIONS, "plan", str(evidence), str(PLAN), str(JOURNAL)], cwd=CHECKOUT)
    require(read(PLAN)["planHash"] == FUNCTION_PLAN and read(JOURNAL)["planHash"] == FUNCTION_PLAN, "ACCEPTED_FUNCTION_PLAN_MISMATCH")
    host = run(["node", "tools/hosting/nico-release-003.mjs", "plan"], True, cwd=CHECKOUT)
    require(json.loads(host)["planHash"] == HOSTING_PLAN, "ACCEPTED_HOSTING_PLAN_MISMATCH")
    exclusive(HOST, host)
    exclusive(WORK / "recovery-complete.json", js({"functionsPlanSha256": FUNCTION_PLAN, "hostingPlanSha256": HOSTING_PLAN, "rulesPlanHash": RULES_PLAN}))
    print("CLOUD_RECOVERY_COMPLETE; PRODUCTION_WRITES=0; ORIGINAL_APPROVAL_AND_MANUAL_GATES_REQUIRED")


def operate(mode, args):
    require(read(WORK / "recovery-complete.json") == {"functionsPlanSha256": FUNCTION_PLAN, "hostingPlanSha256": HOSTING_PLAN, "rulesPlanHash": RULES_PLAN}, "RECOVERY_NOT_COMPLETE")
    require(read(PLAN)["planHash"] == FUNCTION_PLAN and read(JOURNAL)["planHash"] == FUNCTION_PLAN and read(HOST)["planHash"] == HOSTING_PLAN, "PLAN_CHANGED")
    j = read(JOURNAL)
    env = os.environ.copy()
    env.pop("NICO_RULES_CONFIRMATION", None)
    env.pop("NICO_FUNCTION_CONFIRMATION", None)
    def identifier(value):
        require(re.fullmatch(r"\d+", value), "COMMENT_ID_REQUIRED")
        return value
    def confirm(value):
        require(input("Type exactly: " + value + "\n> ") == value, "MANUAL_CONFIRMATION_REQUIRED")
        return value
    def invoke(script, operation, approval="-", business=None):
        argv = ["node", script, operation, approval, str(PLAN), str(JOURNAL)]
        if business:
            argv.append(business)
        run(argv, env=env, cwd=CHECKOUT)
    if mode == "status":
        require(not args, "UNEXPECTED_ARGUMENT")
        print("FUNCTIONS_DONE=%d/9 PENDING=%s RULES=%s" % (len(j["done"]), bool(j.get("pending")), j.get("rules", {}).get("state", "NOT_STARTED")))
    elif mode in ("rules-reconcile", "function-reconcile"):
        require(not args, "UNEXPECTED_ARGUMENT")
        invoke(RULES if mode.startswith("rules") else FUNCTIONS, "reconcile")
    elif mode == "rules-window":
        require(len(args) == 1, "OWNER_APPROVAL_ID_REQUIRED")
        invoke(FUNCTIONS, "rules-window", identifier(args[0]))
    elif mode in ("rules-apply", "rules-verify", "rules-rollback"):
        require(len(args) == 1, "OWNER_APPROVAL_ID_REQUIRED")
        approval = identifier(args[0])
        op = mode.split("-", 1)[1]
        if op != "verify":
            env["NICO_RULES_CONFIRMATION"] = confirm("CONFIRM_NICO_RULES_" + op.upper() + " " + RULES_PLAN)
        invoke(RULES, op, approval)
    elif mode in ("function-stage", "function-rollback"):
        forward = mode == "function-stage"
        require(not j.get("pending"), "RECONCILE_REQUIRED")
        index = len(j["done"]) - (0 if forward else 1)
        stages = read(PLAN)["plan"]["stages"]
        require(0 <= index < len(stages), "NO_STAGE")
        require(len(args) == (2 if forward and index else 1 if forward else 0), "APPROVAL_OR_BUSINESS_ID_REQUIRED")
        approval = identifier(args[0]) if forward else "-"
        business = identifier(args[1]) if forward and index else None
        target = stages[index]["name"].split("/")[-1]
        env["NICO_FUNCTION_CONFIRMATION"] = confirm("CONFIRM_NICO_FUNCTION_" + ("STAGE" if forward else "ROLLBACK") + f" {index+1} {target} " + FUNCTION_PLAN)
        invoke(FUNCTIONS, "apply" if forward else "rollback", approval, business)
    elif mode == "hosting":
        require(len(args) == 1 and len(j["done"]) == 9 and not j.get("pending"), "FINAL_STAGES_REQUIRED")
        approval = identifier(args[0])
        require(j.get("rules", {}).get("state") == "RULES_VERIFIED", "RULES_VERIFIED_REQUIRED")
        confirm("CONFIRM_NICO_HOSTING_RELEASE")
        run(["gh", "workflow", "run", "nico-shared-hosting-release-003.yml", "--repo", REPO, "--ref", "main", "-f", "mode=release", "-f", "confirmation=CONFIRM_NICO_HOSTING_RELEASE", "-f", "plan_sha256=" + HOSTING_PLAN, "-f", "approval_comment_id=" + approval], cwd=CHECKOUT)
        print("HOSTING_DISPATCH_REQUESTED; NOT_YET_VERIFIED")
    elif mode == "hosting-rollback":
        require(len(args) == 1 and re.fullmatch(r"sites/nico-factory/versions/[a-f0-9]{16}", args[0]), "EXACT_LIVE_VERSION_REQUIRED")
        confirm("CONFIRM_NICO_HOSTING_ROLLBACK")
        run(["gh", "workflow", "run", "nico-shared-hosting-release-003.yml", "--repo", REPO, "--ref", "main", "-f", "mode=rollback", "-f", "confirmation=CONFIRM_NICO_HOSTING_ROLLBACK", "-f", "plan_sha256=" + HOSTING_PLAN, "-f", "expected_current_version=" + args[0]], cwd=CHECKOUT)
        print("HOSTING_ROLLBACK_REQUESTED; NOT_YET_VERIFIED")
    else:
        raise RuntimeError("UNKNOWN_MODE")


if __name__ == "__main__":
    try:
        require(len(sys.argv) >= 2, "MODE_REQUIRED")
        mode = sys.argv[1]
        ensure_checkout()
        if mode == "recover":
            require(len(sys.argv) == 2, "UNEXPECTED_ARGUMENT")
            recover()
        else:
            operate(mode, sys.argv[2:])
    except Exception as e:
        # Never emit API bodies, tokens, source names, raw approval or business data.
        msg = str(e) if isinstance(e, RuntimeError) and re.fullmatch(r"[A-Z0-9_]+", str(e)) else "CLOUD_OPERATION_UNVERIFIED"
        print("STOP " + msg + "; preserve state; no blind retry", file=sys.stderr)
        sys.exit(1)
