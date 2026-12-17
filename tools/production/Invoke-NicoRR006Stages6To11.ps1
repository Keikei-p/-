# DRAFT / NO DEPLOY until independent review. Reuses the existing official runner.
# Run outside the fixed reviewed checkout. One explicitly selected stage per invocation.
param(
    [Parameter(Mandatory=$true)][ValidateRange(6,11)][int]$Stage,
    [Parameter(Mandatory=$true)][ValidatePattern('^[^\s@]+@[^\s@]+$')][string]$OwnerEmail,
    [Parameter(Mandatory=$true)][ValidatePattern('^[A-Za-z0-9_-]+$')][string]$PrivateEvidenceFolderId,
    [switch]$PreviewOnly
)
& {
    $ErrorActionPreference='Stop'
    $PSNativeCommandUseErrorActionPreference=$false
    $root=Join-Path $env:LOCALAPPDATA 'NICO_RR006_OBSERVE_ba777d22'
    if (!(Test-Path -LiteralPath $root -PathType Container)) { throw 'CHECKOUT_NOT_FOUND' }
    $actual=(& git.exe -C $root rev-parse HEAD | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $actual -cne 'ba777d2205dd00c57a30b0d26226e43ec658741f') { throw 'REVIEWED_HEAD_MISMATCH' }
    $source=@'
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import * as f from './tools/production/nico-release-003-functions.mjs';
import * as h from './tools/hosting/nico-release-003.mjs';
import {validateRecoveryCheckout} from './tools/production/rr006-recovery-checkout.mjs';
import {validatedManifest} from './tools/production/rr006-stage-recover.mjs';
const HEAD='ba777d2205dd00c57a30b0d26226e43ec658741f',BIND='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',PLAN='5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f';
const RELEASE='7727689689',REPO='repos/Keikei-p/-',ISSUE=REPO+'/issues/832',OWNER=313776214;
const names=['getPartnerPublishedTabs','getOwnerPartnerTabPublication','setOwnerPartnerTabPublication','getPartnerPublishedOptionalTab','getVerifiedJointCountRanking','listHubPartnerCounts','getPartnerWorkspace','submitPartnerWorkspaceCounts','correctHubPartnerCounts','submitPartnerWorkspaceCounts','correctHubPartnerCounts'];
const required=['tabPolicyRead','ownerTabRead','ownerTabAuthorization','optionalReportsDailyHistoryGoals','jointRankingProductPersonTeam','ownerCountListParity','sharedCountReadParity','regularSaveReadback','correctionReaggregation','individualSaveReadback','individualCorrectionReaggregation'];
const root=realpathSync(process.cwd()),token=process.env.NICO_BATCH_ADC,mode=process.env.NICO_BATCH_MODE,manual=process.env.NICO_BATCH_MANUAL,expected=process.env.NICO_BATCH_GENERATION,expectedReceipt=process.env.NICO_BATCH_RECEIPT,stage=Number(process.env.NICO_BATCH_STAGE);
let ghExe=process.env.NICO_BATCH_GH;for(const k of Object.keys(process.env))if(k.startsWith('NICO_BATCH_'))delete process.env[k];
const ck=(x,m)=>{if(!x)throw Error(m)},fp=h.fingerprint;
const env={...process.env,GIT_OPTIONAL_LOCKS:'0'};for(const k of Object.keys(env))if(/^(NODE_OPTIONS|NODE_PATH|PYTHON.*|GIT_(?!OPTIONAL_LOCKS$).*|GH_HOST|CLOUDSDK_.*)$/i.test(k))delete env[k];
const cmd=(exe,args)=>execFileSync(exe,args,{cwd:root,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:64*1024*1024,stdio:['ignore','pipe','ignore']}).trim();
const gh=(...args)=>JSON.parse(cmd(ghExe,['api',...args]));
const validOwner=(row,id)=>String(row.id)===id&&row.user?.id===OWNER&&row.user?.login==='Keikei-p'&&row.issue_url==='https://api.github.com/'+ISSUE;
const owner=id=>{ck(/^[1-9]\d*$/.test(id),'INVALID_COMMENT_ID');const row=gh(ISSUE.replace(/\/832$/,'/comments/')+id);ck(validOwner(row,id),'OWNER_COMMENT_INVALID');return row;};
const get=f.functionTransport(token,false,false);
let entered=false;
function receiptMatches(r,j,bundle){try{f.checkBusiness(r,{planHash:bundle.planHash,stage:j.done.length,revision:j.done.at(-1).proof.revision,checkpointAt:j.checkpointAt,inventorySha256:fp(j.inventory)});if(j.done.length===9&&!['legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility','compatibleReadersAndRankings'].every(k=>r.checks?.[k]==='PASS'))return false;return true;}catch(e){if(e?.message==='PREVIOUS_STAGE_AUTHENTICATED_BUSINESS_EVIDENCE_REQUIRED')return false;throw e;}}
function findReceipt(j,bundle){const pages=gh(ISSUE+'/comments?per_page=100','--paginate','--slurp');ck(Array.isArray(pages)&&pages.every(Array.isArray),'COMMENT_PAGINATION_INVALID');const candidates=[];for(const row of pages.flat()){const id=String(row.id);if(!validOwner(row,id))continue;let r;try{r=JSON.parse(row.body.trim());}catch{continue;}if(receiptMatches(r,j,bundle))candidates.push({id,r});}if(!candidates.length)return null;ck(new Set(candidates.map(x=>fp(x.r))).size===1,'MULTIPLE_DIFFERENT_VALID_RECEIPTS');return candidates.at(-1);}
function stageRoute(held,stage){
 const j=held?.state?.journal,n=j?.done?.length;
 ck(Number.isInteger(stage)&&stage>=6&&stage<=11&&Number.isInteger(n)&&n>=5&&n<=11&&/^[1-9]\d*$/.test(held.generation??'')&&
  j.rules?.state==='RULES_VERIFIED'&&!j.hosting&&Array.isArray(j.attemptedStages)&&!j.attemptedStages.some(x=>x.direction==='rollback'),'STAGE_SCOPE_OR_JOURNAL_STOP');
 if(held.state.phase==='running'&&held.state.claim?.operation==='functions-apply'&&held.state.claim.id&&n===stage-1&&
  j.pending?.index===stage-1&&j.pending?.direction==='apply'&&j.pending?.name===names[stage-1])
  return 'PENDING_OBSERVATION_REQUIRED';
 ck(held.state.phase==='idle'&&held.state.claim===null&&!j.pending,'OTHER_CLAIM_STOP');
 if(n>=stage)return 'ALREADY_COMPLETE';
 ck(n===stage-1&&!j.attemptedStages.some(x=>x.direction==='apply'&&x.stage===stage),'PREDECESSOR_OR_ATTEMPT_STOP');
 ck((n>=10)===(j.individualWriterExposed===true),'WRITER_EXPOSURE_STOP');
 return 'READY';
}
async function main(){
 ck(token?.length>30&&['preview','apply'].includes(mode),'INPUT_INVALID');
 const pin=JSON.parse(owner(RELEASE).body);ck(pin.generation==='1797320995802128'&&pin.sha256==='6bab6949f479362dbf58f1beb418510ee1f427f3840eb7d43e4c429f6bcace31','RELEASE_PIN_CHANGED');
 const approval=await f.readOwnerFunctionsApproval(owner(RELEASE),RELEASE,BIND,'release',get),pins=validatedManifest(JSON.stringify(approval.trustedCommands));ghExe=pins.gh.path;
 const who=gh('user');ck(who.id===OWNER&&who.login==='Keikei-p','OWNER_GITHUB_REQUIRED');
 const git=(...args)=>cmd(pins.git.path,['-c','core.fsmonitor=false','-c','safe.directory='+root,...args]);ck(git('rev-parse','HEAD')===HEAD,'HEAD_CHANGED');
 const reviewedPr=validateRecoveryCheckout({root,policy:approval.recoveryCompatibility,releaseApproval:approval,git,gh});
 const {bundle,initialJournal,reportBytes,billingBytes,recoveryDesignBytes}=await f.readCompatibleHostingEvidence(get,approval);
 ck(bundle.planHash===PLAN&&initialJournal.attemptBindingSha256===BIND&&bundle.plan.stages.length===11&&bundle.plan.stages.every((s,i)=>s.name==='projects/sales-management-cc116/locations/asia-northeast1/functions/'+names[i]),'FIXED_PLAN_CHANGED');
 h.bindOwnerBudget(approval,initialJournal,gh);
 const ro=f.freshReleaseCoordinator(get,bundle,initialJournal),held=await ro.read(),j=held.state.journal,n=j.done.length;
 const route=stageRoute(held,stage);
 if(route!=='READY'){
  ck(mode==='preview','PENDING_OR_COMPLETE_NO_RETRY');
  console.log(JSON.stringify({state:route,stage,completed:n,generation:held.generation,writes:0}));return;
 }
 const lineageAuthorities=await f.readRecoveryLineageAuthorities(j,approval,id=>f.readOwnerFunctionsApproval(owner(id),id,BIND,'handoff',get));
 const authorization={reviewedPr,reportBytes,billingBytes,recoveryDesignBytes,lineageAuthorities};f.validateFreshApproval({...authorization,approval,bundle,journal:j});
 const summary={completed:n,generation:held.generation,revision:j.done.at(-1).proof.revision,inventorySha256:fp(j.inventory),checkpointAt:j.checkpointAt,nextStage:n===11?null:n+1};
 if(n===11){console.log(JSON.stringify({...summary,state:'FUNCTIONS_11_CHECKPOINTS_CONFIRMED',next:'FINAL_BUSINESS_AND_HOSTING',writes:0}));return;}
 ck(!j.attemptedStages.some(x=>x.direction==='apply'&&x.stage===n+1),'NEXT_ALREADY_ATTEMPTED_STOP');
 const match=findReceipt(j,bundle),confirmation='CONFIRM_NICO_FUNCTION_STAGE '+(n+1)+' '+names[n]+' '+PLAN;
 if(!match){console.log(JSON.stringify({...summary,state:'AUTHENTICATED_RECEIPT_REQUIRED',requiredChecks:['existingLogin','selfRead','partnerCountRead','financeBoundary',required[n-1],...(n===9?['legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility','compatibleReadersAndRankings']:[])],writes:0}));return;}

 if(mode==='preview'){console.log(JSON.stringify({...summary,state:'READY_FOR_EXACT_CONFIRMATION',receiptId:match.id,confirmation,writes:0}));return;}
 ck(expected===held.generation&&expectedReceipt===match.id&&manual===confirmation,'PREVIEW_OR_CONFIRMATION_CHANGED');
 const previousBusiness=JSON.parse(owner(match.id).body.trim());ck(fp(previousBusiness)===fp(match.r)&&receiptMatches(previousBusiness,j,bundle),'RECEIPT_CHANGED');
 const current=await ro.read();ck(current.generation===held.generation&&fp(current.state)===fp(held.state),'JOURNAL_MOVED_STOP');
 const coordinator=f.freshReleaseCoordinator(f.functionTransport(token,false,true),bundle,initialJournal);
 entered=true;await f.runCompatibleOperation({coordinator,bundle,initialJournal,operation:'functions-apply',approval,authorization,expectedGeneration:held.generation,manual,previousBusiness,request:f.functionTransport(token,true,false)});
 const after=await ro.read(),a=after.state.journal;ck(after.state.phase==='idle'&&after.state.claim===null&&!a.pending&&a.done.length===n+1&&a.done.at(-1).name===names[n],'CHECKPOINT_READBACK_STOP');
 console.log(JSON.stringify({state:'STAGE_CHECKPOINT_PASS',completed:a.done.length,generation:after.generation,revision:a.done.at(-1).proof.revision,inventorySha256:fp(a.inventory),checkpointAt:a.checkpointAt}));
}
main().catch(e=>{console.error('STOP '+(/^[A-Z0-9_-]{1,140}$/.test(e.message)?e.message:'UNVERIFIED_ERROR'));console.error('STAGE_RUNNER_ENTERED='+entered+'; DO_NOT_RETRY_BLINDLY');process.exitCode=1;});
'@
    function Invoke-NicoStage($mode,$generation='',$receipt='',$manual='') {
        $running=@(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^node(\.exe)?$' -and $_.CommandLine -match 'rr006-stage-recover|nico-release-003-functions|rr006-stage1-recover' })
        if ($running.Count) { throw 'OTHER_RELEASE_OPERATOR_RUNNING' }
        $token=(& gcloud auth application-default print-access-token --quiet 2>$null | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or $token.Length -lt 30) { throw 'ADC_REQUIRED' }
        $who=Invoke-RestMethod -Method Get -Uri 'https://www.googleapis.com/oauth2/v3/userinfo' -Headers @{Authorization="Bearer $token"} -TimeoutSec 30
        if ($who.email -cne $OwnerEmail -or $who.email_verified -ne $true) { throw 'ADC_IDENTITY_MISMATCH' }
        $env:NICO_BATCH_STAGE=[string]$Stage
        $env:NICO_BATCH_ADC=$token
        $env:NICO_BATCH_MODE=$mode
        $env:NICO_BATCH_GENERATION=$generation
        $env:NICO_BATCH_RECEIPT=$receipt
        $env:NICO_BATCH_MANUAL=$manual
        $env:NICO_BATCH_GH=(Get-Command gh.exe -ErrorAction Stop).Source
        try {
            $result=@($source | node --input-type=module -)
            if ($LASTEXITCODE -ne 0) { throw 'STOP_CHECK_OUTPUT_DO_NOT_RETRY' }
            if ($result.Count -ne 1) { throw 'UNEXPECTED_RUNNER_OUTPUT' }
            return ($result[0] | ConvertFrom-Json)
        } finally {
            Remove-Item Env:NICO_BATCH_STAGE,Env:NICO_BATCH_ADC,Env:NICO_BATCH_MODE,Env:NICO_BATCH_GENERATION,Env:NICO_BATCH_RECEIPT,Env:NICO_BATCH_MANUAL,Env:NICO_BATCH_GH -ErrorAction SilentlyContinue
            $token=$null
        }
    }
    function Invoke-StageObservation {
& {
    $ErrorActionPreference = 'Stop'
    $PSNativeCommandUseErrorActionPreference = $false
    $head = 'ba777d2205dd00c57a30b0d26226e43ec658741f'
    $release = '7727689689'
    $local = $env:LOCALAPPDATA
    $old = Join-Path $local 'NICO_RR006_REVIEWED_201e149f'
    $root = Join-Path $local 'NICO_RR006_OBSERVE_ba777d22'
    $cache = Join-Path $local 'NICO\DriveCache'
    $folder = $PrivateEvidenceFolderId
    $account = $OwnerEmail
    $oldConfig = $env:CLOUDSDK_CONFIG
    $oldManifest = $env:NICO_TRUSTED_COMMANDS
    $oldGeneration = $env:NICO_EVIDENCE_GENERATION
    $adc = $null
    $driveToken = $null
    if (!(Test-Path -LiteralPath $root -PathType Container)) { throw 'REVIEWED_CHECKOUT_REQUIRED' }
    $actual = (& git.exe -C $root rev-parse HEAD | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $actual -cne $head) { throw 'CANDIDATE_HEAD_MISMATCH' }
    $running = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^node(\.exe)?$' -and $_.CommandLine -match 'rr006-stage-recover|nico-release-003-functions|rr006-stage1-recover' })
    if ($running.Count) { throw 'OTHER_RELEASE_OPERATOR_RUNNING' }
    $adc = (& gcloud auth application-default print-access-token --quiet 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $adc.Length -lt 30) { throw 'ADC_REQUIRED' }
    $who = Invoke-RestMethod -Method Get -Uri 'https://www.googleapis.com/oauth2/v3/userinfo' -Headers @{Authorization="Bearer $adc"} -TimeoutSec 30
    if ($who.email -cne $account -or $who.email_verified -ne $true) { throw 'ADC_IDENTITY_MISMATCH' }
    $preflight = @'
import {execFileSync} from 'node:child_process';
import * as f from './tools/production/nico-release-003-functions.mjs';
import * as h from './tools/hosting/nico-release-003.mjs';
import {validatedManifest} from './tools/production/rr006-stage-recover.mjs';
const token=process.env.NICO_OBSERVE_ADC,ghExe=process.env.NICO_OBSERVE_GH,stage=Number(process.env.NICO_OBSERVE_STAGE);
for(const k of ['NICO_OBSERVE_ADC','NICO_OBSERVE_GH','NICO_OBSERVE_STAGE'])delete process.env[k];
const ck=(x,m)=>{if(!x)throw Error(m)};
const gh=(...args)=>JSON.parse(execFileSync(ghExe,['api',...args],{encoding:'utf8',windowsHide:true,timeout:60000,stdio:['ignore','pipe','ignore']}));
const id='7727689689',binding='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c';
const comment=gh('repos/Keikei-p/-/issues/comments/'+id),pin=JSON.parse(comment.body);
ck(comment.user?.id===313776214&&comment.user?.login==='Keikei-p'&&pin.generation==='1797320995802128'&&pin.sha256==='6bab6949f479362dbf58f1beb418510ee1f427f3840eb7d43e4c429f6bcace31','OLD_PIN_CHANGED');
const get=f.functionTransport(token,false),approval=await f.readOwnerFunctionsApproval(comment,id,binding,'release',get);
const raw=JSON.stringify(approval.trustedCommands);validatedManifest(raw);
const {bundle,initialJournal,reportBytes,billingBytes,recoveryDesignBytes}=await f.readCompatibleHostingEvidence(get,approval);
ck(bundle.planHash==='5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f'&&initialJournal.attemptBindingSha256===binding,'PLAN_CHANGED');
h.bindOwnerBudget(approval,initialJournal,gh);
const held=await f.freshReleaseCoordinator(get,bundle,initialJournal).read(),j=held.state.journal;
ck(Number.isInteger(stage)&&stage>=6&&stage<=11&&bundle.plan.stages.length===11&&j.rules?.state==='RULES_VERIFIED'&&!j.hosting&&held.state.phase==='running'&&held.state.claim?.operation==='functions-apply'&&held.state.claim.id&&j.done.length===stage-1&&j.pending?.index===stage-1&&j.pending?.direction==='apply'&&j.pending?.name===bundle.plan.stages[stage-1].name.split('/').at(-1),'PENDING_STAGE_CHANGED');
const step=bundle.plan.stages[stage-1],source=bundle.plan.stages.slice(0,stage).findLast(s=>s.name===step.name&&s.forward.source);
ck(source&&/^[a-f0-9]{64}$/.test(source.forward.sha256??''),'PLANNED_SOURCE_REQUIRED');
f.validateFreshApproval({approval,bundle,journal:j,reportBytes,billingBytes,recoveryDesignBytes,reviewedPr:gh('repos/Keikei-p/-/pulls/849')});
console.log(JSON.stringify({manifest:raw,stage,target:step.name,archiveSha256:source.forward.sha256,generation:held.generation,claimId:held.state.claim.id,journalSha256:h.fingerprint(j)}));
'@
    Push-Location $root
    try {
        $env:NICO_OBSERVE_STAGE = [string]$Stage
        $env:NICO_OBSERVE_ADC = $adc
        $env:NICO_OBSERVE_GH = (Get-Command gh.exe -ErrorAction Stop).Source
        $manifest = @($preflight | node --input-type=module -)
        if ($LASTEXITCODE -ne 0 -or $manifest.Count -ne 1) { throw 'READ_ONLY_PREFLIGHT_FAILED' }
        $scope = $manifest[0] | ConvertFrom-Json
        if ($scope.stage -ne $Stage -or !$scope.claimId -or !$scope.generation) { throw 'PREFLIGHT_SCOPE_CHANGED' }
        $env:NICO_TRUSTED_COMMANDS = [string]$scope.manifest
        $adc = $null
        Remove-Item Env:NICO_OBSERVE_STAGE,Env:NICO_OBSERVE_ADC,Env:NICO_OBSERVE_GH -ErrorAction SilentlyContinue
        $parent = Join-Path $local (('NICO_STAGE{0}_EVIDENCE_' -f $Stage) + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $parent | Out-Null
        $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl = Get-Acl -LiteralPath $parent
        $acl.SetAccessRuleProtection($true,$false)
        foreach ($rule in @($acl.Access)) { [void]$acl.RemoveAccessRuleAll($rule) }
        $acl.SetOwner($sid)
        $rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $acl.AddAccessRule($rule)
        Set-Acl -LiteralPath $parent -AclObject $acl
        $collection = Join-Path $parent 'collection'
        Remove-Item Env:NICO_EVIDENCE_GENERATION -ErrorAction SilentlyContinue
        & node tools/production/rr006-stage-recover.mjs --collect $release $collection
        if ($LASTEXITCODE -ne 0) { throw 'COLLECTION_STOP_NO_REDEPLOY' }
        $d = Get-Content -LiteralPath (Join-Path $collection 'dossier.json') -Raw | ConvertFrom-Json
        if ($d.stage -ne $Stage -or $d.target -cne $scope.target -or $d.archives.after.sha256 -cne $scope.archiveSha256 -or $d.generation -cne $scope.generation -or $d.claimId -cne $scope.claimId -or $d.journalSha256 -cne $scope.journalSha256) { throw 'DOSSIER_SCOPE_CHANGED' }
        & node tools/production/rr006-stage-recover.mjs --observe $release $collection
        if ($LASTEXITCODE -ne 0) { throw 'OBSERVATION_STOP_NO_REDEPLOY' }
        $o = Get-Content -LiteralPath (Join-Path $collection 'observation\observation-result.json') -Raw | ConvertFrom-Json
        if ($o.stage -ne $Stage -or $o.state -notin @('OBSERVED_STRUCTURED','OBSERVED_UNSIGNED_REQUIRES_ADOPTION') -or $o.trafficPercent -ne 100) { throw 'OBSERVATION_UNVERIFIED' }
        $zip = Join-Path $parent ('NICO_RR006_STAGE{0}_EVIDENCE.zip' -f $Stage)
        Compress-Archive -LiteralPath $collection -DestinationPath $zip -CompressionLevel Optimal
        $sha = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
        Write-Host "EVIDENCE_SHA256=$sha"
        Write-Host "LOCAL_PRIVATE_EVIDENCE=$zip"
        # Only the previously authorized Drive configuration is used for upload.
        $env:CLOUDSDK_CONFIG = Join-Path $local 'NICO\DriveAuth'
        $driveToken = (& gcloud auth print-access-token "--account=$account" 2>$null | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or $driveToken.Length -lt 30) { throw 'DRIVE_AUTH_REQUIRED_EVIDENCE_RETAINED' }
        $headers = @{Authorization="Bearer $driveToken"}
        $meta = Invoke-RestMethod -Uri "https://www.googleapis.com/drive/v3/files/${folder}?fields=id,mimeType,ownedByMe,shared,owners(emailAddress),permissions(type,role,emailAddress)" -Headers $headers
        if ($meta.id -cne $folder -or $meta.mimeType -ne 'application/vnd.google-apps.folder' -or !$meta.ownedByMe -or $meta.shared -ne $false -or @($meta.owners).Count -ne 1 -or $meta.owners[0].emailAddress -cne $account -or @($meta.permissions).Count -ne 1 -or $meta.permissions[0].role -ne 'owner' -or $meta.permissions[0].emailAddress -cne $account) { throw 'PRIVATE_DRIVE_FOLDER_UNVERIFIED' }
        $boundary = 'nico_' + [guid]::NewGuid().ToString('N')
        $name = ('NICO_RR006_STAGE{0}_EVIDENCE_' -f $Stage) + $o.dossierSha256.Substring(0,8) + '_' + [guid]::NewGuid().ToString('N') + '.zip'
        $json = @{name=$name;parents=@($folder);mimeType='application/zip'} | ConvertTo-Json -Compress
        $prefix = [Text.Encoding]::UTF8.GetBytes("--$boundary`r`nContent-Type: application/json; charset=UTF-8`r`n`r`n$json`r`n--$boundary`r`nContent-Type: application/zip`r`n`r`n")
        $suffix = [Text.Encoding]::ASCII.GetBytes("`r`n--$boundary--`r`n")
        $ms = [IO.MemoryStream]::new()
        try {
            $ms.Write($prefix,0,$prefix.Length)
            $raw = [IO.File]::ReadAllBytes($zip)
            $ms.Write($raw,0,$raw.Length)
            $ms.Write($suffix,0,$suffix.Length)
            $up = Invoke-RestMethod -Method Post -Uri 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,sha256Checksum,parents,shared' -Headers $headers -ContentType "multipart/related; boundary=$boundary" -Body $ms.ToArray() -TimeoutSec 120
        } finally { $ms.Dispose() }
        if (!$up.id -or $up.sha256Checksum -cne $sha -or [long]$up.size -ne (Get-Item -LiteralPath $zip).Length -or $up.shared -ne $false -or @($up.parents).Count -ne 1 -or $up.parents[0] -cne $folder) { throw 'DRIVE_UPLOAD_VERIFY_FAILED' }
        Write-Host "DRIVE_EVIDENCE_ID=$($up.id)"
        Write-Host "DOSSIER_SHA256=$($o.dossierSha256)"
        Write-Host "OBSERVATION_STATE=$($o.state)"
        Write-Host ('STAGE{0}_EVIDENCE_SYNC=PASS' -f $Stage)
        Write-Host 'NO_REDEPLOY; NO_GCP_WRITES; NO_PRODUCTION_DOCUMENT_WRITES'
    } finally {
        $adc = $null; $driveToken = $null; $headers = $null
        Remove-Item Env:NICO_OBSERVE_STAGE,Env:NICO_OBSERVE_ADC,Env:NICO_OBSERVE_GH -ErrorAction SilentlyContinue
        $env:CLOUDSDK_CONFIG = $oldConfig
        $env:NICO_TRUSTED_COMMANDS = $oldManifest
        $env:NICO_EVIDENCE_GENERATION = $oldGeneration
        Pop-Location
    }
}
    }
    Push-Location $root
    try {
        $p=Invoke-NicoStage 'preview'
        Write-Host ($p | ConvertTo-Json -Depth 8 -Compress)
        if ($PreviewOnly) { Write-Host 'PREVIEW_ONLY_NO_WRITES'; return }
        if ($p.state -eq 'ALREADY_COMPLETE') { Write-Host 'ALREADY_COMPLETE_NO_REDEPLOY'; return }
        if ($p.state -eq 'PENDING_OBSERVATION_REQUIRED') { Invoke-StageObservation; return }
        if ($p.state -ne 'READY_FOR_EXACT_CONFIRMATION' -or $p.nextStage -ne $Stage -or $p.receiptId -notmatch '^[1-9]\d*$') { throw 'STAGE_PREVIEW_STOP' }
        Write-Host $p.confirmation
        $manual=Read-Host ('Enter exact confirmation to apply Stage {0} once' -f $Stage)
        if ($manual -cne $p.confirmation) { throw 'CONFIRMATION_MISMATCH_NO_DEPLOY' }
        try {
            $r=Invoke-NicoStage 'apply' $p.generation $p.receiptId $manual
        } catch {
            Write-Host 'APPLY_STOPPED; READ_ONLY_STATUS_ONLY; NO_RETRY'
            $state=Invoke-NicoStage 'preview'
            Write-Host ($state | ConvertTo-Json -Depth 8 -Compress)
            if ($state.state -eq 'PENDING_OBSERVATION_REQUIRED') { Invoke-StageObservation; return }
            if ($state.state -eq 'ALREADY_COMPLETE') { Write-Host 'ALREADY_COMPLETE_NO_REDEPLOY'; return }
            throw 'STAGE_STOP_NO_RETRY'
        }
        Write-Host ($r | ConvertTo-Json -Depth 8 -Compress)
        if ($r.state -ne 'STAGE_CHECKPOINT_PASS' -or $r.completed -ne $Stage) { throw 'CHECKPOINT_STOP' }
        Write-Host ('STAGE{0}_FORMAL_CHECKPOINT=PASS' -f $Stage)
    } finally { Pop-Location }
}
