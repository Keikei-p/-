import {test} from "node:test";
import assert from "node:assert/strict";
import {collect,canonical,fingerprint,seal,unseal,PROJECT,validateSafeCall,auditSummary,compareBusinessWindow} from "./backup.mjs";

const root="projects/"+PROJECT+"/databases/(default)/documents";
const valid=(path,fields={count:{integerValue:"2"}})=>({
  name:root+"/"+path,fields,createTime:"2026-10-01T00:00:00Z",
  updateTime:"2026-10-02T00:00:00Z"
});
test("strict API allowlist permits only read-only Firestore calls",()=>{
  const list="https://firestore.googleapis.com/v1/"+root+"/records?pageSize=100&showMissing=true";
  const ids="https://firestore.googleapis.com/v1/"+root+":listCollectionIds";
  assert.equal(validateSafeCall("GET",list),true);
  assert.equal(validateSafeCall("POST",ids,{pageSize:100}),true);
  assert.equal(validateSafeCall("POST",list,{foo:"data"}),false);
  assert.equal(validateSafeCall("POST",ids,{delete:true}),false);
  assert.equal(validateSafeCall("PATCH",list),false);
  assert.equal(validateSafeCall("DELETE",list),false);
  assert.equal(validateSafeCall("GET","https://evil.example/v1/"+root+"/records"),false);
  assert.equal(validateSafeCall("GET",list+"&mask.fieldPaths=count"),false);
});
test("collect traverses paginated roots and missing-parent subcollections",async()=>{
  const calls=[];
  async function fake(method,url,body){
    calls.push({method,url,body});
    const u=new URL(url),p=decodeURIComponent(u.pathname.slice("/v1/".length));
    if(method==="POST"){
      if(p===root+":listCollectionIds")return {collectionIds:["records"],nextPageToken:""};
      if(p===root+"/records/missing:listCollectionIds")return {collectionIds:["nested"]};
      if(p.endsWith(":listCollectionIds"))return {};
      throw Error("unexpected POST");
    }
    if(p===root+"/records"){
      if(!u.searchParams.get("pageToken"))return {documents:[valid("records/id1"),{name:root+"/records/missing"}],nextPageToken:"next"};
      return {documents:[valid("records/id2")]};
    }
    if(p===root+"/records/missing/nested")return {documents:[valid("records/missing/nested/child")]};
    throw Error("Unexpected GET "+p);
  }
  const snap=await collect(fake,{maxDocuments:10});
  assert.equal(snap.documents.length,3);
  assert.deepEqual(snap.documents.map(x=>x.path),["records/id1","records/id2","records/missing/nested/child"]);
  assert.equal(snap.documents[0].value.fields.count.integerValue,"2");
  assert.ok(calls.every(x=>validateSafeCall(x.method,x.url,x.body)));
});
test("read quota guard blocks partial archives",async()=>{
  const fake=async(method,url)=>{
    if(method==="POST")return url.endsWith(root+":listCollectionIds")?{collectionIds:["records"]}:{};
    return {documents:[valid("records/a"),valid("records/b")]};
  };
  await assert.rejects(collect(fake,{maxDocuments:1}),/budget exceeded/);
});
test("malformed paths or duplicate pages block",async()=>{
  const fake=async(method,url)=>{
    if(method==="POST")return url.endsWith(root+":listCollectionIds")?{collectionIds:["records"]}:{};
    return {documents:[{...valid("records/a"),name:"projects/elsewhere/databases/(default)/documents/records/a"}]};
  };
  await assert.rejects(collect(fake,{maxDocuments:10}),/Invalid document path/);
});
test("typed Firestore integers and array order survive encryption",()=>{
  const before={projectId:PROJECT,format:"firestore-rest-typed-v1",
    documents:[{path:"records/a",value:{fields:{
      big:{integerValue:"9007199254740993"},
      rows:{arrayValue:{values:[{integerValue:"1"},{integerValue:"2"}]}}
    },createTime:"2026-10-01T00:00:00Z",updateTime:"2026-10-01T00:00:00Z"}}]};
  const pass="very-long-test-only-secret-phrase-abc";
  const ciphertext=seal(before,pass);
  assert.ok(!ciphertext.toString().includes("9007199254740993"));
  const reopened=unseal(ciphertext,pass);
  assert.deepEqual(reopened,before);
  assert.equal(fingerprint(before),fingerprint(reopened));
  assert.notEqual(fingerprint(before),fingerprint({...before,documents:[{...before.documents[0],value:{...before.documents[0].value,updateTime:"2026-10-03T00:00:00Z"}}]}));
});
test("tampering or wrong passphrase always fails",()=>{
  const snap={projectId:PROJECT,format:"firestore-rest-typed-v1",documents:[]};
  const ciphertext=seal(snap,"very-long-test-only-secret-phrase-abc");
  assert.throws(()=>unseal(ciphertext,"very-long-test-only-secret-phrase-xyz"));
  const tampered=Buffer.from(ciphertext);
  tampered[tampered.length-1]^=1;
  assert.throws(()=>unseal(tampered,"very-long-test-only-secret-phrase-abc"));
});
test("fingerprint is stable for object field order, not array order",()=>{
  assert.equal(canonical({y:2,x:1}),canonical({x:1,y:2}));
  assert.notEqual(canonical([2,1]),canonical([1,2]));
});


