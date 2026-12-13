import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRecoveryCheckout,recoveryCheckoutAllowedFiles} from '../tools/production/rr006-recovery-checkout.mjs';
import {recoveryPolicyFixedMain,recoveryPolicyStages} from '../tools/production/rr006-recovery-policy.mjs';
const fixed=recoveryPolicyFixedMain,head='a'.repeat(40),priorHead='b'.repeat(40),tree='c'.repeat(40);
function setup(){
 const policy={schema:'nico-rr006-recovery-compatibility-v1',fixedMain:fixed,codeRevision:head,
  designReviewSha256:'d'.repeat(64),recoveryPr:851,stages:[...recoveryPolicyStages]};
 const prior={number:849,merged:true,merge_commit_sha:fixed,head:{sha:priorHead}};
 const current={number:851,head:{sha:head,repo:{full_name:'Keikei-p/-'}},base:{sha:fixed,ref:'main'}};
 const gitValues=new Map([
  ['rev-parse HEAD',head],['rev-parse --show-toplevel','/reviewed/repo'],
  ['status --porcelain --untracked-files=no',''],['rev-parse origin/main',fixed],
  ['remote get-url origin','https://github.com/Keikei-p/-.git'],
  ['merge-base --is-ancestor '+fixed+' '+head,''],['rev-parse '+fixed+'^{tree}',tree],
  ['diff --name-only '+fixed+' '+head,recoveryCheckoutAllowedFiles.join('\n')]
 ]);
 const github=new Map([
  ['repos/Keikei-p/-/git/ref/heads/main',{object:{sha:fixed}}],
  ['repos/Keikei-p/-/pulls/849',prior],['repos/Keikei-p/-/pulls/851',current],
  ['repos/Keikei-p/-/git/commits/'+priorHead,{tree:{sha:tree}}],
  ['repos/Keikei-p/-/pulls/849/reviews?per_page=100',[]],
  ['repos/Keikei-p/-/pulls/851/reviews?per_page=100',[]]
 ]);
 const calls=[];
 const args={root:'/reviewed/repo',policy,releaseApproval:{recoveryCompatibility:structuredClone(policy),rulesCutover:{reviewedMainSha:fixed}},
  git:(...parts)=>{const k=parts.join(' ');calls.push(['git',k]);if(!gitValues.has(k))throw Error('UNEXPECTED_GIT_READ');return gitValues.get(k);},
  gh:k=>{calls.push(['gh',k]);if(!github.has(k))throw Error('UNEXPECTED_GITHUB_READ');return github.get(k);}};
 return {args,prior,current,gitValues,github,calls};
}
test('binds the reviewed recovery code to unchanged fixed main without mutations',()=>{
 const x=setup();assert.equal(validateRecoveryCheckout(x.args),x.prior);
 assert.ok(x.calls.some(([kind,k])=>kind==='git'&&k.startsWith('merge-base --is-ancestor')));
 assert.ok(x.calls.every(([kind,k])=>kind==='gh'||/^(rev-parse|status|remote get-url|merge-base|diff)/.test(k)));
});
const reject=(label,change,reason)=>test(label,()=>{
 const x=setup();change(x);assert.throws(()=>validateRecoveryCheckout(x.args),reason);
});
reject('rejects missing Owner compatibility',x=>delete x.args.releaseApproval.recoveryCompatibility,/COMPATIBILITY_REQUIRED/);
reject('rejects substituted compatibility policy',x=>x.args.policy.designReviewSha256='e'.repeat(64),/COMPATIBILITY_REQUIRED/);
reject('rejects dirty checkout',x=>x.gitValues.set('status --porcelain --untracked-files=no',' M source.mjs'),/CHECKOUT_REQUIRED/);
reject('rejects actual HEAD drift',x=>x.gitValues.set('rev-parse HEAD','f'.repeat(40)),/CHECKOUT_REQUIRED/);
reject('rejects another root',x=>x.gitValues.set('rev-parse --show-toplevel','/other/repo'),/CHECKOUT_REQUIRED/);
reject('rejects local main movement',x=>x.gitValues.set('rev-parse origin/main','e'.repeat(40)),/CHECKOUT_REQUIRED/);
reject('rejects remote main movement',x=>x.github.get('repos/Keikei-p/-/git/ref/heads/main').object.sha='e'.repeat(40),/CHECKOUT_REQUIRED/);
reject('rejects another source repo',x=>x.gitValues.set('remote get-url origin','https://github.com/else/repo.git'),/CHECKOUT_REQUIRED/);
reject('rejects Owner fixed-main mismatch',x=>x.args.releaseApproval.rulesCutover.reviewedMainSha='e'.repeat(40),/CHECKOUT_REQUIRED/);
test('propagates a failed fixed-main ancestor check without proceeding',()=>{
 const x=setup(),read=x.args.git;x.args.git=(...parts)=>{if(parts[0]==='merge-base')throw Error('NOT_ANCESTOR');return read(...parts);};
 assert.throws(()=>validateRecoveryCheckout(x.args),/NOT_ANCESTOR/);
 assert.ok(!x.calls.some(([kind,k])=>kind==='gh'&&k==='repos/Keikei-p/-/pulls/849'));
});
reject('rejects an unmerged PR849',x=>x.prior.merged=false,/REVIEWED_PR_REQUIRED/);
reject('rejects another PR849 merge',x=>x.prior.merge_commit_sha='e'.repeat(40),/REVIEWED_PR_REQUIRED/);
reject('rejects the original PR tree mismatch',x=>x.github.get('repos/Keikei-p/-/git/commits/'+priorHead).tree.sha='e'.repeat(40),/REVIEWED_PR_REQUIRED/);
reject('rejects changed recovery PR HEAD',x=>x.current.head.sha='e'.repeat(40),/REVIEWED_PR_REQUIRED/);
reject('rejects another recovery base SHA',x=>x.current.base.sha='e'.repeat(40),/REVIEWED_PR_REQUIRED/);
reject('rejects another recovery base branch',x=>x.current.base.ref='develop',/REVIEWED_PR_REQUIRED/);
reject('rejects another recovery head repository',x=>x.current.head.repo.full_name='other/repo',/REVIEWED_PR_REQUIRED/);
reject('rejects app changes outside the explicit list',x=>x.gitValues.set('diff --name-only '+fixed+' '+head,'index.html'),/CHECKOUT_SCOPE_CHANGED/);
reject('rejects broad recovery prefix borrowing',x=>x.gitValues.set('diff --name-only '+fixed+' '+head,'tools/production/rr006-arbitrary.mjs'),/CHECKOUT_SCOPE_CHANGED/);
for(const number of [849,851]){
 const endpoint='repos/Keikei-p/-/pulls/'+number+'/reviews?per_page=100';
 reject('rejects incomplete review page for '+number,x=>x.github.set(endpoint,Array(100).fill({state:'COMMENTED'})),/INDEPENDENT_REVIEW_INCOMPLETE/);
 reject('rejects latest undismissed old-head changes request for '+number,x=>x.github.set(endpoint,[
  {state:'CHANGES_REQUESTED',user:{login:'reviewer'},commit_id:'e'.repeat(40)}]),/INDEPENDENT_REVIEW_CHANGES_REQUESTED/);
 test('accepts a later dismissal for '+number,()=>{
  const x=setup();x.github.set(endpoint,[{state:'CHANGES_REQUESTED',user:{login:'r'}},{state:'DISMISSED',user:{login:'r'}}]);
  assert.equal(validateRecoveryCheckout(x.args),x.prior);
 });
 test('a comment does not erase a change request for '+number,()=>{
  const x=setup();x.github.set(endpoint,[{state:'CHANGES_REQUESTED',user:{login:'r'}},{state:'COMMENTED',user:{login:'r'}}]);
  assert.throws(()=>validateRecoveryCheckout(x.args),/INDEPENDENT_REVIEW_CHANGES_REQUESTED/);
 });
}
