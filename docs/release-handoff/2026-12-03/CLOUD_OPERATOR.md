# Portable release operator — independent of the office PC

This is a separate, review-only branch. **Do not merge it into main for the current release.** The existing #834 approved checkout is bound to aabd81b90a09284b032a30009338a75f0456316b and must remain there. No application source, production Rules, deployment credentials, or existing write gates have been changed.

## What changes
- A Python 3 standard-library entrypoint invokes the original approved Node 22 runners from a clean main checkout. It replaces Windows-specific PowerShell invocation, not the release logic.
- It can reconstruct missing pre-cutover plans in an authenticated Linux Cloud Shell using GET-only requests. It must reproduce the accepted plan hashes, exact frozen ZIP generations and contents, and original independent audit bytes. It stops if Rules or Functions have moved, or if either hash differs.
- A fresh pre-cutover journal is created by the existing planner, not manufactured as if it were the lost journal. The operator never overwrites existing state. The original Owner approval draft cannot be reconstructed from hashes alone; the authorized Owner must provide actual evidence via #832. No business or exclusive-window attestation is invented.
- Private persistent Cloud Shell home holds operational files. The repository is public: do not upload the full operational journal, tokens, or private business/billing evidence to Git, Actions artifacts, or chat.
- Manual confirmation, stage-specific real-account evidence, Rules verification, cost/rollback checks and original Hosting workflow dispatch are retained. No automatic deployment on push, no new cloud resource, no new recurring cost is requested.

## Use after review
Use a Google Cloud Shell session signed in as the existing authorized operator; verify availability of git, gh, Python 3, Node 22 and gcloud ADC. Do not paste credential JSON. Use an authenticated gh session for the existing repository and Owner approval issue. Access/roles must be verified by the original runner; do not grant new permissions to make a failed check pass.

Download the reviewed operator file from its exact Git commit, inspect it, and run `python3 nico-cloud-shell-operator-003.py recover`. Recovery performs no production writes; it is only necessary because the original five files are missing from the connected sources. Reuse exact originals if legitimately recovered in private storage instead of repeating recovery. On mismatch stop; never rewrite accepted plan hashes. An interrupted recovery leaves the private directory in place; investigate before any retry or new journal.

Then use `status`, `rules-window <OwnerCommentId>`, `rules-apply <OwnerCommentId>`, `rules-verify <PostCutoverOwnerCommentId>`, `function-stage <OwnerCommentId> [PreviousStageBusinessCommentId]`, and `hosting <FinalOwnerCommentId>` in the existing documented order. `rules-reconcile`, `function-reconcile`, `rules-rollback <OwnerCommentId>`, `function-rollback`, `hosting-rollback <ExactCurrentVersion>` retain the original recovery rules.

No claim of live deployment, authenticated Cloud Shell availability, successful plan reconstruction, or test pass is made until the corresponding operation is actually observed.