test("offline audit counts sales groups without exposing document IDs, people or prices",()=>{
  const paths=[
    "records/record-private-uid",
    "records/record-other",
    "recordCorrections/audit1",
    "products/pricing-private",
    "companies/private-company",
    "companies/private-company/members/private-user",
    "companies/private-company/settings/ranking",
    "users/private-user"
  ];
  const docs=paths.map(path=>({
    path,value:{fields:{privateName:{stringValue:"REDACT_ME_PERSON"},
      revenue:{integerValue:"987654321"}},
      createTime:"2026-10-28T00:00:00Z",updateTime:"2026-10-28T00:00:00Z"}
  }));
  const snap={projectId:PROJECT,format:"firestore-rest-typed-v1",documents:docs};
  const before=JSON.stringify(snap);
  const result=auditSummary(snap);
  assert.equal(result.totalDocuments,8);
  assert.equal(result.groupCounts.records,2);
  assert.equal(result.groupCounts.recordCorrections,1);
  assert.equal(result.groupCounts.products,1);
  assert.equal(result.groupCounts.companies,1);
  assert.equal(result.groupCounts.members,1);
  assert.equal(result.groupCounts.users,1);
  assert.equal(result.groupCounts.other,1);
  assert.equal(result.groupCounts.goals,0);
  assert.match(result.pathDigest,/^[a-f0-9]{64}$/);
  assert.match(result.contentsDigest,/^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(snap),before,"audit must never mutate the source snapshot");
  const printed=JSON.stringify(result);
  for(const secret of ["private-user","private-company","REDACT_ME_PERSON","987654321","record-private-uid"])
    assert.equal(printed.includes(secret),false,"audit summary must never expose "+secret);
  const reordered={...snap,documents:docs.slice().reverse()};
  assert.deepEqual(auditSummary(reordered),result,"input document order must not change summary");
});

test("offline audit rejects wrong project, duplicate IDs and invalid paths",()=>{
  const doc={path:"records/test",value:{fields:{}}};
  const source={projectId:PROJECT,format:"firestore-rest-typed-v1",documents:[doc]};
  assert.throws(()=>auditSummary({...source,projectId:"another-project"}),/Unknown archive/);
  assert.throws(()=>auditSummary({...source,documents:[doc,doc]}),/duplicate/i);
  assert.throws(()=>auditSummary({...source,documents:[{...doc,path:"records/test/deep"}]}),/Malformed document path/);
  assert.throws(()=>auditSummary({...source,documents:[{...doc,path:"records/../bad/item"}]}),/Malformed document path/);
});


