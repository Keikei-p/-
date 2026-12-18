# NICO fixed-candidate QA, Windows only. No Hosting publish or business writes.
# Reuse installed Edge/Chrome and Playwright. Install the pinned free local
# npm package only when absent. No browser download or global npm change.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$ProgressPreference = 'SilentlyContinue'
$repo = 'Keikei-p/-'
$qaBlob = 'fd83b5dd12f918089c7b7bf0bd93dc1a3dcd185c'
$expectedHead = 'f1f7d58425dd58cc5d11bf5c2e4783382ee60746'
$pwVersion = '1.65.1'
if ($env:OS -ne 'Windows_NT') { throw 'WINDOWS_REQUIRED' }
foreach ($name in @('node','gh','git')) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "MISSING_TOOL_$name" }
}
$nodeVersion = (& node -p "process.versions.node").Trim()
if ($LASTEXITCODE -ne 0 -or [int]($nodeVersion.Split('.')[0]) -lt 22) { throw 'NODE_22_OR_NEWER_REQUIRED' }
$head = & gh api "repos/$repo/pulls/862" --jq '.head.sha'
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
if (-not $entry) {
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'NPM_NOT_FOUND' }
    $disk = Get-PSDrive -Name ([IO.Path]::GetPathRoot($base).Substring(0,1)) -PSProvider FileSystem
    if ($disk.Free -lt 300MB) { throw 'QA_PACKAGE_DISK_SPACE_LOW' }
    if (Test-Path -LiteralPath (Join-Path $base 'node_modules\playwright\package.json')) {
        throw 'ISOLATED_QA_PACKAGE_MISMATCH_NO_OVERWRITE'
    }
    New-Item -ItemType Directory -Path $base -Force | Out-Null
    $oldSkip = $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD
    try {
        $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
        Write-Host 'PLAYWRIGHT_PACKAGE_MISSING; INSTALL_PINNED_LOCAL_PACKAGE_ONLY'
        & npm.cmd install --prefix $base --cache (Join-Path $base 'npm-cache') --ignore-scripts --no-audit --no-fund --package-lock=false --save-exact "playwright@$pwVersion"
        if ($LASTEXITCODE -ne 0) { throw 'LOCAL_PLAYWRIGHT_PACKAGE_INSTALL_FAILED' }
    }
    finally {
        $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = $oldSkip
    }
    $entry = Find-QAPlaywright -SearchRoots @($base)
    if (-not $entry) { throw 'PINNED_PLAYWRIGHT_PACKAGE_NOT_RESOLVED' }
    Write-Host 'PLAYWRIGHT_PACKAGE=INSTALLED_LOCAL_ONLY'
} else {
    Write-Host 'PLAYWRIGHT_PACKAGE=REUSED_EXISTING'
}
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
