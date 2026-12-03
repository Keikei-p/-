#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Plan','RulesWindow','RulesApply','RulesVerify','RulesReconcile','RulesRollback','FunctionStage','FunctionRollback','FunctionReconcile','Hosting','HostingRollback')][string]$Mode,
    [string]$WorkDirectory = (Join-Path $PWD 'nico-release-003-plan'),
    [string]$StagingObjects,
    [string]$StagingPrefix,
    [string]$ArchiveEvidence,
    [string]$ApprovalCommentId,
    [string]$BusinessCommentId,
    [string]$ExpectedCurrentVersion
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$hostingScript = Join-Path $PSScriptRoot '../hosting/nico-release-003.mjs'
$functionsScript = Join-Path $PSScriptRoot 'nico-release-003-functions.mjs'
$rulesScript = Join-Path $PSScriptRoot 'nico-release-003-rules.mjs'
$workflow = 'nico-shared-hosting-release-003.yml'
$repository = 'Keikei-p/-'
$archive = Join-Path $WorkDirectory 'archive-evidence.json'
$plan = Join-Path $WorkDirectory 'functions-plan.json'
$journal = Join-Path $WorkDirectory 'functions-journal.json'
$hosting = Join-Path $WorkDirectory 'hosting-plan.json'

function Invoke-Checked([string]$Command, [string[]]$Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "STOP: $Command exited $LASTEXITCODE" }
}

function Confirm-Exact([string]$Expected) {
    Write-Host "Type exactly: $Expected"
    if ((Read-Host 'Manual confirmation') -cne $Expected) { throw 'STOP: confirmation differs' }
}

if ($Mode -eq 'Plan') {
    if ($StagingObjects -and $StagingPrefix) { throw 'STOP: pass one staging locator' }
    if ($ArchiveEvidence -and ($StagingObjects -or $StagingPrefix)) { throw 'STOP: use existing archive evidence or a staging locator' }
    if (Test-Path -LiteralPath $WorkDirectory) { throw 'STOP: choose a new plan directory' }
    New-Item -ItemType Directory -Path $WorkDirectory | Out-Null
    $parameters = @{OutputPlan=$archive}
    if ($StagingObjects) { $parameters.StagingObjects=$StagingObjects }
    elseif ($StagingPrefix) { $parameters.StagingPrefix=$StagingPrefix }
    else { $parameters.LocateByGeneration=$true }
    if ($ArchiveEvidence) { Copy-Item -LiteralPath $ArchiveEvidence -Destination $archive }
    else { & (Join-Path $PSScriptRoot 'Verify-NicoFixedArchives003.ps1') @parameters }
    Invoke-Checked 'node' @($functionsScript,'plan',$archive,$plan,$journal)
    $result = Invoke-Checked 'node' @($hostingScript,'plan')
    $result | Set-Content -LiteralPath $hosting -Encoding utf8NoBOM
    $entry = Get-Content -LiteralPath $hosting -Raw | ConvertFrom-Json -AsHashtable
    Write-Host "HOSTING_PLAN_SHA256=$($entry.planHash) WRITES=0"
    return
}

if ($Mode -eq 'RulesWindow') {
    if ($ApprovalCommentId -cnotmatch '^\d+$') { throw 'STOP: Owner approval comment ID required' }
    Invoke-Checked 'node' @($functionsScript,'rules-window',$ApprovalCommentId,$plan,$journal)
    return
}

