import test from 'node:test';
import assert from 'node:assert/strict';
import { describeNextWork } from '../tools/production/rr006-next-work-readonly.mjs';
const cases=[
  [
    "invalid",
    null,
    "RECHECK_STATUS"
  ],
  [
    "wrong binding",
    {
      "attemptBindingSha256": "x",
      "total": 11,
      "completed": 0,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "RECHECK_STATUS"
  ],
  [
    "invalid count",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 12,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "RECHECK_STATUS"
  ],
  [
    "bad generation",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 0,
      "phase": "idle",
      "generation": "0",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "RECHECK_STATUS"
  ],
  [
    "busy",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 0,
      "phase": "running",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": "getPartnerPublishedTabs",
      "hosting": null
    },
    "RECONCILE_EXISTING_CLAIM"
  ],
  [
    "idle but pending",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 0,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": "getPartnerPublishedTabs",
      "hosting": null
    },
    "RECONCILE_EXISTING_CLAIM"
  ],
  [
    "claim retained",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 0,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": "x",
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "RECONCILE_EXISTING_CLAIM"
  ],
  [
    "rules not verified",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 0,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "AUTHENTICATED_PROOF_PENDING",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "STOP_RULES_NOT_VERIFIED"
  ],
  [
    "hosting exists",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 0,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": {
        "released": "x"
      }
    },
    "CHECK_EXISTING_HOSTING_STATE"
  ],
  [
    "stage one",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 0,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "PREPARE_NEXT_STAGE"
  ],
  [
    "stage two",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 1,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "PREPARE_NEXT_STAGE"
  ],
  [
    "stage ten",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 9,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "PREPARE_NEXT_STAGE"
  ],
  [
    "final",
    {
      "attemptBindingSha256": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
      "total": 11,
      "completed": 11,
      "phase": "idle",
      "generation": "1796920703540824",
      "journalSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "writes": 0,
      "rules": "RULES_VERIFIED",
      "claimId": null,
      "operation": null,
      "pending": null,
      "hosting": null
    },
    "PREPARE_FINAL_HOSTING_REVIEW"
  ]
];
for(const [name,input,expected] of cases) test(name,()=>{const r=describeNextWork(input);assert.equal(r.action,expected);assert.equal(r.releaseAuthorized,false);assert.equal(r.writes,0);});
test('stage 9 exposure receipt',()=>assert.equal(describeNextWork(cases[11][1]).receipt.checks.length,8));
test('stage 1 receipt mapping',()=>assert.equal(describeNextWork(cases[10][1]).receipt.checks[4],'tabPolicyRead'));
