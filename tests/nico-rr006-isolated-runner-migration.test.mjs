import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateIsolatedMigrationCheckout} from '../tools/production/rr006-isolated-runner-migration.mjs';
const fixed='628dc40bd39433cc6462292e1da65826191f06d3',prior='cc0cd5dc4fafbb43bc9f407fb0ef9bc705629bc0',adopted='6648e45e9678bbc113bc5d72ba39230c431be016',next='b'.repeat(40),main='c'.repeat(40),H='a'.repeat(64);
function fixture(hosting=false){
 const approval={rulesCutover:{reviewedMainSha:fixed},recoveryCompatibility:{fixedMain:fixed,codeRevision:prior,recoveryPr:851},
  isolatedBusinessPolicy:{reviewedRunnerSha:next},isolatedRunnerMigration:{schema:'nico-rr006-isolated-runner-migration-v1',pr:859,priorRunnerSha:prior,reviewedRunnerSha:next,reviewSha256:H,adoptionSha256:'42cd1995d6918a80ae29b3df2abf093c6b192c1e59af38ff13d37561662df1a2',hostingMainSha:hosting?main:null}};
 const repo={full_name:'Keikei-p/-'},p849={merged:true,merge_commit_sha:fixed,head:{sha:fixed,repo}};
 const p851={head:{sha:prior,repo},base:{sha:fixed,ref:'main'}};
 const p859={head:{sha:next,repo},base:{sha:hosting?fixed:prior,ref:hosting?'main':'old'},merged:hosting,merge_commit_sha:hosting?main:null};
 const state={head:hosting?main:next,main:hosting?main:fixed,changed:'tools/production/nico-release-003-functions.mjs',review:[],dirty:'',index:'H file\0',tree:H,parents:main+' '+fixed+' '+next,p849,p851,p859};
 const git=(...a)=>{const key=a.join(' ');if(key==='rev-parse --show-toplevel')return '/repo';if(key==='rev-parse HEAD')return state.head;if(key==='rev-parse origin/main')return state.main;if(key==='remote get-url origin')return 'https://github.com/Keikei-p/-.git';if(key.includes('^{tree}'))return state.tree;if(a[0]==='rev-list')return state.parents;if(a[0]==='status')return state.dirty;if(a[0]==='ls-files')return state.index;if(a[0]==='merge-base')return '';if(a[0]==='diff')return state.changed;throw Error('UNEXPECTED_GIT '+key)};
 const gh=e=>{if(e.includes('/reviews?'))return state.review;if(e.endsWith('/pulls/849'))return state.p849;if(e.endsWith('/pulls/851'))return state.p851;if(e.endsWith('/pulls/859'))return state.p859;if(e.endsWith('/git/ref/heads/main'))return {object:{sha:state.main}};if(e.includes('/git/commits/'))return {tree:{sha:H}};throw Error('UNEXPECTED_GH')};
 return {state,args:{root:'/repo',approval,git,gh,hosting,workflowSha:hosting?main:undefined}};
}
test('preserve old PR849 authority with separately reviewed Functions runner',()=>{const f=fixture();assert.equal(validateIsolatedMigrationCheckout(f.args),f.state.p849)});
test('Hosting requires exact manually merged main tree',()=>{const f=fixture(true);assert.equal(validateIsolatedMigrationCheckout(f.args),f.state.p849)});
const bad=[
 f=>f.args.approval.recoveryCompatibility.codeRevision=next,
 f=>f.args.approval.isolatedRunnerMigration.adoptionSha256=H,
 f=>f.state.p851.head.sha=next,
 f=>f.state.p859.head.sha=prior,
 f=>f.state.main=main,
 f=>f.state.changed='firestore.rules',
 f=>f.state.review=[{user:{login:'reviewer'},state:'CHANGES_REQUESTED'}],
 f=>f.state.dirty=' M file',
 f=>f.state.index='S file\0',
 f=>f.state.head=prior
];
for(let i=0;i<bad.length;i++)test('reject invalid migration '+i,()=>{const f=fixture();bad[i](f);assert.throws(()=>validateIsolatedMigrationCheckout(f.args))});
for(const [name,mutate] of [['unmerged',f=>f.state.p859.merged=false],['wrong workflow',f=>f.args.workflowSha=next],['wrong tree',f=>f.state.tree='d'.repeat(64)],['wrong main',f=>f.state.main=fixed]])test('reject Hosting '+name,()=>{const f=fixture(true);mutate(f);assert.throws(()=>validateIsolatedMigrationCheckout(f.args))});

test('preserve historical fixed base even when GitHub reports advanced main on old open PR',()=>{const f=fixture(true);f.state.p851.base.sha=main;f.state.p859.base.sha=main;assert.equal(validateIsolatedMigrationCheckout(f.args),f.state.p849)});
test('reject unexpected merge parents despite matching tree',()=>{const f=fixture(true);f.state.parents=main+' '+prior+' '+next;assert.throws(()=>validateIsolatedMigrationCheckout(f.args))});

