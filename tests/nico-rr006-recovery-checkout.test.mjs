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
  ['ls-files -v -z','H source.mjs\0'],['rev-parse HEAD',head],['rev-parse --show-toplevel','/reviewed/repo'],
  ['status --porcelain --untracked-files=all --ignored',''],['rev-parse origin/main',fixed],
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
 assert.ok(x.calls.every(([kind,k])=>kind==='gh'||/^(rev-parse|status|ls-files|remote get-url|merge-base|diff)/.test(k)));
});
const reject=(label,change,reason)=>test(label,()=>{
 const x=setup();change(x);assert.throws(()=>validateRecoveryCheckout(x.args),reason);
});
reject('rejects missing Owner compatibility',x=>delete x.args.releaseApproval.recoveryCompatibility,/COMPATIBILITY_REQUIRED/);
reject('rejects substituted compatibility policy',x=>x.args.policy.designReviewSha256='e'.repeat(64),/COMPATIBILITY_REQUIRED/);
reject('rejects dirty checkout',x=>x.gitValues.set('status --porcelain --untracked-files=all --ignored',' M source.mjs'),/CHECKOUT_REQUIRED/);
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
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Worker} from 'node:worker_threads';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {sha256,fingerprint} from '../tools/hosting/nico-release-003.mjs';
import {verifyExecutable,validatedManifest,writeEvidenceNoClobber,publishSet,readCollection,reserveObservation,generationPath,verifyEvidenceDirectory} from '../tools/production/rr006-stage-recover.mjs';
const runner=new URL('../tools/production/rr006-stage-recover.mjs',import.meta.url);
const temp=()=>fs.realpathSync(fs.mkdtempSync(join(tmpdir(),'nico safe ')));
const files={'dossier.json':'{}','journal-observed.json':'{}','official-responses.json':'[]','archive-before.zip':Buffer.from([0,1,2])};
for(const name of ['new.txt','gh.exe','tools/production/shim.mjs']){
 reject('untracked '+name,x=>x.gitValues.set('status --porcelain --untracked-files=all --ignored','?? '+name),/CHECKOUT_REQUIRED/);
}
test('CLI bootstrap stops before invoking any command without independent trust',()=>{
 const result=spawnSync(process.execPath,[fileURLToPath(runner),'--collect','1',temp()],{encoding:'utf8',env:{...process.env,NICO_TRUSTED_COMMANDS:'{}'},timeout:10000});
 assert.equal(result.status,1);
 assert.match(result.stderr,/REVIEWED_COMMAND_MANIFEST_REQUIRED/);
});
test('manifest rejects unregistered profiles even with caller digest; executable accepts exact bytes under a path with spaces',()=>{
 const path=join(temp(),'test fixture.exe');
 fs.writeFileSync(path,'fixture');
 const pin={path,sha256:sha256('fixture')},pins={git:pin,gh:pin,gcloud:pin};
 assert.equal(verifyExecutable(pin),path);
 assert.throws(()=>validatedManifest(JSON.stringify(pins),fingerprint(pins)),/REVIEWED_COMMAND_MANIFEST_REQUIRED/);
 assert.throws(()=>validatedManifest('{}',fingerprint(pins)),/MANIFEST/);
 assert.throws(()=>verifyExecutable({...pin,path:'gh'}),/PIN_REQUIRED/);
 fs.writeFileSync(path,'changed');
 assert.throws(()=>verifyExecutable(pin),/MISMATCH/);
});
test('ACL inspection does not change access rules', {skip:process.platform!=='win32'},()=>{
 const dir=temp();
 const acl=()=>spawnSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',['-NoProfile','-NonInteractive','-Command','[System.IO.Directory]::GetAccessControl($env:NICO_TEST_DIR).GetSecurityDescriptorSddlForm([System.Security.AccessControl.AccessControlSections]::Access)'],{encoding:'utf8',env:{...process.env,NICO_TEST_DIR:dir}}).stdout.trim();
 const before=acl();assert.ok(before);
 assert.throws(()=>verifyEvidenceDirectory(dir),/ACL_POLICY_REJECTED/);
 assert.equal(acl(),before);
});
test('existing evidence and directory survive repeated publication',()=>{
 const d=temp();publishSet(d,'collection',files);
 assert.equal(readCollection(d).get('dossier.json').toString(),'{}');
 assert.throws(()=>publishSet(d,'collection',{'dossier.json':'other'}),/EEXIST/);
 assert.throws(()=>writeEvidenceNoClobber(d,'../escape','invalid'),/NAME_INVALID/);
 assert.equal(readCollection(d).get('dossier.json').toString(),'{}');
 reserveObservation(d);assert.throws(()=>reserveObservation(d),/EEXIST/);
 fs.writeFileSync(join(d,'dossier.json'),'changed');
 assert.throws(()=>readCollection(d),/COLLECTION_CHANGED/);
});
for(const failure of ['fsyncSync','linkSync','openSync']){
 test('preserve prior bytes and reject incomplete set after '+failure,t=>{
  const d=temp(),original=fs.openSync;let collision;
  const stub=t.mock.method(fs,failure,(...args)=>{
   if(failure==='openSync'){
    collision=args[0];const fd=original(collision,'wx');fs.writeFileSync(fd,'other');fs.closeSync(fd);
   }
   throw Error('injected');
  });
  syncBuiltinESMExports();
  try{assert.throws(()=>publishSet(d,'collection',files),/injected/);}
  finally{stub.mock.restore();syncBuiltinESMExports();}
  if(collision)assert.equal(fs.readFileSync(collision,'utf8'),'other');
  assert.throws(()=>readCollection(d),/ENOENT/);
  assert.equal(fs.existsSync(join(d,'dossier.json')),false);
 });
}
test('two independent writers can reserve only one observation',async()=>{
 const d=temp();
 const run=()=>new Promise((ok,fail)=>{
  const worker=new Worker("const {workerData,parentPort}=require('node:worker_threads');import(workerData.url).then(m=>{try{m.reserveObservation(workerData.dir);parentPort.postMessage('ok')}catch(e){parentPort.postMessage(e.code)}})",{eval:true,workerData:{url:runner.href,dir:d}});
  worker.once('error',fail);worker.once('message',ok);
 });
 assert.deepEqual((await Promise.all([run(),run()])).sort(),['EEXIST','ok']);
});
test('process exits after first artifact and no consumer accepts partial evidence',()=>{
 const dir=temp();
 const source="import {writeEvidenceNoClobber} from "+JSON.stringify(runner.href)+";writeEvidenceNoClobber(process.argv[1],'dossier.json','first');process.exit(19)";
 const result=spawnSync(process.execPath,['--input-type=module','-e',source,dir],{timeout:10000});
 assert.equal(result.status,19);
 assert.throws(()=>readCollection(dir),/ENOENT/);
 assert.throws(()=>publishSet(dir,'collection',files),/EEXIST/);
 assert.equal(fs.readFileSync(join(dir,'dossier.json'),'utf8'),'first');
});
test('uncommitted observation cannot be resumed by a second writer',()=>{
 const dir=temp();
 const first=reserveObservation(dir);
 writeEvidenceNoClobber(first,'observation-responses.json','original');
 assert.throws(()=>reserveObservation(dir),/EEXIST/);
 assert.equal(fs.existsSync(join(first,'observation-complete.json')),false);
 assert.equal(fs.readFileSync(join(first,'observation-responses.json'),'utf8'),'original');
});

