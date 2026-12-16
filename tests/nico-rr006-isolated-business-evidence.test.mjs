import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadIsolatedBusinessEvidence} from '../tools/production/rr006-isolated-business-evidence.mjs';
const H='a'.repeat(64),C='b'.repeat(40),now=Date.parse('2026-12-16T07:00:00Z');
const id={candidate:C,planHash:H,binding:H},testMode='isolated-plus-live-readonly-v1',testAttempt='rr006-20261210';
const pass=keys=>Object.fromEntries(keys.map(k=>[k,'PASS']));
function fixture(stage=8,mutate=()=>{}){
 const cp={...id,stage,revision:'revision-'+stage,inventorySha256:H,journalGeneration:'1797396867606473',checkpointAt:'2026-12-16T04:54:27.513Z',sourceSha256:H,flagsSha256:H};
 const p={schema:'nico-rr006-isolated-policy-v1',attempt:testAttempt,mode:testMode,...id,reviewer:'Muse',reviewedAt:'2026-12-16T06:00:00Z',deferRealBusinessReceipt:true,stages:[8,9,10,11].map(stage=>({stage,sourceSha256:H,flagsSha256:H,isolatedMethod:'mock-service'}))};
 const extra={8:['regularSaveReadback'],9:['correctionReaggregation','legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility'],10:['individualSaveReadback'],11:['individualCorrectionReaggregation']}[stage];
 const i={schema:'nico-rr006-isolated-results-v1',...id,stage,sourceSha256:H,flagsSha256:H,method:'mock-service',productionMutation:'NOT_TESTED',checks:pass(['versionAndAudit','otherDataPreserved','unauthorizedWriteDenied',...extra])};
 const l={schema:'nico-rr006-live-readonly-results-v1',...cp,mode:'authenticated-production-readonly',observedAt:'2026-12-16T06:59:00Z',checks:pass(['existingLogin','selfRead','partnerCountRead','financeBoundary','sourceAndFlags','inventory',...(stage===9?['compatibleReadersAndRankings']:[])])};
 mutate({cp,p,i,l});
 const map=new Map(),base='nico-release-control/'+testAttempt+'/evidence/'+H+'/isolated-business/';
 function put(name,o){const bytes=Buffer.from(JSON.stringify(o)),pin={generation:'1',sha256:createHash('sha256').update(bytes).digest('hex')};map.set(base+name,{bytes,pin});return pin}
 const pp=put('policy',p),ip=put('stage-'+stage+'/isolated',i),lp=put('stage-'+stage+'/live',l);
 const mp=put('stage-'+stage+'/manifest',{schema:'nico-rr006-isolated-stage-manifest-v1',attempt:testAttempt,mode:testMode,...cp,policySha256:pp.sha256,isolated:ip,live:lp});
 const comment=(id,body)=>({id:Number(id),user:{login:'Keikei-p',id:313776214},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832',body:JSON.stringify(body)});
 return {map,base,args:{policyComment:comment('1',{schema:'nico-rr006-isolated-policy-pin-v1',binding:H,...pp}),policyCommentId:'1',stageComment:comment('2',{schema:'nico-rr006-isolated-stage-pin-v1',binding:H,stage,policySha256:pp.sha256,...mp}),stageCommentId:'2',checkpoint:cp,nowMs:now,readPinnedPrivate:async(path,pin)=>{const x=map.get(path);if(!x||JSON.stringify(x.pin)!==JSON.stringify(pin))throw Error('PIN_MISSING');return x.bytes}}};
}
const changes=[f=>f.args.policyComment.user.id=1,f=>f.args.stageComment.issue_url='https://example.test/',f=>f.args.stageCommentId='3',f=>f.args.checkpoint.inventorySha256='c'.repeat(64),f=>f.args.checkpoint.flagsSha256='c'.repeat(64),f=>f.args.checkpoint.sourceSha256='c'.repeat(64),f=>f.map.get(f.base+'policy').bytes=Buffer.from('{}'),f=>f.map.get(f.base+'stage-8/live').bytes=Buffer.from('{}'),f=>f.map.delete(f.base+'stage-8/isolated')];
const semantic=[x=>x.p.deferRealBusinessReceipt=false,x=>x.p.reviewer='Unknown',x=>x.p.stages[0].isolatedMethod='firebase-emulator',x=>x.i.productionMutation='PASS',x=>x.l.mode='authenticated-production',x=>x.l.observedAt='2026-12-16T04:00:00Z',x=>delete x.l.checks.financeBoundary,x=>x.i.checks.regularSaveReadback='FAIL'];

for(const stage of [8,9,10,11])test('load pinned evidence stage '+stage,async()=>{const out=await loadIsolatedBusinessEvidence(fixture(stage).args);assert.equal(out.stage,stage);assert.equal(out.productionMutation,'NOT_TESTED');assert.equal(out.isolatedMethod,'mock-service')});
for(let i=0;i<changes.length;i++)test('reject changed original or checkpoint '+i,async()=>{const f=fixture();changes[i](f);await assert.rejects(loadIsolatedBusinessEvidence(f.args))});
for(let i=0;i<semantic.length;i++)test('reject invalid but internally pinned evidence '+i,async()=>{await assert.rejects(loadIsolatedBusinessEvidence(fixture(8,semantic[i]).args))});
