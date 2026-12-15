import {resolve} from 'node:path';
import {fingerprint,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {recoveryPolicyFixedMain,recoveryPolicyStages} from './rr006-recovery-policy.mjs';

// Exact reviewed paths only. No application, Rules, lockfile, workflow or broad
// prefix exception is introduced by the recovery checkout compatibility gate.
export const recoveryCheckoutAllowedFiles=Object.freeze([
 'tools/production/nico-release-003-functions.mjs','tools/production/verify-flag-source-generation-recovery.mjs',
 'tools/production/verify-rr006-stage1-records.mjs','tools/production/rr006-stage1-handoff.mjs','tools/production/rr006-stage1-recover.mjs',
 'tests/nico-flag-source-generation-recovery.test.mjs','tests/nico-rr006-stage1-records.test.mjs','tests/nico-rr006-stage1-handoff.test.mjs',
 'docs/NICO_RR006_FLAG_SOURCE_RECOVERY.md','docs/RR006_STAGE1_RECOVERY_AUDIT.md',
 'tools/production/rr006-stage-evidence.mjs','tools/production/rr006-stage-handoff.mjs','tools/production/rr006-stage-collect.mjs',
 'tools/production/rr006-stage-recover.mjs','tools/production/rr006-release-assist.mjs','tools/production/rr006-next-work-readonly.mjs',
 'tests/nico-rr006-stage-evidence.test.mjs','tests/nico-rr006-common-recovery.test.mjs','tests/nico-rr006-release-assist.test.mjs',
 'tools/production/rr006-recovery-policy.mjs','tools/production/rr006-source-lineage.mjs','tools/production/rr006-recovery-checkout.mjs',
 'tests/nico-rr006-recovery-policy.test.mjs','tests/nico-rr006-source-lineage.test.mjs','tests/nico-rr006-recovery-checkout.test.mjs',
 'tests/nico-rr006-handoff-archive.test.mjs',
 'docs/RR006_COMMON_RECOVERY.md','tools/hosting/nico-release-003.mjs',
 'tests/nico-fresh-release-attempt-binding.test.mjs','tests/fixtures/rr006-technical-recovery.mjs',
 '.github/workflows/nico-shared-hosting-release-003.yml'
]);
const allowed=new Set(recoveryCheckoutAllowedFiles);
const commit=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const origins=['https://github.com/Keikei-p/-.git','https://github.com/Keikei-p/-','git@github.com:Keikei-p/-.git'];
const policyKeys=['schema','fixedMain','codeRevision','designReviewSha256','recoveryPr','stages'].sort().join(',');

// git and gh are injected read-only adapters. No checkout, git configuration,
// merge, update-ref, authentication change or deployment occurs in this gate.
// The caller must also validate the policy's independently pinned audit bytes.
export function cleanRecoveryTree(git){
 if(git('status','--porcelain','--untracked-files=all','--ignored')!=='')return false;
 // -v marks assume-unchanged lowercase and skip-worktree S/s.
 const entries=git('ls-files','-v','-z').split('\0');
 return entries.pop()===''&&entries.length>0&&entries.every(entry=>entry.startsWith('H '));
}

export function validateRecoveryCheckout({root,policy,releaseApproval,git,gh}){
 const fixed=recoveryPolicyFixedMain;
 check(typeof root==='string'&&root.length>0&&typeof git==='function'&&typeof gh==='function'&&
  policy&&typeof policy==='object'&&!Array.isArray(policy)&&Object.keys(policy).sort().join(',')===policyKeys&&
  policy.schema==='nico-rr006-recovery-compatibility-v1'&&policy.fixedMain===fixed&&
  commit.test(policy.codeRevision??'')&&digest.test(policy.designReviewSha256??'')&&policy.recoveryPr===851&&
  fingerprint(policy.stages)===fingerprint(recoveryPolicyStages)&&
  releaseApproval?.recoveryCompatibility&&fingerprint(policy)===fingerprint(releaseApproval.recoveryCompatibility),
 'RECOVERY_REVIEWED_COMPATIBILITY_REQUIRED');
 const head=git('rev-parse','HEAD');
 check(resolve(git('rev-parse','--show-toplevel'))===resolve(root)&&
  cleanRecoveryTree(git)&&head===policy.codeRevision&&
  releaseApproval.rulesCutover?.reviewedMainSha===fixed&&git('rev-parse','origin/main')===fixed&&
  gh('repos/Keikei-p/-/git/ref/heads/main').object?.sha===fixed&&
  origins.includes(git('remote','get-url','origin')),'RECOVERY_REVIEWED_CHECKOUT_REQUIRED');
 git('merge-base','--is-ancestor',fixed,head);
 const prior=gh('repos/Keikei-p/-/pulls/849'),current=gh('repos/Keikei-p/-/pulls/851');
 check(prior?.merged===true&&prior.merge_commit_sha===fixed&&commit.test(prior.head?.sha??'')&&
  git('rev-parse',fixed+'^{tree}')===gh('repos/Keikei-p/-/git/commits/'+prior.head.sha).tree?.sha&&
  current?.head?.sha===head&&current.base?.sha===fixed&&current.base?.ref==='main'&&
  current.head?.repo?.full_name==='Keikei-p/-','RECOVERY_REVIEWED_PR_REQUIRED');
 const names=git('diff','--name-only',fixed,head);
 check(typeof names==='string'&&names.length>0&&names.split('\n').every(path=>allowed.has(path)),
 'RECOVERY_CHECKOUT_SCOPE_CHANGED');
 for(const number of [849,851]){
  const reviews=gh('repos/Keikei-p/-/pulls/'+number+'/reviews?per_page=100');
  check(Array.isArray(reviews)&&reviews.length<100,'INDEPENDENT_REVIEW_INCOMPLETE');
  const latest=new Map();
  for(const row of reviews){
   if(!['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(row?.state))continue;
   check(typeof row.user?.login==='string'&&row.user.login.length>0,'INDEPENDENT_REVIEW_INCOMPLETE');
   latest.set(row.user.login,row);
  }
  check(![...latest.values()].some(row=>row.state==='CHANGES_REQUESTED'),'INDEPENDENT_REVIEW_CHANGES_REQUESTED');
 }
 return prior;
}
