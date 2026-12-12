import test from 'node:test';
import assert from 'node:assert/strict';
import {validateHandoffApproval} from '../tools/production/nico-release-003-functions.mjs';
import {validateStageOneRecovery,stageOnePins} from '../tools/production/rr006-stage1-handoff.mjs';

const context={binding:stageOnePins.binding,generation:stageOnePins.generation,claimId:stageOnePins.claimId,
 operation:'functions-apply',journalSha256:stageOnePins.journal};
const approval=()=>({attemptBindingSha256:context.binding,generation:context.generation,claimId:context.claimId,
 operation:context.operation,journalSha256:context.journalSha256,previousOperatorStopped:true,
 independentReview:'PASS',evidenceSha256:'a'.repeat(64),reviewedAt:new Date().toISOString()});

test('preflight and execution use the same exact handoff authorization validator',()=>{
 assert.doesNotThrow(()=>validateHandoffApproval(approval(),context));
});
for(const key of ['attemptBindingSha256','generation','claimId','operation','journalSha256',
 'previousOperatorStopped','independentReview','evidenceSha256','reviewedAt']){
 test('missing handoff '+key+' is rejected before recovery',()=>{
  const value=approval();delete value[key];
  assert.throws(()=>validateHandoffApproval(value,context),/HANDOFF_APPROVAL_MISMATCH/);
 });
}
test('wrong claim or generation cannot transfer ownership',()=>{
 for(const key of ['generation','claimId','operation','binding','journalSha256']){
  assert.throws(()=>validateHandoffApproval(approval(),{...context,[key]:'changed'}),/HANDOFF_APPROVAL_MISMATCH/);
 }
});
test('expired or future review and an unstopped previous operator are refused',()=>{
 for(const change of [{reviewedAt:new Date(Date.now()-86400001).toISOString()},
  {reviewedAt:new Date(Date.now()+86400000).toISOString()},{previousOperatorStopped:false}]){
  assert.throws(()=>validateHandoffApproval({...approval(),...change},context),/HANDOFF_APPROVAL_MISMATCH/);
 }
});
test('a generic PASS cannot authorize the stage-one exception for another journal',()=>{
 assert.throws(()=>validateStageOneRecovery({approval:approval(),evidence:{},generation:context.generation,
  claimId:context.claimId,bundle:{planHash:stageOnePins.plan},journal:{attemptBindingSha256:context.binding}}),
 /STAGE1_RECOVERY_SCOPE_MISMATCH/);
});