test("registered units use saved Firestore totalCount, not record-document count",()=>{
  const mk=(path,field)=>({
    path,
    value:{fields:field === null ? {} : {totalCount:field},
      createTime:"2026-10-01T00:00:00Z",updateTime:"2026-10-28T00:00:00Z"}
  });
  const snap={projectId:PROJECT,format:"firestore-rest-typed-v1",documents:[
    mk("records/private-one",{integerValue:"5"}),
    mk("records/private-two",{integerValue:"7"}),
    mk("records/private-three",null),
    mk("products/product-private",{integerValue:"999"})
  ]};
  const before=JSON.stringify(snap);
  const report=auditSummary(snap);
  assert.equal(report.groupCounts.records,3);
  assert.equal(report.registeredUnits.savedTotalCount,12);
  assert.equal(report.registeredUnits.verifiedFields,2);
  assert.equal(report.registeredUnits.missingFields,1);
  assert.equal(report.registeredUnits.independentResultChecks,0);
  assert.equal(JSON.stringify(snap),before);
  assert.equal(JSON.stringify(report).includes("private-one"),false);
});

test("registered unit audit blocks invalid or unsafe totals",()=>{
  const base={path:"records/unique",value:{fields:{},createTime:"2026-10-01T00:00:00Z",updateTime:"2026-10-28T00:00:00Z"}};
  const audit=field=>auditSummary({projectId:PROJECT,format:"firestore-rest-typed-v1",documents:[
    {...base,value:{...base.value,fields:{totalCount:field}}}
  ]});
  assert.throws(()=>audit({integerValue:"-1"}),/Invalid saved record/);
  assert.throws(()=>audit({integerValue:"9007199254740993"}),/Invalid saved record/);
  assert.throws(()=>audit({stringValue:"100"}),/Invalid saved record/);
  assert.throws(()=>audit({integerValue:"2.5"}),/Invalid saved record/);
  assert.equal(audit({integerValue:"0"}).registeredUnits.savedTotalCount,0);
  assert.equal(audit({doubleValue:5}).registeredUnits.savedTotalCount,5);
});


test("offline archive cross-checks independent product results, without touching original data",()=>{
  const mkField=(n)=>({integerValue:String(n)});
  const row=(count)=>({mapValue:{fields:{count:mkField(count),revenuePerUnit:mkField(99999999)}}});
  const mkDoc=(path,total,results)=>({
    path,value:{fields:{totalCount:mkField(total),results}},
    createTime:"2026-10-01T00:00:00Z",updateTime:"2026-10-28T00:00:00Z"
  });
  const snapshot={projectId:PROJECT,format:"firestore-rest-typed-v1",documents:[
    mkDoc("records/private-uid-a",12,{mapValue:{fields:{nuro:row(5),electric:row(7)}}}),
    mkDoc("records/private-uid-b",0,{arrayValue:{values:[]}}),
    mkDoc("records/private-uid-c",3,{arrayValue:{values:[row(3)]}})
  ]};
  const before=JSON.stringify(snapshot);
  const report=auditSummary(snapshot);
  assert.equal(report.registeredUnits.savedTotalCount,15);
  assert.equal(report.registeredUnits.resultsDerivedTotalCount,15);
  assert.equal(report.registeredUnits.independentResultChecks,3);
  assert.equal(report.registeredUnits.matchedResultTotals,3);
  assert.equal(report.registeredUnits.mismatchedResultTotals,0);
  assert.equal(report.registeredUnits.resultsMissingOrUnverifiable,0);
  assert.equal(JSON.stringify(snapshot),before,"audit must be read-only");
  assert.ok(!JSON.stringify(report).includes("private-uid"));
  assert.ok(!JSON.stringify(report).includes("99999999"));
});