if ($Mode -in @('RulesApply','RulesVerify','RulesReconcile','RulesRollback')) {
    $operation = $Mode.Substring(5).ToLowerInvariant()
    if ($operation -ne 'reconcile' -and $ApprovalCommentId -cnotmatch '^\d+$') { throw 'STOP: Owner approval comment ID required' }
    $id = if ($operation -eq 'reconcile') { '-' } else { $ApprovalCommentId }
    if ($operation -in @('apply','rollback')) {
        $confirmation = "CONFIRM_NICO_RULES_$($operation.ToUpperInvariant()) 78825425cc8faea1d05f6434332bb6498a1c8260b15da6a4d4f1e5feb46463ee"
        Confirm-Exact $confirmation
        $env:NICO_RULES_CONFIRMATION = $confirmation
        try { Invoke-Checked 'node' @($rulesScript,$operation,$id,$plan,$journal) }
        finally { Remove-Item Env:NICO_RULES_CONFIRMATION -ErrorAction SilentlyContinue }
    } else {
        Invoke-Checked 'node' @($rulesScript,$operation,$id,$plan,$journal)
    }
    return
}

if ($Mode -eq 'FunctionReconcile') {
    Invoke-Checked 'node' @($functionsScript,'reconcile','-',$plan,$journal)
    return
}

if ($Mode -in @('FunctionStage','FunctionRollback')) {
    $apply = $Mode -eq 'FunctionStage'
    if ($apply -and $ApprovalCommentId -cnotmatch '^\d+$') { throw 'STOP: Owner approval comment ID required' }
    $staged = Get-Content -LiteralPath $plan -Raw | ConvertFrom-Json -AsHashtable
    $records = Get-Content -LiteralPath $journal -Raw | ConvertFrom-Json -AsHashtable
    if ($records['pending']) { throw 'STOP: run FunctionReconcile before any further change' }
    $next = $records.done.Count - [int](!$apply)
    if ($next -lt 0 -or $next -ge $staged.plan.stages.Count) { throw 'STOP: no matching stage' }
    if ($apply -and $next -gt 0 -and $BusinessCommentId -cnotmatch '^\d+$') { throw 'STOP: prior stage business evidence comment ID required' }
    $target = $staged.plan.stages[$next].name.Split('/')[-1]
    $action = if ($apply) { 'STAGE' } else { 'ROLLBACK' }
    $direction = if ($apply) { 'apply' } else { 'rollback' }
    $confirmation = "CONFIRM_NICO_FUNCTION_$action $($next+1) $target $($staged.planHash)"
    Confirm-Exact $confirmation
    $operatorApproval = if ($apply) { $ApprovalCommentId } else { '-' }
    $env:NICO_FUNCTION_CONFIRMATION = $confirmation
    try { Invoke-Checked 'node' @($functionsScript,$direction,$operatorApproval,$plan,$journal,$BusinessCommentId) }
    finally { Remove-Item Env:NICO_FUNCTION_CONFIRMATION }
    return
}

$hostingPlan = Get-Content -LiteralPath $hosting -Raw | ConvertFrom-Json -AsHashtable
if ($hostingPlan.planHash -cnotmatch '^[a-f0-9]{64}$') { throw 'STOP: invalid Hosting plan hash' }
if ($Mode -eq 'Hosting') {
    if ($ApprovalCommentId -cnotmatch '^\d+$') { throw 'STOP: Owner approval comment ID required' }
    $confirm = 'CONFIRM_NICO_HOSTING_RELEASE'
    Confirm-Exact $confirm
    Invoke-Checked 'gh' @('workflow','run',$workflow,'--repo',$repository,'--ref','main',
        '-f','mode=release','-f',"confirmation=$confirm",'-f',"plan_sha256=$($hostingPlan.planHash)",
        '-f',"approval_comment_id=$ApprovalCommentId")
} else {
    if ($ExpectedCurrentVersion -cnotmatch '^sites/nico-factory/versions/[a-f0-9]{16}$') { throw 'STOP: exact bad live version required' }
    $confirm = 'CONFIRM_NICO_HOSTING_ROLLBACK'
    Confirm-Exact $confirm
    Invoke-Checked 'gh' @('workflow','run',$workflow,'--repo',$repository,'--ref','main',
        '-f','mode=rollback','-f',"confirmation=$confirm",'-f',"plan_sha256=$($hostingPlan.planHash)",
        '-f',"expected_current_version=$ExpectedCurrentVersion")
}
