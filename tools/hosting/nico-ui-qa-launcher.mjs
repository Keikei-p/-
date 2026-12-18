// Existing-PC only. No install, no deployment, no credentials collected.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {existsSync,statSync,readdirSync,mkdtempSync,writeFileSync,symlinkSync,unlinkSync,rmdirSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const REPO='Keikei-p/-';
const BLOB='d3c065b8e3acd61ac5fbd6f2c1284aaed9a7eb8d';
const HEAD='f1f7d58425dd58cc5d11bf5c2e4783382ee60746';
const need=(ok,why)=>{if(!ok)throw Error(why)};
export function verifiedBlob(reply,pin){
  need(reply?.sha===pin&&reply.encoding==='base64'&&typeof reply.content==='string','BLOB_REPLY_INVALID');
  const b=Buffer.from(reply.content,'base64');
  need(b.length>0&&b.length<100000&&createHash('sha1').update(Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])).digest('hex')===pin,'BLOB_HASH_MISMATCH');
  return b;
}
const gh=args=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:1024*1024});
export function roots({cwd=process.cwd(),home=homedir(),local=process.env.LOCALAPPDATA,explicit=process.env.NICO_QA_PLAYWRIGHT_ROOT}={}){
  const parents=[home,join(home,'Dev'),join(home,'Documents'),...(local?[local]:[])];
  const out=[...(explicit?[resolve(explicit)]:[]),cwd];
  for(const parent of parents){out.push(parent);try{for(const d of readdirSync(parent,{withFileTypes:true}))if(d.isDirectory()&&/nico|sales|playwright|project-forge|csqa|sgqa/i.test(d.name))out.push(join(parent,d.name))}catch{}}
  return [...new Set(out)];
}
function findPlaywright(){
  for(const root of roots()){
    try{
      const req=createRequire(join(resolve(root),'package.json'));
      const manifest=req.resolve('playwright/package.json');
      const moduleDir=dirname(manifest),modules=dirname(moduleDir);
      if(!existsSync(join(modules,'playwright-core','package.json')))continue;
      const pw=req('playwright');
      if(typeof pw.chromium?.launch!=='function'||typeof pw.chromium?.executablePath!=='function')continue;
      const binary=pw.chromium.executablePath();
      if(!existsSync(binary)||!statSync(binary).isFile())continue;
      return {modules};
    }catch{}
  }
  throw Error('EXISTING_PLAYWRIGHT_CHROMIUM_NOT_FOUND');
}
function selftest(){
  const b=Buffer.from('fixture\n'),sha=createHash('sha1').update(Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])).digest('hex');
  assert.deepEqual(verifiedBlob({sha,encoding:'base64',content:b.toString('base64')},sha),b);
  assert.throws(()=>verifiedBlob({sha,encoding:'base64',content:Buffer.from('changed').toString('base64')},sha),/BLOB_HASH_MISMATCH/);
  assert.throws(()=>verifiedBlob({sha:'wrong',encoding:'base64',content:b.toString('base64')},sha),/BLOB_REPLY_INVALID/);
  assert.equal(roots({cwd:process.cwd(),home:tmpdir(),local:null,explicit:process.cwd()})[0],process.cwd());
  console.log('LAUNCHER_SELFTEST=4/4 PASS; NO_NETWORK');
}
function run(mode){
  need(Number(process.versions.node.split('.')[0])>=22,'NODE_22_OR_NEWER_REQUIRED');
  need(['--prepare','--interactive-readonly'].includes(mode),'EXPLICIT_MODE_REQUIRED');
  need(gh(['api','repos/'+REPO+'/pulls/862','--jq','.head.sha']).trim()===HEAD,'CANDIDATE_HEAD_CHANGED');
  const raw=verifiedBlob(JSON.parse(gh(['api','repos/'+REPO+'/git/blobs/'+BLOB])),BLOB);
  const pw=findPlaywright();
  const dir=mkdtempSync(join(tmpdir(),'nico-qa-'));
  const script=join(dir,'qa.mjs'),modules=join(dir,'node_modules');
  let linked=false,written=false;
  try{
    writeFileSync(script,raw,{flag:'wx',mode:0o600});written=true;
    symlinkSync(pw.modules,modules,process.platform==='win32'?'junction':'dir');linked=true;
    execFileSync(process.execPath,['--check',script],{stdio:['ignore','pipe','ignore']});
    console.log('QA_SOURCE_HASH=PASS; CANDIDATE_HEAD=PASS; EXISTING_PLAYWRIGHT=FOUND; NO_INSTALL');
    if(mode==='--prepare'){console.log('QA_PREPARE=PASS; NO_ACCOUNT_LOGIN; NO_DEPLOY');return}
    const child=spawnSync(process.execPath,[script,'--interactive-readonly'],{stdio:'inherit',cwd:dir,env:process.env});
    need(!child.error&&child.status===0,'QA_CHILD_STOPPED');
  }finally{
    // Remove only files created in this new temp directory, not its dependency target.
    if(linked)unlinkSync(modules);
    if(written)unlinkSync(script);
    rmdirSync(dir);
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{if(process.argv[2]==='--selftest')selftest();else run(process.argv[2]??'--prepare')}
  catch(e){console.error('QA_LAUNCHER_STOP; '+(/^[A-Z][A-Z0-9_]{2,100}$/.test(e?.message??'')?e.message:'UNVERIFIED_ERROR')+'; NO_DEPLOY');process.exitCode=1}
}
