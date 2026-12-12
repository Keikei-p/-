# RR006 flag update recovery proposal

The strict structured-provenance verifier below remains unchanged. A separate
one-claim adapter now connects the exact stage-1 Google-record verifier to the
existing coordinator handoff, behind a new Muse adoption report and explicit
Owner residual-risk acceptance. See `RR006_STAGE1_RECOVERY_AUDIT.md` for the
binding, manual authorization, unchanged generation CAS, tests, and remaining
conditions. This is a review candidate; no production checkpoint is authorized.

Stage 1 is serving its new revision while its original claim remains pending. The two protected Functions fields that changed are `buildConfig.source.storageSource.generation` and `buildConfig.sourceProvenance.resolvedStorageSource.generation`. Restoring both to the prior generation on a detached copy reproduces the pending configuration fingerprint. The other 23 functions match the inventory. The two source ZIPs had been compared byte for byte and were identical.

The proposed verifier is read-only and has no production entry point. It verifies the exact flag values, bucket and object, increasing generation, a tested reconstruction of the prior protected configuration, both ZIPs against an approved SHA-256, and a successful build linking that source generation to the live image digest. It refuses combined updates and rollbacks. There is no change to ordinary or combined deployment checks.

The current stage cannot pass this verifier. Cloud Build returns `SUCCESS`, but its structured source provenance is empty and its results do not list the image. Logs under the exact build ID show the pinned source label and the revision digest. These lines are supporting evidence and do not establish a structured source-to-output attestation. Artifact Analysis returned HTTP 403 under the existing identity. Independent review should determine whether a supported authoritative output record for the same build and exact image is available, and whether any alternative proof and parser meet the existing verification contract.

Before wiring this verifier into recovery, review and formally approve the exact recovery code, old fixed main and plans, operation, target, previous and current ZIP pins, archive SHA-256, build and image, binding, journal generation, claim ID and journal SHA-256. Preserve the old fixed main check for the original attempt. An immutable recovery revision needs an explicit compatibility check against that main and the active claim. Recovery must issue no Functions PATCH. It should reuse the existing reconciliation checks for operation, prior operator, other functions, live Rules, expected flag, stable inventory and traffic, then commit once through the existing journal generation precondition. A stale generation or incomplete provenance must preserve the claim.

Only a verified checkpoint can lead to the stage 1 business receipt. Each later stage needs its own receipt and current cost evidence before its separate deployment gate. Any later flag update that reissues a source generation needs its own source and build pins and fresh verification. The draft does not authorize publishing, recovery, a checkpoint, or a re-run.
