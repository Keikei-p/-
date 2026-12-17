import {resolve} from 'node:path';
import {fingerprint,sha256,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {cleanRecoveryTree,recoveryCheckoutAllowedFiles} from './rr006-recovery-checkout.mjs';
const fixedMain='628dc40bd39433cc6462292e1da65826191f06d3';
const priorRunner='cc0cd5dc4fafbb43bc9f407fb0ef9bc705629bc0';
const adoptedRunner='6648e45e9678bbc113bc5d72ba39230c431be016';
const adoptionHash='42cd1995d6918a80ae29b3df2abf093c6b192c1e59af38ff13d37561662df1a2';
const commit=/^[a-f0-9]{40}$/,hash=/^[a-f0-9]{64}$/;
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.slice().sort().join(',');
const additionalFiles=Object.freeze([
 'tools/production/rr006-isolated-business-candidate.mjs','tools/production/rr006-isolated-business-evidence.mjs',
 'tools/production/rr006-isolated-checkpoint.mjs','tools/production/rr006-isolated-runner-migration.mjs',
 'tests/nico-rr006-isolated-business-candidate.test.mjs','tests/nico-rr006-isolated-business-evidence.test.mjs',
 'tests/nico-rr006-isolated-checkpoint.test.mjs','tests/nico-rr006-isolated-gate-integration.test.mjs',
 'tests/nico-rr006-isolated-runner-migration.test.mjs','tools/production/nico-release-003-functions.mjs',
 'tools/hosting/nico-release-003.mjs',
 'tools/production/rr006-stage10-formal-adoption.mjs',
 'tests/nico-rr006-stage10-formal-adoption.test.mjs',
 'tests/nico-rr006-stage10-formal-adoption-candidate.test.mjs',
 'tests/nico-rr006-stage10-formal-adoption-integration.test.mjs',
 // CI-only Java compatibility and its protected-change signoff. Exact reviewed
 // tree and manual Hosting gate still required; no deploy workflow is added.
 '.github/workflows/pr38-validation.yml','docs/SALES_RELEASE_SIGNOFF.md'
]);
const origins=['https://github.com/Keikei-p/-.git','https://github.com/Keikei-p/-','git@github.com/Keikei-p/-.git'];
function migrationScope(approval){
 const m=approval?.isolatedRunnerMigration,p=approval?.isolatedBusinessPolicy,r=approval?.recoveryCompatibility;
 check(exact(m,['schema','priorRunnerSha','reviewedRunnerSha','reviewSha256','adoptionSha256','pr','hostingMainSha'])&&
  m.schema==='nico-rr006-isolated-runner-migration-v1'&&m.pr===859&&m.priorRunnerSha===priorRunner&&
  commit.test(m.reviewedRunnerSha??'')&&hash.test(m.reviewSha256??'')&&m.adoptionSha256===adoptionHash&&
  (m.hostingMainSha===null||commit.test(m.hostingMainSha??''))&&p?.reviewedRunnerSha===m.reviewedRunnerSha&&
  r?.fixedMain===fixedMain&&r.codeRevision===priorRunner&&r.recoveryPr===851&&
  approval.rulesCutover?.reviewedMainSha===fixedMain,'ISOLATED_MIGRATION_APPROVAL_REQUIRED');
 return m;
}
export function validateIsolatedMigrationReview({approval,planHash,binding,reviewBytes,adoptionBytes,now=Date.now()}){
 const m=migrationScope(approval),p=approval.isolatedBusinessPolicy;
 check(p.mode==='isolated-plus-live-readonly-v1'&&p.planHash===planHash&&p.binding===binding&&
  hash.test(p.policySha256??'')&&Buffer.isBuffer(reviewBytes)&&reviewBytes.length>0&&reviewBytes.length<=1048576&&
  sha256(reviewBytes)===m.reviewSha256&&Buffer.isBuffer(adoptionBytes)&&sha256(adoptionBytes)===adoptionHash,
  'ISOLATED_MIGRATION_ORIGINAL_BYTES_REQUIRED');
 const adoption=JSON.parse(adoptionBytes.toString('utf8')),review=JSON.parse(reviewBytes.toString('utf8'));
 check(adoption.schema==='nico-rr006-isolated-business-policy-adoption-v1'&&adoption.reviewer==='Muse'&&
  adoption.independentOfImplementation===true&&adoption.result==='PASS'&&Array.isArray(adoption.blockingFindings)&&
  adoption.blockingFindings.length===0&&adoption.codeRevision===adoptedRunner&&adoption.pullRequest===859&&
  adoption.deferRealBusinessReceipt===true&&Object.values(adoption.checks??{}).length===4&&
  ['isolatedSaveCorrection','productionReadonly','failClosedTicket','dataProtection'].every(k=>adoption.checks[k]==='PASS'),
  'ISOLATED_MIGRATION_ADOPTION_INVALID');
 const scope={priorRunnerSha:priorRunner,reviewedRunnerSha:m.reviewedRunnerSha,adoptionSha256:adoptionHash,
  pr:859,binding,planHash,policySha256:p.policySha256,priorDesignSha256:approval.recoveryCompatibility.designReviewSha256};
 check(review.schema==='nico-rr006-isolated-runner-migration-review-v1'&&review.reviewer==='Muse'&&
  review.independentOfImplementation===true&&review.result==='PASS'&&Array.isArray(review.blockingFindings)&&
  review.blockingFindings.length===0&&fingerprint(review.scope)===fingerprint(scope)&&
  Number.isFinite(Date.parse(review.reviewedAt))&&Date.parse(review.reviewedAt)<=now&&
  ['historicalAuthorityPreserved','exactRunnerTree','stagePolicyBinding','hostingManualGate','dataProtection'].every(k=>review.checks?.[k]==='PASS'),
  'ISOLATED_MIGRATION_REVIEW_REQUIRED');
 return scope;
}
// PR859 remains the immutable historical authority. Only this explicitly
// reviewed successor PR may advance the Hosting runner; never Functions/Rules.
const hostingPriorMain='3e9fad0d94cb55991b367cb4c020405fb17ea091';
const hostingSuccessorFiles=Object.freeze([
 'tools/hosting/nico-release-003.mjs','tools/production/nico-release-003-functions.mjs',
 'tools/production/rr006-isolated-runner-migration.mjs',
 'tests/nico-release-003.test.mjs','tests/nico-rr006-handoff-archive.test.mjs',
 'tests/nico-rr006-isolated-runner-migration.test.mjs','tests/nico-fresh-release-attempt-binding.test.mjs',
 '.github/workflows/nico-shared-hosting-release-003.yml'
]);
export function validateHostingSuccessorReview({approval,reviewBytes,now=Date.now()}){
 const m=migrationScope(approval),s=approval.hostingSuccessor;
 const binding=approval.releaseReadiness?.freshAttemptReview?.attemptBindingSha256,planHash=approval.hostingPlanSha256;
 check(exact(s,['schema','pr','priorMainSha','reviewedHead','reviewedTree','mergedMainSha','reviewSha256'])&&
  s.schema==='nico-rr006-hosting-successor-v1'&&s.pr===861&&s.priorMainSha===hostingPriorMain&&m.hostingMainSha===hostingPriorMain&&
  commit.test(s.reviewedHead??'')&&commit.test(s.reviewedTree??'')&&commit.test(s.mergedMainSha??'')&&
  new Set([s.priorMainSha,s.reviewedHead,s.mergedMainSha]).size===3&&
  hash.test(s.reviewSha256??'')&&hash.test(binding??'')&&hash.test(planHash??'')&&
  Buffer.isBuffer(reviewBytes)&&reviewBytes.length>0&&reviewBytes.length<=1048576&&sha256(reviewBytes)===s.reviewSha256,
  'HOSTING_SUCCESSOR_APPROVAL_REQUIRED');
 const review=JSON.parse(reviewBytes.toString('utf8').replace(/^\uFEFF/,''));
 const scope={pr:861,priorMainSha:s.priorMainSha,reviewedHead:s.reviewedHead,reviewedTree:s.reviewedTree,
  priorRunnerSha:m.reviewedRunnerSha,priorReviewSha256:m.reviewSha256,binding,hostingPlanSha256:planHash};
 check(review.schema==='nico-rr006-hosting-successor-review-v1'&&review.reviewer==='Muse'&&
  review.independentOfImplementation===true&&review.result==='PASS'&&Array.isArray(review.blockingFindings)&&
  review.blockingFindings.length===0&&fingerprint(review.scope)===fingerprint(scope)&&
  Number.isFinite(Date.parse(review.reviewedAt))&&Date.parse(review.reviewedAt)<=now&&
  ['historicalAuthorityPreserved','exactReviewedTree','hostingOnlyScope','handoffSafety','oneTimeDispatch','dataProtection','requiredCi'].every(k=>review.checks?.[k]==='PASS'),
  'HOSTING_SUCCESSOR_INDEPENDENT_REVIEW_REQUIRED');
 return s;
}
function checkReviewStates(gh,number){
 const rows=gh('repos/Keikei-p/-/pulls/'+number+'/reviews?per_page=100');
 check(Array.isArray(rows)&&rows.length<100,'INDEPENDENT_REVIEW_INCOMPLETE');
 const latest=new Map();
 for(const row of rows)if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(row?.state)){
  check(typeof row.user?.login==='string'&&row.user.login.length>0,'INDEPENDENT_REVIEW_INCOMPLETE');
  latest.set(row.user.login,row.state);
 }
 check(![...latest.values()].includes('CHANGES_REQUESTED'),'INDEPENDENT_REVIEW_CHANGES_REQUESTED');
}
function checkPaths(git,from,to,allowed){
 const paths=git('diff','--name-only',from,to).split('\n');
 check(paths.length>0&&paths.every(p=>allowed.includes(p)),'ISOLATED_MIGRATION_SCOPE_CHANGED');
}
export function validateIsolatedMigrationCheckout({root,approval,git,gh,hosting=false,workflowSha,localHandoff=false,hostingSuccessorReviewBytes}){
 const m=migrationScope(approval),head=git('rev-parse','HEAD');
 const successor=approval.hostingSuccessor===undefined?null:
  validateHostingSuccessorReview({approval,reviewBytes:hostingSuccessorReviewBytes});
 check(!successor||hosting,'HOSTING_SUCCESSOR_SCOPE_REQUIRED');
 check(!localHandoff||hosting&&successor,'HOSTING_SUCCESSOR_LOCAL_HANDOFF_REQUIRED');
 check(resolve(git('rev-parse','--show-toplevel'))===resolve(root)&&origins.includes(git('remote','get-url','origin')),
  'ISOLATED_MIGRATION_CHECKOUT_REQUIRED');
 const old=gh('repos/Keikei-p/-/pulls/849'),oldRecovery=gh('repos/Keikei-p/-/pulls/851'),next=gh('repos/Keikei-p/-/pulls/859');
 check(old?.merged===true&&old.merge_commit_sha===fixedMain&&oldRecovery?.head?.sha===priorRunner&&
  (oldRecovery.base?.sha===fixedMain||hosting&&[head,m.hostingMainSha].includes(oldRecovery.base?.sha))&&oldRecovery.base?.ref==='main'&&oldRecovery.head?.repo?.full_name==='Keikei-p/-'&&
  next?.head?.sha===m.reviewedRunnerSha&&next.head?.repo?.full_name==='Keikei-p/-'&&
  ([priorRunner,fixedMain].includes(next.base?.sha)||hosting&&[head,m.hostingMainSha].includes(next.base?.sha)),'ISOLATED_MIGRATION_PR_REQUIRED');
 check(git('rev-parse',fixedMain+'^{tree}')===gh('repos/Keikei-p/-/git/commits/'+old.head.sha).tree?.sha,
  'ISOLATED_MIGRATION_PRIOR_TREE_REQUIRED');
 git('merge-base','--is-ancestor',fixedMain,priorRunner);
 git('merge-base','--is-ancestor',priorRunner,adoptedRunner);
 git('merge-base','--is-ancestor',adoptedRunner,m.reviewedRunnerSha);
 checkPaths(git,fixedMain,priorRunner,recoveryCheckoutAllowedFiles);
 checkPaths(git,priorRunner,m.reviewedRunnerSha,additionalFiles);
 const main=gh('repos/Keikei-p/-/git/ref/heads/main').object?.sha;
 if(hosting){
  // The only Hosting writer remains the manual main workflow. Installed SDK
  // files are ignored by Git; tracked sources and index flags must be clean.
  const entries=git('ls-files','-v','-z').split('\0');
  check(entries.pop()===''&&entries.length>0&&entries.every(x=>x.startsWith('H '))&&
   git('status','--porcelain','--untracked-files=no')===''&&m.hostingMainSha&&
   (localHandoff?cleanRecoveryTree(git)&&git('rev-parse','origin/main')===head:workflowSha===head)&&
   main===head&&next.merged===true&&next.base?.ref==='main'&&next.merge_commit_sha===m.hostingMainSha,
   'ISOLATED_MIGRATION_HOSTING_MAIN_REQUIRED');
  if(successor){
   // Prove the prior merge independently; then require an exact two-parent
   // merge of the reviewed successor with identical content. No squash,
   // rebase, intervening main changes or out-of-scope files are accepted.
   check(git('rev-list','--parents','-n','1',m.hostingMainSha)===m.hostingMainSha+' '+fixedMain+' '+m.reviewedRunnerSha&&
    git('rev-parse',m.hostingMainSha+'^{tree}')===gh('repos/Keikei-p/-/git/commits/'+m.reviewedRunnerSha).tree?.sha,
    'HOSTING_SUCCESSOR_PRIOR_MAIN_REQUIRED');
   const pr=gh('repos/Keikei-p/-/pulls/861');
   check(head===successor.mergedMainSha&&pr?.merged===true&&pr.draft===false&&pr.merge_commit_sha===head&&
    pr.base?.ref==='main'&&pr.base?.repo?.full_name==='Keikei-p/-'&&[m.hostingMainSha,head].includes(pr.base?.sha)&&
    pr.head?.repo?.full_name==='Keikei-p/-'&&pr.head?.sha===successor.reviewedHead&&
    git('rev-list','--parents','-n','1','HEAD')===head+' '+m.hostingMainSha+' '+successor.reviewedHead&&
    git('rev-parse','HEAD^{tree}')===successor.reviewedTree&&
    git('rev-parse',successor.reviewedHead+'^{tree}')===successor.reviewedTree&&
    gh('repos/Keikei-p/-/git/commits/'+successor.reviewedHead).tree?.sha===successor.reviewedTree,
    'HOSTING_SUCCESSOR_EXACT_MERGE_REQUIRED');
   git('merge-base','--is-ancestor',m.hostingMainSha,successor.reviewedHead);
   checkPaths(git,m.hostingMainSha,successor.reviewedHead,hostingSuccessorFiles);
   checkReviewStates(gh,861);
  }else check(head===m.hostingMainSha&&
   git('rev-list','--parents','-n','1','HEAD')===head+' '+fixedMain+' '+m.reviewedRunnerSha&&
   git('rev-parse','HEAD^{tree}')===gh('repos/Keikei-p/-/git/commits/'+m.reviewedRunnerSha).tree?.sha,
   'ISOLATED_MIGRATION_HOSTING_MAIN_REQUIRED');
 }else check(cleanRecoveryTree(git)&&head===m.reviewedRunnerSha&&main===fixedMain&&
   git('rev-parse','origin/main')===fixedMain,'ISOLATED_MIGRATION_FUNCTIONS_CHECKOUT_REQUIRED');
 for(const number of [849,851,859])checkReviewStates(gh,number);
 return old;
}
