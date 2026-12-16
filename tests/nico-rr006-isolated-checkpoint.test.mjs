import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {observeIsolatedCheckpoint} from '../tools/production/rr006-isolated-checkpoint.mjs';
const h='a'.repeat(64),k='b'.repeat(64),c='c'.repeat(40);
const fp=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function fixture(stage){
 const names=['one','two','three','four','five','six','seven','submitPartnerWorkspaceCounts','correctHubPartnerCounts'];
 const steps=names.map((name,i)=>({name:'functions/'+name,forward:{flags:{enabled:'yes'},...(i>=5?{source:{object:name},sha256:i===8?k:h}:{})}}));
 for(const i of [7,8])steps.push({name:steps[i].name,forward:{flags:{mutation:'enabled'}}});
 const done=steps.slice(0,stage).map((s,i)=>({name:s.name.split('/').at(-1),proof:{revision:'r'+(i+1)}}));
 const records=new Map();
 for(const [i,s] of steps.slice(0,stage).entries()){
   const prior=records.get(s.name);
   records.set(s.name,{state:'ACTIVE',source:s.forward.source??prior?.source,serviceConfig:{revision:'r'+(i+1),environmentVariables:{...prior?.serviceConfig.environmentVariables,...s.forward.flags}}});
 }
 const hashInventory=records=>Object.fromEntries([...records].map(([key,value])=>[key,fp(value)]));
 const journal={done,inventory:hashInventory(records),rules:{state:'RULES_VERIFIED'},attemptBinding:{attempt:'rr006-20261210'},attemptBindingSha256:h,attemptedStages:done.map((_,i)=>({direction:'apply',stage:i+1})),checkpointAt:'2026-12-16T04:54:27.513Z'};
 const archives=[];
 return {archives,args:{bundle:{planHash:h,plan:{schema:'nico-compatible-functions-plan-v1',candidate:c,stages:steps}},journal,generation:'1797396867606473',records,authorization:{},adapters:{
 fingerprint:fp,hashInventory,matchesApprovedSource:({fn,expected})=>fn.source?.object===expected.source?.object,runningProof:async fn=>({revision:fn.serviceConfig.revision}),sourceOf:fn=>fn.source,verifyArchive:async a=>archives.push(a)}}};
}
for(const stage of [8,9,10,11])test('observe stage '+stage+' with inherited archive',async()=>{
 const f=fixture(stage),o=await observeIsolatedCheckpoint(f.args);
 assert.equal(o.stage,stage);assert.equal(o.sourceSha256,[9,11].includes(stage)?k:h);
 assert.equal(o.revision,'r'+stage);assert.equal(f.archives.length,1);
 assert.equal(f.archives[0].source.object,[9,11].includes(stage)?'correctHubPartnerCounts':'submitPartnerWorkspaceCounts');
});
const bad=[
 a=>a.journal.pending={},
 a=>a.journal.rules.state='NOT_VERIFIED',
 a=>a.journal.attemptedStages.push({direction:'rollback',stage:8}),
 a=>a.generation='0',
 a=>a.journal.inventory={},
 a=>a.journal.hosting={},
 a=>a.journal.done[0].proof.revision='bad',
 a=>{a.records.get('functions/seven').source={object:'bad'};a.journal.inventory=a.adapters.hashInventory(a.records)},
 a=>{a.records.get('functions/submitPartnerWorkspaceCounts').serviceConfig.environmentVariables.enabled='no';a.journal.inventory=a.adapters.hashInventory(a.records)},
 a=>{a.adapters.verifyArchive=async()=>{throw Error('ARCHIVE_HASH_MISMATCH')}}
];
for(let i=0;i<bad.length;i++)test('stop on changed checkpoint '+i,async()=>{const {args}=fixture(8);bad[i](args);await assert.rejects(observeIsolatedCheckpoint(args))});