// Exercise the actual Stage10 paths in the successor range only. The historical
// fixedMain -> priorRunner range remains subject to its original exact allowlist.
const stage10AddedPaths=Object.freeze(["tools/production/rr006-stage10-formal-adoption.mjs","tests/nico-rr006-stage10-formal-adoption.test.mjs","tests/nico-rr006-stage10-formal-adoption-candidate.test.mjs","tests/nico-rr006-stage10-formal-adoption-integration.test.mjs"]);
function stage10PathFixture(hosting=false,unexpected=false){
 const f=fixture(hosting),git=f.args.git;
 f.args.git=(...a)=>a[0]==='diff'&&a[1]==='--name-only'&&a[2]===prior&&a[3]===next
  ? [f.state.changed,...stage10AddedPaths,...(unexpected?['tools/production/unreviewed.mjs']:[])].join('\n')
  :git(...a);
 return f;
}
for(const hosting of [false,true])test('Stage10 exact successor paths allowed without changing historical authority '+hosting,()=>{
 const f=stage10PathFixture(hosting);assert.equal(validateIsolatedMigrationCheckout(f.args),f.state.p849);
});
test('Stage10 successor still rejects any unlisted path',()=>{
 const f=stage10PathFixture(false,true);assert.throws(()=>validateIsolatedMigrationCheckout(f.args),/ISOLATED_MIGRATION_SCOPE_CHANGED/);
});

// The compatible Hosting entry point delegates private and inline approval
// transport to the canonical Functions reader without relaxing authority.
import {compatibleHostingOwnerApproval} from '../tools/hosting/nico-release-003.mjs';
test('Hosting private and inline approval transport uses exact canonical reader',async()=>{
 const comment={id:123,user:{login:'Keikei-p',id:313776214},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832'};
 const binding='a'.repeat(64),request=()=>{throw Error('UNEXPECTED_REQUEST')},result={candidate:'fixture'};
 let calls=0;
 const read=(c,id,b,kind,r)=>{assert.equal(c,comment);assert.equal(id,'123');assert.equal(b,binding);assert.equal(kind,'release');assert.equal(r,request);calls++;return result};
 comment.body=JSON.stringify({schema:'nico-rr006-private-owner-approval-v1',binding,kind:'release',generation:'1234',sha256:H});
 assert.equal(await compatibleHostingOwnerApproval(comment,'123',request,read),result);
 comment.body=JSON.stringify({releaseReadiness:{freshAttemptReview:{attemptBindingSha256:binding}}});
 assert.equal(await compatibleHostingOwnerApproval(comment,'123',request,read),result);
 assert.equal(calls,2);
});
test('Hosting approval transport rejects wrong owner, issue and id; propagates reader failure',async()=>{
 const c={id:123,user:{login:'Keikei-p',id:313776214},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832',body:'{}'};
 const read=()=>{throw Error('PIN_HASH_MISMATCH')};
 for(const bad of [{...c,id:124},{...c,user:{...c.user,id:0}},{...c,issue_url:'https://api.github.com/repos/Keikei-p/-/issues/833'}])
  await assert.rejects(compatibleHostingOwnerApproval(bad,'123',null,read),/OWNER_ISSUE_APPROVAL_REQUIRED/);
 await assert.rejects(compatibleHostingOwnerApproval(c,'123',null,read),/PIN_HASH_MISMATCH/);
});

// Required main-branch CI uses Firebase's current minimum Java version.
// Only its validation workflow and existing signoff path are in this reviewed
// successor scope; an unrelated deployment workflow remains forbidden.
test('reviewed CI runtime/signoff paths are allowed only in successor scope',()=>{
 const f=fixture(true),git=f.args.git;
 f.args.git=(...a)=>a[0]==='diff'&&a[1]==='--name-only'&&a[2]===prior&&a[3]===next
  ? [f.state.changed,'.github/workflows/pr38-validation.yml','docs/SALES_RELEASE_SIGNOFF.md'].join('\n'):git(...a);
 assert.equal(validateIsolatedMigrationCheckout(f.args),f.state.p849);
});
test('unrelated production deploy workflow is still outside successor scope',()=>{
 const f=fixture(true),git=f.args.git;
 f.args.git=(...a)=>a[0]==='diff'&&a[1]==='--name-only'&&a[2]===prior&&a[3]===next
  ? [f.state.changed,'.github/workflows/pr38-validation.yml','.github/workflows/firebase-production-deploy.yml'].join('\n'):git(...a);
 assert.throws(()=>validateIsolatedMigrationCheckout(f.args),/ISOLATED_MIGRATION_SCOPE_CHANGED/);
});
