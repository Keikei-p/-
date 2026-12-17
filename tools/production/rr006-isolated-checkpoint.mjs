// Draft, read-only bridge. No release or journal mutation authority.
export async function observeIsolatedCheckpoint({bundle,journal,generation,records,authorization,adapters}){
 const require=(ok)=>{if(!ok)throw Error('ISOLATED_CHECKPOINT_NOT_VERIFIED')};
 const {fingerprint,hashInventory,matchesApprovedSource,runningProof,sourceOf,verifyArchive}=adapters;
 const stage=journal.done.length,plan=bundle.plan;
 require(plan.schema==='nico-compatible-functions-plan-v1'&&[8,9,10,11].includes(stage)&&!journal.pending&&!journal.hosting&&
   journal.rules?.state==='RULES_VERIFIED'&&journal.attemptBinding?.attempt==='rr006-20261210'&&
   !journal.attemptedStages.some(row=>row.direction==='rollback')&&/^[1-9][0-9]*$/.test(generation)&&
   Number.isFinite(Date.parse(journal.checkpointAt))&&
   fingerprint(hashInventory(records))===fingerprint(journal.inventory));
 const targets=new Map();
 for(const [index,step] of plan.stages.slice(0,stage).entries()){
   const previous=targets.get(step.name)??{flags:{}};
   targets.set(step.name,{source:step.forward.source??previous.source,sha256:step.forward.sha256??previous.sha256,
     sourceStage:step.forward.source?index+1:previous.sourceStage,flags:{...previous.flags,...step.forward.flags}});
 }
 // All previously completed targets must still match their approved sources,
 // flags and runtime proofs. Reuse their journal and lineage, never redeploy them.
 for(const [name,expected] of targets){
   const fn=records.get(name),latest=journal.done.findLast(row=>row.name===name.split('/').at(-1));
   require(fn?.state==='ACTIVE'&&latest?.proof&&
     (!expected.source||matchesApprovedSource({fn,expected,target:name,sourceStage:expected.sourceStage,journal,authorization}))&&
     Object.entries(expected.flags).every(([key,value])=>fn.serviceConfig?.environmentVariables?.[key]===value)&&
     fingerprint(await runningProof(fn))===fingerprint(latest.proof));
 }
 const name=plan.stages[stage-1].name,expected=targets.get(name),fn=records.get(name);
 require(expected.source&&/^[a-f0-9]{64}$/.test(expected.sha256??'')&&fn.serviceConfig.revision===journal.done[stage-1].proof.revision);
 // Stage10/11 are flag-only. Derive the inherited approved archive from Stage8/9,
 // rather than treating a missing forward.source as an exemption.
 await verifyArchive({source:sourceOf(fn),sha256:expected.sha256});
 return Object.freeze({candidate:plan.candidate,planHash:bundle.planHash,binding:journal.attemptBindingSha256,
   stage,revision:fn.serviceConfig.revision,inventorySha256:fingerprint(journal.inventory),journalGeneration:generation,
   checkpointAt:journal.checkpointAt,sourceSha256:expected.sha256,flagsSha256:fingerprint(expected.flags)});
}