test("offline archive marks mismatched totals and unverified legacy results rather than silently agreeing",()=>{
  const mk=(path,fields)=>({path,value:{fields}});
  const snapshot={projectId:PROJECT,format:"firestore-rest-typed-v1",documents:[
    mk("records/mismatch",{totalCount:{integerValue:"5"},results:{mapValue:{fields:{
      first:{mapValue:{fields:{count:{integerValue:"4"}}}}
    }}}}),
    mk("records/legacy",{totalCount:{integerValue:"7"},results:{stringValue:"unknown legacy format"}}),
    mk("records/missing-total",{results:{mapValue:{fields:{
      one:{mapValue:{fields:{count:{integerValue:"3"}}}}
    }}}})
  ]};
  const report=auditSummary(snapshot);
  assert.equal(report.registeredUnits.savedTotalCount,12);
  assert.equal(report.registeredUnits.missingFields,1);
  assert.equal(report.registeredUnits.independentResultChecks,1);
  assert.equal(report.registeredUnits.mismatchedResultTotals,1);
  assert.equal(report.registeredUnits.matchedResultTotals,0);
  assert.equal(report.registeredUnits.resultsMissingOrUnverifiable,1);
  assert.equal(report.registeredUnits.resultsDerivedTotalCount,7);
});

test("invalid results counts fail closed and never count missing product rows as zero",()=>{
  const fields=(count)=>({totalCount:{integerValue:"0"},results:{mapValue:{fields:{
    key:{mapValue:{fields:{count}}}
  }}}});
  const audit=(obj)=>auditSummary({projectId:PROJECT,format:"firestore-rest-typed-v1",
    documents:[{path:"records/private",value:{fields:obj}}]});
  assert.throws(()=>audit(fields({integerValue:"-1"})),/Invalid stored results count/);
  assert.throws(()=>audit(fields({integerValue:"9007199254740993"})),/Invalid stored results count/);
  assert.throws(()=>audit(fields({doubleValue:1.2})),/Invalid stored results count/);
  const unchecked=audit({totalCount:{integerValue:"0"},results:{mapValue:{fields:{
    key:{mapValue:{fields:{}}}
  }}}});
  assert.equal(unchecked.registeredUnits.independentResultChecks,0);
  assert.equal(unchecked.registeredUnits.resultsMissingOrUnverifiable,1);
});

