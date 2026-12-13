# RR006 stages 2–11 checkpoint recovery candidate

An already successful Functions update can remain pending when Google reissues
its source generation or omits structured Cloud Build provenance. This candidate
recovers that checkpoint through the existing handoff coordinator and one
generation CAS. It does not redeploy the successful function. Stage 1's narrow
exception remains separate and cannot authorize these stages.

## Scope and gates

The original main remains `628dc40bd39433cc6462292e1da65826191f06d3`.
The plan, attempt binding, original pending claim and current journal generation
remain unchanged. A candidate is executable only when the exact clean PR851 head
and original PR849 tree pass `validateRecoveryCheckout`. Exact paths are listed
there; application source, Auth, Rules and operational data are outside scope.
The existing Hosting workflow's main/manual execution gates are retained.

The Owner release approval needs `recoveryCompatibility` with schema
`nico-rr006-recovery-compatibility-v1`, fixedMain, codeRevision (exact PR851 head),
designReviewSha256 (raw Muse review bytes), recoveryPr=851 and stages=[2..11].
Its existing `compatibleHostingEvidence` additionally pins `recoveryDesign` by
GCS generation and raw SHA256. The independent design original uses schema
`nico-rr006-common-recovery-design-review-v1`, reviewer=Muse,
independentOfImplementation=true, result=PASS, blockingFindings=[], reviewedAt,
scope={fixedMain,codeRevision,planHash,binding,stages} and checks
fixedMainCompatibility/oneCas/noRedeploy/authorization/stageScope/cost/
originalProtection all PASS. The implementation does not issue these originals.

Every stage's dossier binds generation, claim, journal fingerprint, target,
operation, old/new ZIP pins and bytes, build, image, revision, precise timestamps,
Rules release, Hosting baseline and log originals. Flags stages 2,3,10,11 require
identical old/new ZIP bytes; combined stages 4–9 require the exact planned archive
bytes, including an independent read of its pinned generation. Only the two
generation fields are normalized in the detached protected-config calculation
for flag updates. Other target settings and all 23 other functions must match.
Service revision, digest and 100% traffic are checked before and after reading
the immutable evidence. Changed or contradictory structured provenance is fatal.

Structured source/output proof takes priority. Missing proof requires an
independent per-stage `nico-rr006-stage-evidence-review-v1` raw JSON original and
explicit Owner adoption of that dossier's unsigned residual risk. That review
binds dossierSha256 and codeRevision, reviewer=Muse, independence, PASS, no
blocking findings, reviewedAt within 24h and checks officialRecords/sourceBytes/
protectedConfig/logOriginals/residualRisk. Supplemental entries must be the exact
project's cloudbuild log, exact build ID, two distinct pinned insertIds and line
hashes inside the precise build window. They are supporting evidence, not signed
source-to-image proof. Same-window independent image upload is not excluded.

The ordinary handoff approval still binds attemptBindingSha256, generation,
claimId, operation, journalSha256, previousOperatorStopped=true,
independentReview=PASS, evidenceSha256 and fresh reviewedAt. `stageRecovery` adds
schema=`nico-rr006-stage-recovery-authorization-v1`, fixedMain, codeRevision,
designReviewSha256, recoveryPr=851, dossierSha256 and costPlanSha256. Unsigned
adoption also requires independentReviewSha256, explicitRiskAccepted=true and
residualRisk=`unsigned-source-to-image-same-build-window-upload-not-excluded`.
Only an authenticated Owner comment on Issue832 supplies authority.

The adapter verifies current cost originals before and after observation and
appends the authenticated source lineage, preserving prior entries. Subsequent
Functions activation and final inventory reauthenticate original Owner comments;
copying a dossier hash onto other source fields does not authenticate them.
Configured source and resolved provenance must agree. The Hosting library passes
design and historical authorities into its final guard. Actual Hosting release
still requires completion of all eleven checkpoints/business receipts and the
existing approved main/manual workflow. This PR does not change that gate or
authorize running candidate code as main.

## Read-only and execution interfaces

`node tools/production/rr006-stage-recover.mjs --collect RELEASE_ID NEW_PRIVATE_DIR`
collects GET originals and paginated read-only Logging results. Empty pages with
continuation tokens are followed within a bounded request count. `--observe
RELEASE_ID PRIVATE_DIR` returns OBSERVED_* and never an adoption verdict.

After actual reviews and approvals exist, use `--verify RELEASE_ID HANDOFF_ID
PRIVATE_DIR`, then `--execute` with the same arguments and the existing exact
`NICO_COMPATIBLE_CONFIRMATION` handoff string. The directory contains dossier.json,
design-review.json, stage-review.json when required and supplemental-logs.json.
The local design bytes must equal the private GCS-pinned original. Execution
reads back the single CAS, idle state, removed pending claim and incremented done
count. CAS conflict or unknown outcome is not retried. Inspect current generation.

Normal stage application keeps its per-stage manual gate and post-checkpoint
authenticated business receipt. Neither observation nor a design review replaces
those receipts. Owner/Muse documents in tests are explicitly synthetic fixtures.

## Validation and current production observations (2026-12-13 JST)

Windows Node v24.21.0: 330/330 relevant tests pass. Command:

```
node --test tests/nico-rr006*.test.mjs tests/nico-fresh-release-attempt-binding.test.mjs tests/nico-release-003*.test.mjs tests/nico-flag-source-generation-recovery.test.mjs
```

Coverage includes structured and explicitly adopted simulations for every stage
2–11, complete handoff/single-CAS/replay refusal for flag stages 2,3,10,11,
stale claim/generation, live drift, altered bytes/audits, expired costs and CAS
conflict without retry. Combined evidence simulations use synthetic cloud data;
they are not production deployments. The existing no-deploy CI now runs these
tests. No publish job condition or runtime permission was changed.

Live stage2 observation: revision `getownerpartnertabpublication-00002-fos`, build
`11eae4a9-fedc-4de0-a6d8-4564cd09ddc1`, traffic100%, old/new source ZIPs each
45897 bytes, SHA256 `f5f9ef9d203d768fd3ec281d364a6632c6daf1479990dcbe5e51c8018e676a20`.
Dossier fingerprint `cff815962ac3698683cd579cd4f34541aae971e2a6bb683927c77f33e3ab37fa`.
Result OBSERVED_UNSIGNED_REQUIRES_ADOPTION; deploys0/journalWrites0.
Journal generation1797088937881824, pending stage2, formal done1/11.
Muse addendum30 partially accepts the cause/evidence; it is not an adoption
approval. Common design and stage2 adoption originals remain outstanding.

Hosting GET-only plan: existing33 paths preserved (only the intended index
overlay), total57 paths, planHash
`ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e`.
No Hosting release, Rules change, Functions PATCH or business-data write occurred.
The existing cost authority is 1614/1700 JPY, evidence expires
2026-12-13 21:38:29 JST; actual stage2 billing is not independently finalized.

Next: PREP-019 independently review this exact candidate and raw stage2 packet;
then Owner explicitly adopts the reviewed stage2 residual risk and code/plan
compatibility. Only then use the existing CAS. Reobserve any changed evidence,
refresh expired costs through the existing review, and never rerun successful
updates. Development, technical verification, formal checkpoint and production
completion are distinct states.