for(const status of ['!! ignored.env',' D deleted.mjs','D  staged.mjs']){
 reject('reject tree '+status,x=>x.gitValues.set('status --porcelain --untracked-files=all --ignored',status),/CHECKOUT_REQUIRED/);
}
for(const flag of ['S','s','h']){
 reject('reject hidden index '+flag,x=>x.gitValues.set('ls-files -v -z','H ok\0'+flag+' hidden\0'),/CHECKOUT_REQUIRED/);
}
test('append generations without replacing a partial collection or observation',()=>{
 const root=temp(),a='a'.repeat(32),b='b'.repeat(32);
 const old=generationPath(root,'collection',a),fresh=generationPath(root,'collection',b);
 fs.mkdirSync(old);writeEvidenceNoClobber(old,'dossier.json','old');
 fs.mkdirSync(fresh);publishSet(fresh,'collection',files);
 assert.throws(()=>readCollection(old),/ENOENT/);
 assert.equal(readCollection(fresh).get('dossier.json').toString(),'{}');
 assert.equal(fs.readFileSync(join(old,'dossier.json'),'utf8'),'old');
 const previous=reserveObservation(fresh,a);
 writeEvidenceNoClobber(previous,'partial.json','keep');
 assert.throws(()=>reserveObservation(fresh,a),/EEXIST/);
 assert.notEqual(reserveObservation(fresh,b),previous);
 assert.equal(fs.readFileSync(join(previous,'partial.json'),'utf8'),'keep');
 assert.throws(()=>reserveObservation(fresh,'../other'),/INVALID_EVIDENCE_GENERATION/);
});

test('accepts only the exact historical handoff archive test path',()=>{
 const x=setup();x.gitValues.set('diff --name-only '+fixed+' '+head,'tests/nico-rr006-handoff-archive.test.mjs');
 assert.equal(validateRecoveryCheckout(x.args),x.prior);
});
reject('rejects a neighboring unreviewed historical handoff test path',x=>x.gitValues.set('diff --name-only '+fixed+' '+head,'tests/nico-rr006-handoff-archive-other.test.mjs'),/CHECKOUT_SCOPE_CHANGED/);
