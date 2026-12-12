import test,{before,after} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {initializeTestEnvironment,assertSucceeds,assertFails} from "@firebase/rules-unit-testing";
import {doc,getDoc,setDoc,updateDoc,serverTimestamp} from "firebase/firestore";
const company="qa-nico-company",team="qa-team",otherTeam="qa-team-b";
let env;
const dbFor=uid=>env.authenticatedContext(uid,{email:uid+"@example.test",email_verified:true}).firestore();
const goal=(db,id="goal")=>doc(db,"revenueGoals",id);
const fields=(days)=>({companyId:company,teamId:team,month:"2026-12",targetRevenue:2000000,...(days===undefined?{}:{workingDays:days}),createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
before(async()=>{
  env=await initializeTestEnvironment({projectId:"demo-nico-session-goal",firestore:{rules:readFileSync(new URL("../firestore.rules",import.meta.url),"utf8")}});
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    await setDoc(doc(db,"companies",company),{name:"QA",ownerUid:"owner",masterUid:"owner",companyKind:"internal",active:true});
    for(const tid of [team,otherTeam])await setDoc(doc(db,"teams",tid),{companyId:company,name:tid,active:true});
    for(const [uid,role,companyRole,teamId,canViewRevenue,accessKind] of [
      ["owner","leader","owner",team,true,"internal"],["leader","leader","member",team,true,"internal"],
      ["otherleader","leader","member",otherTeam,true,"internal"],["member","member","member",team,true,"internal"],
      ["partner","leader","member",team,false,"partner"]
    ]){
      const data={uid,companyId:company,role,companyRole,teamId,canViewRevenue,accessKind,active:true};
      await setDoc(doc(db,"users",uid),data);
      await setDoc(doc(db,"companies",company,"members",uid),data);
    }
    await setDoc(goal(db,"legacy"),{companyId:company,teamId:team,month:"2026-11",targetRevenue:1000000});
  });
});
after(async()=>{if(env)await env.cleanup();});
test("owner creates and reads days; old goal without days remains readable",async()=>{
  const db=dbFor("owner");
  await assertSucceeds(setDoc(goal(db),fields(20)));
  assert.equal((await assertSucceeds(getDoc(goal(db)))).data().workingDays,20);
  assert.equal((await assertSucceeds(getDoc(goal(db,"legacy")))).data().targetRevenue,1000000);
});
test("same-team finance leader updates days and can clear them",async()=>{
  const db=dbFor("leader");
  await assertSucceeds(updateDoc(goal(db),{workingDays:22,updatedAt:serverTimestamp()}));
  assert.equal((await assertSucceeds(getDoc(goal(db)))).data().workingDays,22);
  await assertSucceeds(updateDoc(goal(db),{workingDays:null,updatedAt:serverTimestamp()}));
});
test("invalid days or unauthorized additional fields are denied",async()=>{
  const db=dbFor("owner");
  for(const d of [0,-1,32,1.5,"20"])await assertFails(updateDoc(goal(db),{workingDays:d,updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(goal(db),{workingDays:20,extraField:true,updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(goal(db),{teamId:otherTeam,workingDays:20,updatedAt:serverTimestamp()}));
});
test("partner, wrong-team leader, and regular member cannot change goal",async()=>{
  for(const uid of ["partner","otherleader","member"])await assertFails(updateDoc(goal(dbFor(uid)),{workingDays:20,updatedAt:serverTimestamp()}));
  await assertFails(getDoc(goal(dbFor("partner"))));
  await assertFails(getDoc(goal(dbFor("otherleader"))));
});
test("old clients can create without days",async()=>{
  await assertSucceeds(setDoc(goal(dbFor("owner"),"legacy-create"),fields(undefined)));
});

test("an existing legacy document accepts days without changing month or target",async()=>{
  const db=dbFor("owner");
  await assertSucceeds(updateDoc(goal(db,"legacy"),{workingDays:18,updatedAt:serverTimestamp()}));
  const data=(await assertSucceeds(getDoc(goal(db,"legacy")))).data();
  assert.equal(data.workingDays,18);
  assert.equal(data.month,"2026-11");
  assert.equal(data.targetRevenue,1000000);
});
test("invalid new days are rejected before saving a document",async()=>{
  const db=dbFor("owner");
  await assertFails(setDoc(goal(db,"bad-create"),fields(32)));
});