test("fixed readTime is sent on every paginated collection and document read",async()=>{
 const readTime=new Date(Date.now()-60000).toISOString(),calls=[];
 const fake=async(method,url,body)=>{
   const u=new URL(url);calls.push({method,url,body});
   assert.ok(validateSafeCall(method,url,body));
   assert.equal(method==="GET"?u.searchParams.get("readTime"):body.readTime,readTime);
   const p=decodeURIComponent(u.pathname.slice("/v1/".length));
   if(method==="POST"){
     if(p===root+":listCollectionIds")return body.pageToken?{collectionIds:["other"]}:{collectionIds:["records"],nextPageToken:"roots"};
     if(p===root+"/records/missing:listCollectionIds")return {collectionIds:["nested"]};
     return {};
   }
   if(p===root+"/records")return u.searchParams.has("pageToken")?{documents:[valid("records/b")]}:
     {documents:[valid("records/a"),{name:root+"/records/missing"}],nextPageToken:"next"};
   if(p===root+"/records/missing/nested")return {documents:[valid("records/missing/nested/c")]};
   if(p===root+"/other")return {documents:[valid("other/d")]};
   assert.fail("Unexpected read");
 };
 const snap=await collect(fake,{maxDocuments:10,readTime});
 assert.equal(snap.readTime,readTime);
 assert.equal(snap.documents.length,4);
 assert.ok(calls.length>8);
 const list="https://firestore.googleapis.com/v1/"+root+"/records?readTime="+encodeURIComponent(readTime);
 assert.equal(validateSafeCall("GET",list+"&readTime="+encodeURIComponent(readTime)),false);
 assert.equal(validateSafeCall("GET",list+"&transaction=token"),false);
 assert.equal(validateSafeCall("PATCH",list),false);
 assert.equal(validateSafeCall("POST","https://firestore.googleapis.com/v1/"+root+":listCollectionIds",{readTime,transaction:"x"}),false);
 await assert.rejects(collect(()=>assert.fail("no requests"),{readTime:new Date(Date.now()-7200000).toISOString()}),/expired readTime/);
 await assert.rejects(collect(()=>assert.fail("no requests"),{readTime:new Date(Date.now()+60000).toISOString()}),/expired readTime/);
 await assert.rejects(collect(()=>assert.fail("no requests"),{readTime:"not-a-timestamp"}),/expired readTime/);
});
test("point-in-time differences remain unapproved, even if ordinary sales writes are plausible",()=>{
 const doc=(path,count)=>({path,value:{fields:{totalCount:{integerValue:String(count)},privateName:{stringValue:"SECRET_NAME"}},createTime:"2026-10-01T00:00:00Z",updateTime:"2026-10-02T00:00:00Z"}});
 const before={projectId:PROJECT,format:"firestore-rest-typed-v1",readTime:"2026-12-10T01:00:00.000Z",
   documents:[doc("records/private-old",5),doc("products/private-product",1),doc("records/private-unchanged",2)]};
 const after={...before,readTime:"2026-12-10T01:01:00.000Z",
   documents:[doc("records/private-new",3),doc("records/private-old",6),doc("records/private-unchanged",2)]};
 const copies=JSON.stringify([before,after]);
 const report=compareBusinessWindow(before,after);
 assert.deepEqual([report.added,report.removed,report.changed,report.unchanged],[1,1,1,1]);
 assert.equal(report.state,"DELTA_REQUIRES_INDEPENDENT_REVIEW");
 assert.equal(report.releaseAuthorized,false);
 assert.equal(report.authorizedBusinessWritesVerified,false);
 assert.equal(JSON.stringify([before,after]),copies);
 assert.ok(!/private-old|private-product|SECRET_NAME/.test(JSON.stringify(report)));
 const same=compareBusinessWindow(before,{...before,readTime:after.readTime});
 assert.equal(same.state,"NO_OBSERVED_DELTA");
 assert.equal(same.releaseAuthorized,false);
 assert.throws(()=>compareBusinessWindow(after,before),/Invalid business snapshot window/);
 assert.throws(()=>compareBusinessWindow(before,{...after,projectId:"other"}),/Unknown archive/);
});

