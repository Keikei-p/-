import test from 'node:test';
import assert from 'node:assert/strict';
import {sha256} from '../tools/hosting/nico-release-003.mjs';
import {validateRecoveryPolicy,recoveryPolicyFixedMain,recoveryPolicyStages} from '../tools/production/rr006-recovery-policy.mjs';

const planHash='a'.repeat(64),binding='b'.repeat(64),codeRevision='c'.repeat(40);
const make=()=>({schema:'nico-rr006-common-recovery-design-review-v1',reviewer:'Muse',
 independentOfImplementation:true,result:'PASS',blockingFindings:[],
 scope:{fixedMain:recoveryPolicyFixedMain,codeRevision,planHash,binding,stages:[...recoveryPolicyStages]},
 reviewedAt:'2026-01-01T00:00:00Z',checks:Object.fromEntries([
  'fixedMainCompatibility','oneCas','noRedeploy','authorization','stageScope','cost','originalProtection'
 ].map(k=>[k,'PASS']))});
function input(audit=make()){
 const auditBytes=Buffer.from(JSON.stringify(audit));
 return {policy:{schema:'nico-rr006-recovery-compatibility-v1',fixedMain:recoveryPolicyFixedMain,
  codeRevision,designReviewSha256:sha256(auditBytes),recoveryPr:851,stages:[...recoveryPolicyStages]},auditBytes,planHash,binding};
}
const rejects=(label,change)=>test(label,()=>{const args=input();change(args);assert.throws(()=>validateRecoveryPolicy(args));});
function edited(change){const audit=make();change(audit);return input(audit);}

test('accepts one immutable design for the exact code, plan, binding and stages',()=>{
 const args=input(),before=Buffer.from(args.auditBytes),result=validateRecoveryPolicy(args);
 assert.equal(result.result,'PASS');assert.deepEqual(args.auditBytes,before);
 assert.ok(Object.isFrozen(result));assert.ok(Object.isFrozen(result.scope.stages));
 assert.throws(()=>result.scope.stages.push(1),TypeError);
});
test('an old immutable design is reusable without granting fresh cost or stage authority',()=>{
 const result=validateRecoveryPolicy(edited(a=>a.reviewedAt='2000-01-01T00:00:00Z'));
 assert.equal(result.releaseAuthorized,undefined);
});
rejects('rejects tampered raw bytes with an unchanged Owner pin',a=>a.auditBytes=Buffer.concat([a.auditBytes,Buffer.from(' ')]));
rejects('rejects an audit hash string in place of original bytes',a=>a.auditBytes=a.policy.designReviewSha256);
rejects('rejects a different current policy code from the reviewed code',a=>a.policy.codeRevision='d'.repeat(40));
rejects('rejects another plan',a=>a.planHash='e'.repeat(64));
rejects('rejects another attempt binding',a=>a.binding='f'.repeat(64));
rejects('rejects another fixed main',a=>a.policy.fixedMain='d'.repeat(40));
rejects('rejects an unexpected recovery PR',a=>a.policy.recoveryPr=852);
rejects('rejects a narrowed stage list',a=>a.policy.stages=[2]);
rejects('rejects inclusion of the first-stage-only exception',a=>a.policy.stages.unshift(1));
rejects('rejects an ambiguous extra policy field',a=>a.policy.unrestricted=true);
rejects('rejects malformed code revision',a=>a.policy.codeRevision='main');
for(const [label,change]of [
 ['another reviewer',a=>a.reviewer='implementation'],
 ['non-independent review',a=>a.independentOfImplementation=false],
 ['review not passed',a=>a.result='REVIEW_REQUIRED'],
 ['blocking findings',a=>a.blockingFindings=['missing record']],
 ['scope additional authority',a=>a.scope.allStages=true],
 ['scope stage omission',a=>a.scope.stages.pop()],
 ['missing design check',a=>delete a.checks.oneCas],
 ['failed design check',a=>a.checks.noRedeploy='FAIL'],
 ['future review',a=>a.reviewedAt=new Date(Date.now()+86400000).toISOString()],
 ['invalid review time',a=>a.reviewedAt='not-a-time'],
 ['non-string review time',a=>a.reviewedAt=0]
])test('rejects '+label+' even when raw bytes are newly pinned',()=>{
 assert.throws(()=>validateRecoveryPolicy(edited(change)),/RECOVERY_DESIGN_REVIEW_REQUIRED/);
});
test('rejects non-JSON pinned bytes',()=>{
 const args=input();args.auditBytes=Buffer.from('not json');args.policy.designReviewSha256=sha256(args.auditBytes);
 assert.throws(()=>validateRecoveryPolicy(args),/RECOVERY_DESIGN_AUDIT_INVALID/);
});


test('explicit Owner acceptance has its own schema and cannot be treated as independent',()=>{
 const args=edited(a=>Object.assign(a,{schema:'nico-rr006-owner-design-acceptance-v1',reviewer:'Owner',mode:'owner-accepted-functions-only-v1',independentOfImplementation:false,result:'ACCEPTED'}));
 assert.throws(()=>validateRecoveryPolicy(args),/RECOVERY_DESIGN_REVIEW_REQUIRED/);
 const result=validateRecoveryPolicy({...args,ownerAcceptance:true});
 assert.equal(result.independentOfImplementation,false);assert.equal(result.result,'ACCEPTED');
 assert.throws(()=>validateRecoveryPolicy({...input(),ownerAcceptance:true}),/RECOVERY_DESIGN_REVIEW_REQUIRED/);
});
