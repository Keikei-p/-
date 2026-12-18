# NICO fixed-candidate QA, Windows only. No Hosting publish or business writes.
# PR865: reuse already-installed Edge/Chrome and Playwright only.
# No installation, browser download or global npm change.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$ProgressPreference = 'SilentlyContinue'
$repo = 'Keikei-p/-'
$qaBlob = '30356d2ecf36d55eebab8aac212a81d14728355c'
$expectedHead = '32caafcbd275da3cabede1b9af1d8335d5ab8f1a'
$pwVersion = '1.65.1'
if ($env:OS -ne 'Windows_NT') { throw 'WINDOWS_REQUIRED' }
foreach ($name in @('node','gh','git')) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "MISSING_TOOL_$name" }
}
$nodeVersion = (& node -p "process.versions.node").Trim()
if ($LASTEXITCODE -ne 0 -or [int]($nodeVersion.Split('.')[0]) -lt 22) { throw 'NODE_22_OR_NEWER_REQUIRED' }
$head = & gh api "repos/$repo/pulls/865" --jq '.head.sha'
if ($LASTEXITCODE -ne 0 -or "$head".Trim() -cne $expectedHead) { throw 'CANDIDATE_HEAD_CHANGED_OR_UNAVAILABLE' }

$channel = $null
$browserRoots = @([Environment]::GetEnvironmentVariable('ProgramFiles(x86)'), $env:ProgramFiles, $env:LOCALAPPDATA)
foreach ($root in $browserRoots) {
    if ($root -and (Test-Path -LiteralPath (Join-Path $root 'Microsoft\Edge\Application\msedge.exe') -PathType Leaf)) {
        $channel = 'msedge'; break
    }
}
if (-not $channel) {
    foreach ($root in $browserRoots) {
        if ($root -and (Test-Path -LiteralPath (Join-Path $root 'Google\Chrome\Application\chrome.exe') -PathType Leaf)) {
            $channel = 'chrome'; break
        }
    }
}
if (-not $channel) { throw 'INSTALLED_EDGE_OR_CHROME_NOT_FOUND_NO_INSTALL' }
Write-Host "EXISTING_BROWSER=$channel"

$driveE = Get-PSDrive -Name E -PSProvider FileSystem -ErrorAction SilentlyContinue
if ($driveE -and $driveE.Free -ge 300MB) {
    $base = Join-Path $driveE.Root 'NICO_QA\Playwright-1.65.1'
} else {
    $base = Join-Path $env:LOCALAPPDATA 'NICO\QAPlaywright-1.65.1'
}
$roots = @($base, (Get-Location).Path, $HOME, (Join-Path $HOME 'Dev'), (Join-Path $HOME 'Documents'), $env:NICO_QA_PLAYWRIGHT_ROOT)
$parents = @($HOME, (Join-Path $HOME 'Dev'), (Join-Path $HOME 'Documents'), $env:LOCALAPPDATA, $env:TEMP)
if ($driveE) { $parents += @($driveE.Root, (Join-Path $driveE.Root 'SGQA'), (Join-Path $driveE.Root 'NICO_QA'), (Join-Path $driveE.Root 'Dev')) }
foreach ($parent in $parents) {
    if ($parent -and (Test-Path -LiteralPath $parent -PathType Container)) {
        $roots += @(Get-ChildItem -LiteralPath $parent -Directory -ErrorAction SilentlyContinue |
            Where-Object Name -Match 'nico|sales|playwright|project-forge|csqa|sgqa' |
            Select-Object -ExpandProperty FullName)
    }
}
if (Get-Command npm.cmd -ErrorAction SilentlyContinue) {
    $globalRoot = & npm.cmd root -g 2>$null
    if ($LASTEXITCODE -eq 0 -and $globalRoot -and (Test-Path -LiteralPath "$globalRoot")) { $roots += (Split-Path -Parent "$globalRoot") }
    $npmCache = & npm.cmd config get cache 2>$null
    if ($LASTEXITCODE -eq 0 -and $npmCache) {
        $npx = Join-Path "$npmCache" '_npx'
        if (Test-Path -LiteralPath $npx -PathType Container) {
            $roots += @(Get-ChildItem -LiteralPath $npx -Directory -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
        }
    }
}
$probe = @'
const {createRequire}=require('node:module');
const {resolve}=require('node:path');
try {
  const req=createRequire(resolve(process.argv[1],'package.json'));
  const p=req('playwright/package.json'), c=req('playwright-core/package.json');
  if(p.version!=='1.65.1'||c.version!==p.version) process.exit(2);
  console.log(req.resolve('playwright'));
} catch {process.exitCode=1}
'@
function Find-QAPlaywright([string[]]$SearchRoots) {
    foreach ($root in ($SearchRoots | Where-Object { $_ } | Select-Object -Unique)) {
        if (-not (Test-Path -LiteralPath $root -PathType Container)) { continue }
        $entry = & node -e $probe "$root" 2>$null
        if ($LASTEXITCODE -eq 0 -and $entry -and (Test-Path -LiteralPath "$entry" -PathType Leaf)) { return "$entry".Trim() }
    }
    return $null
}
$entry = Find-QAPlaywright -SearchRoots $roots
if (-not $entry) { throw 'EXISTING_PINNED_PLAYWRIGHT_NOT_FOUND_NO_INSTALL' }
Write-Host 'PLAYWRIGHT_PACKAGE=REUSED_EXISTING; NO_INSTALL'
$raw = & gh api "repos/$repo/git/blobs/$qaBlob"
if ($LASTEXITCODE -ne 0) { throw 'QA_SOURCE_FETCH_FAILED' }
$data = $raw | ConvertFrom-Json
if ($data.sha -cne $qaBlob -or $data.encoding -cne 'base64') { throw 'QA_SOURCE_REPLY_INVALID' }
$file = Join-Path $env:TEMP ('nico-real-qa-' + [guid]::NewGuid().ToString('N') + '.mjs')
$oldChannel = $env:NICO_QA_BROWSER_CHANNEL
$oldEntry = $env:NICO_QA_PLAYWRIGHT_ENTRY
try {
    [IO.File]::WriteAllBytes($file, [Convert]::FromBase64String($data.content))
    $hash = & git hash-object --no-filters $file
    if ($LASTEXITCODE -ne 0 -or "$hash".Trim() -cne $qaBlob) { throw 'QA_SOURCE_HASH_MISMATCH' }
    & node --check $file
    if ($LASTEXITCODE -ne 0) { throw 'QA_SOURCE_SYNTAX_FAILED' }
    $env:NICO_QA_BROWSER_CHANNEL = $channel
    $env:NICO_QA_PLAYWRIGHT_ENTRY = $entry
    Write-Host 'QA_SOURCE=PASS; NO_BROWSER_DOWNLOAD; NO_DEPLOY'
    & node $file --interactive-readonly
    if ($LASTEXITCODE -ne 0) { throw 'QA_STOPPED_SEE_LOG' }
    Write-Host 'QA_SESSION_EXIT=0; MANUAL_OBSERVATION_REQUIRED; NO_DEPLOY'
}
finally {
    $env:NICO_QA_BROWSER_CHANNEL = $oldChannel
    $env:NICO_QA_PLAYWRIGHT_ENTRY = $oldEntry
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
}