test("business window matches exact self-company correction evidence, never authorizes an actor",()=>{
 const s=stringValue=>({stringValue}),n=integerValue=>({integerValue:String(integerValue)}),ts=timestampValue=>({timestampValue});
 const t0="2026-12-10T01:00:00.000Z",t1="2026-12-10T01:01:00.000Z",stamp="2026-12-10T01:00:30.000Z";
 const id="private-company_private-person_2026-12-10",path="records/"+id,actor="private-actor";
 const projection=count=>({memberNameSnapshot:s("PRIVATE_NAME"),teamId:s("private-team"),teamNameSnapshot:s("private-team-name"),
   workLocation:s("private-location"),results:{mapValue:{fields:{sku:{mapValue:{fields:{count:n(count)}}}}}},
   totalCount:n(count),totalRevenue:n(count*100),reportStatus:s("submitted")});
 const fields=(count,time)=>({...projection(count),companyId:s("private-company"),uid:s("private-person"),date:s("2026-12-10"),
   createdByUid:s(actor),createdAt:ts(t0),updatedByUid:s(actor),updatedAt:ts(time),reportedAt:ts(time)});
 const row=(path,fields,createTime,updateTime)=>({path,value:{fields,createTime,updateTime}});
 const old=row(path,fields(1,t0),t0,t0),updated=row(path,fields(2,stamp),t0,stamp);
 const audit=row("recordCorrections/private-audit",{companyId:s("private-company"),recordId:s(id),recordUid:s("private-person"),
   recordDate:s("2026-12-10"),changedByUid:s(actor),changedByName:s("PRIVATE_NAME"),before:{mapValue:{fields:projection(1)}},
   after:{mapValue:{fields:projection(2)}},createdAt:ts(stamp)},stamp,stamp);
 const snap=(documents,readTime)=>({projectId:PROJECT,format:"firestore-rest-typed-v1",readTime,documents});
 const before=snap([old],t0);
 const report=docs=>compareBusinessWindow(before,snap(docs,t1));
 const good=report([audit,updated]);
 assert.equal(good.classification.correctionEvidenceMatches,1);
 assert.equal(good.classification.matchedNewAuditDocuments,1);
 assert.equal(good.classification.unexplainedChanges,0);
 assert.equal(good.classification.actorAuthorizationVerified,false);
 assert.equal(good.authorizedBusinessWritesVerified,false);
 assert.equal(good.releaseAuthorized,false);
 assert.ok(!/private-person|PRIVATE_NAME|private-audit|private-actor/.test(JSON.stringify(good)));
 const bad=structuredClone(audit);bad.value.fields.after.mapValue.fields.totalCount=n(999);
 const differentActor=structuredClone(audit);differentActor.value.fields.changedByUid=s("other");
 const differentStamp=structuredClone(audit);differentStamp.value.updateTime=t1;
 const changedIdentity=structuredClone(updated);changedIdentity.value.fields.uid=s("other");
 const changedUnknown=structuredClone(updated);changedUnknown.value.fields.unknownPrice=n(999);
 for(const docs of [[updated],[updated,bad],[updated,differentActor],[updated,differentStamp],[changedIdentity,audit],
   [changedUnknown,audit],[updated,audit,{...audit,path:"recordCorrections/duplicate"}]]){
   const result=report(docs);
   assert.equal(result.classification.correctionEvidenceMatches,0);
   assert.ok(result.classification.unexplainedChanges>0);
   assert.equal(result.releaseAuthorized,false);
 }
 assert.equal(report([]).classification.removedDocuments,1);
 assert.equal(report([old,row("companies/private-company/partnerWorkAudits/new",{},stamp,stamp)]).classification.unexplainedChanges,1);
 const createFields={...fields(1,stamp),uid:s("new-person"),createdAt:ts(stamp)};
 const created=row("records/private-company_new-person_2026-12-10",createFields,stamp,stamp);
 assert.equal(report([old,created]).classification.newRecordShapeMatches,1);
 const duplicate={...created,path:"records/duplicate"};
 assert.equal(report([old,created,duplicate]).classification.newRecordShapeMatches,0);
 assert.equal(report([old,created,duplicate]).classification.unexplainedChanges,2);
});

