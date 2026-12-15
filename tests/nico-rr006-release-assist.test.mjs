import test from 'node:test';
import assert from 'node:assert/strict';
import {previewNextRelease,readLatestStatus} from '../tools/production/rr006-release-assist.mjs';

const status={attemptBindingSha256:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',total:11,completed:1,phase:'idle',generation:'1797086464581647',journalSha256:'a'.repeat(64),writes:0,pending:null,claimId:null,operation:null,rules:'RULES_VERIFIED',hosting:null};
const inputs={repo:'/home/user/repo',boundFile:'/home/user/bound.json',approvalId:'7653463670',reviewFile:'/home/user/review.json',billingFile:'/home/user/billing.json',previousBusinessId:'123'};
test('stage 2 exact argv and separate operator confirmation',()=>{
 const r=previewNextRelease(status,inputs);
 assert.equal(r.readyToReview,true);assert.equal(r.releaseAuthorized,false);assert.equal(r.writes,0);
 assert.equal(r.stage,2);assert.equal(r.name,'getOwnerPartnerTabPublication');
 assert.equal(r.argv[8],status.generation);assert.equal(r.argv[9],inputs.previousBusinessId);
 assert.equal(r.manualConfirmation,'CONFIRM_NICO_FUNCTION_STAGE 2 getOwnerPartnerTabPublication 5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f');
 assert.ok(r.statusCommand.includes('90s'));assert.ok(!r.command.includes('NICO_COMPATIBLE_CONFIRMATION'));
});
for(const [name,patch] of Object.entries({running:{phase:'running'},pending:{pending:'x'},claim:{claimId:'x'},wrongRules:{rules:'AUTHENTICATED_PROOF_PENDING'},wrongBinding:{attemptBindingSha256:'b'.repeat(64)},hosting:{hosting:{}},complete:{completed:11},badGeneration:{generation:'0'},numericGeneration:{generation:1797086464581647}})){
 test('blocks '+name,()=>assert.equal(previewNextRelease({...status,...patch},inputs).readyToReview,false));
}
for(const [name,patch] of Object.entries({missingReceipt:{previousBusinessId:''},invalidApproval:{approvalId:'a;echo'},relativePath:{boundFile:'bound.json'},newLine:{reviewFile:'/a\nb'}})){
 test('blocks '+name,()=>assert.equal(previewNextRelease(status,{...inputs,...patch}).readyToReview,false));
}
test('shell quoting is literal',()=>assert.ok(previewNextRelease(status,{...inputs,boundFile:"/a/b'c"}).command.includes("'\\''")));
test('first stage never accepts a previous receipt',()=>{
 assert.equal(previewNextRelease({...status,completed:0},inputs).readyToReview,false);
 assert.equal(previewNextRelease({...status,completed:0},{...inputs,previousBusinessId:null}).readyToReview,true);
});
test('stage ten retains the extra compatibility checks',()=>{
 const r=previewNextRelease({...status,completed:9},inputs);
 assert.equal(r.stage,10);
 for(const k of ['legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility','compatibleReadersAndRankings'])assert.ok(r.requiredReceipt.checks.includes(k));
});
test('Windows paths produce literal PowerShell preview without setting confirmation',()=>{
 const win={...inputs,repo:'C:/repo',boundFile:"C:/a/b'c.json",reviewFile:'C:/review.json',billingFile:'C:/bill.csv'};
 const r=previewNextRelease(status,win);assert.equal(r.readyToReview,true);
 assert.ok(r.command.startsWith("& 'node'"));assert.ok(r.command.includes("b''c.json"));
 assert.equal(r.argv[4],win.boundFile);assert.ok(!r.command.includes('$env:'));
});
test('live status reader only invokes bounded status, and pending blocks preview',()=>{
 let calls=0;const pending={...status,phase:'running',pending:'getOwnerPartnerTabPublication',claimId:'held',operation:'functions-apply'};
 const actual=readLatestStatus(inputs,(exe,args,options)=>{
  calls++;assert.equal(exe,process.execPath);assert.deepEqual(args.slice(-3),['compatible','status',inputs.boundFile]);
  assert.equal(options.timeout,90000);assert.equal(options.windowsHide,true);assert.equal(options.shell,undefined);
  return JSON.stringify(pending);
 });
 assert.equal(calls,1);assert.equal(previewNextRelease(actual,inputs).reason,'RECONCILE_EXISTING_CLAIM');
 assert.throws(()=>readLatestStatus(inputs,()=>'{"generation":"bad"}'),/UNVERIFIED_STATUS/);
});

test('stage 3 preview uses the owner publication writer and keeps Stage 2 receipt separate',()=>{
 const stage2={...status,completed:2,generation:'1797301548910091'};
 const r=previewNextRelease(stage2,{...inputs,previousBusinessId:'1234567890'});
 assert.equal(r.readyToReview,true);
 assert.equal(r.stage,3);
 assert.equal(r.name,'setOwnerPartnerTabPublication');
 assert.equal(r.argv[8],stage2.generation);
 assert.equal(r.argv[9],'1234567890');
 assert.equal(r.manualConfirmation,'CONFIRM_NICO_FUNCTION_STAGE 3 setOwnerPartnerTabPublication 5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f');
 assert.equal(r.releaseAuthorized,false);
 assert.equal(r.writes,0);
 assert.ok(r.notes.some(note=>note.includes('clean recovery checkout')&&note.includes('immutable main anchor')));
});