test("partner window reconciles versioned staff entries, new audit and separate daily ledgers without granting release",()=>{
 const s=stringValue=>({stringValue}),n=integerValue=>({integerValue:String(integerValue)}),ts=timestampValue=>({timestampValue});
 const map=counts=>({mapValue:{fields:Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,n(v)]))}});
 const categories=["NURO","SBMNP","YMMNP","YM純新規","SB光・AIR","ウォーター","つばさ・HTB","太陽光・蓄電池AP","U-NEXT"];
 const counts=v=>map(Object.fromEntries(categories.map(k=>[k,k==="NURO"?v:0])));
 const a="2026-12-10T01:00:00.000Z",b="2026-12-10T01:01:00.000Z",stamp="2026-12-10T01:00:30.000Z";
 const date="2026-12-10",cid="private-partner",hub="private-hub",staff="private-staff";
 const entry="companies/"+cid+"/partnerWorkEntries/"+date+"__"+staff;
 const daily="companies/"+hub+"/partnerWorkCountDays/"+date+"/reports/"+cid;
 const auditPath="companies/"+cid+"/partnerWorkAudits/"+date+"__"+staff+"__v2";
 const row=(path,fields,createTime=a,updateTime=a)=>({path,value:{fields,createTime,updateTime}});
 const staffFields=(v,version,time)=>({companyId:s(cid),hubCompanyId:s(hub),staffId:s(staff),date:s(date),
  counts:counts(v),totalCount:n(v),version:n(version),privateCounts:map({custom:3}),privateTotalCount:n(3),
  ownerProductCounts:map({individual:4}),ownerProductTotalCount:n(4),staffNameSnapshot:s("PRIVATE_PERSON"),
  teamIdSnapshot:s("private-team"),workLocation:s("private-site"),updatedByUid:s("private-actor"),updatedAt:ts(time),createdAt:ts(a)});
 const summaryFields=(v,time)=>({source:s("staff-entries-v1"),hubCompanyId:s(hub),partnerCompanyId:s(cid),date:s(date),
  counts:counts(v),totalCount:n(v),ownerProductCounts:map({individual:4}),ownerProductTotalCount:n(4),
  partnerName:s("PRIVATE_COMPANY"),updatedAt:ts(time),createdAt:ts(a)});
 const old=row(entry,staffFields(2,1,a)),oldDaily=row(daily,summaryFields(2,a));
 const updated=row(entry,staffFields(5,2,stamp),a,stamp),newDaily=row(daily,summaryFields(5,stamp),a,stamp);
 const audit=row(auditPath,{...updated.value.fields,createdAt:ts(stamp),previousCounts:counts(2),
  previousPrivateCounts:map({custom:3}),previousOwnerProductCounts:map({individual:4})},stamp,stamp);
 const snap=(documents,readTime)=>({projectId:PROJECT,format:"firestore-rest-typed-v1",documents,readTime});
 const before=snap([old,oldDaily],a),report=docs=>compareBusinessWindow(before,snap(docs,b));
 const good=report([updated,newDaily,audit]);
 assert.equal(good.partnerClassification.matchedTransactions,1);
 assert.equal(good.partnerClassification.matchedDocuments,3);
 assert.equal(good.partnerClassification.unexplainedChanges,0);
 assert.equal(good.partnerClassification.crossLedgerSemanticOverlapVerified,false);
 assert.equal(good.partnerClassification.rankingOutputVerified,false);
 assert.equal(good.releaseAuthorized,false);
 assert.ok(!/PRIVATE_PERSON|private-staff|private-hub|private-actor/.test(JSON.stringify(good)));
 const double=structuredClone(newDaily);double.value.fields.counts=counts(10);double.value.fields.totalCount=n(10);
 const individualLost=structuredClone(newDaily);delete individualLost.value.fields.ownerProductCounts;delete individualLost.value.fields.ownerProductTotalCount;
 const badAudit=structuredClone(audit);badAudit.value.fields.previousCounts=counts(1);
 const skipped=structuredClone(updated);skipped.value.fields.version=n(3);
 const moved=structuredClone(updated);moved.value.fields.teamIdSnapshot=s("other");
 for(const docs of [[updated,double,audit],[updated,individualLost,audit],[updated,newDaily,badAudit],
  [updated,newDaily],[skipped,newDaily,audit],[moved,newDaily,audit]]){
  const result=report(docs);
  assert.equal(result.partnerClassification.matchedTransactions,0);
  assert.ok(result.partnerClassification.unexplainedChanges>0);
  assert.equal(result.releaseAuthorized,false);
 }
 assert.equal(report([updated,double,audit]).partnerClassification.aggregateMismatches,1);
 assert.equal(report([newDaily,audit]).partnerClassification.removedDocuments,1);
});
