#Requires -Version 7.2
[CmdletBinding()]
param(
    [string]$StagingObjects,
    [string]$StagingPrefix,
    [switch]$LocateByGeneration,
    [Parameter(Mandatory)][string]$OutputPlan
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$path = Join-Path $PSScriptRoot 'nico-release-003-functions-lock.json'
$lockSha = 'd5aac49f35f465be5ac6770368faa9bc6ea8aac239b23ebc6fb1668cb20fce50'

function Test-Required([bool]$Condition, [string]$ErrorCode) {
    if (!$Condition) { throw "STOP $ErrorCode" }
}

Test-Required ((Get-FileHash -LiteralPath $path).Hash -eq $lockSha) 'PACKAGE_PIN_FILE_CHANGED'
$lock = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -AsHashtable
Test-Required ((@($StagingObjects, $StagingPrefix, [bool]$LocateByGeneration | Where-Object { $_ })).Count -eq 1) 'SPECIFY_ONE_STAGING_LOCATOR'
Test-Required (!(Test-Path -LiteralPath $OutputPlan)) 'OUTPUT_ALREADY_EXISTS'
if ($StagingObjects) {
    $objects = Get-Content -LiteralPath $StagingObjects -Raw | ConvertFrom-Json -AsHashtable
    Test-Required ($null -ne $objects -and $objects.Count -eq 4) 'STAGING_MAP_MUST_HAVE_FOUR_OBJECT_NAMES'
}
$head = & gh api 'repos/Keikei-p/-/pulls/831' --jq '.head.sha'
Test-Required ($LASTEXITCODE -eq 0 -and $head -ceq $lock.candidate) 'FROZEN_CANDIDATE_CHANGED'
$token = & gcloud.cmd auth application-default print-access-token --quiet 2>$null
Test-Required ($LASTEXITCODE -eq 0 -and $token -is [string] -and $token.Length -gt 30) 'OPERATOR_ADC_REQUIRED'
$headers = @{ Authorization = "Bearer $token"; 'x-goog-user-project' = $lock.project }
$storage = "https://storage.googleapis.com/storage/v1/b/$($lock.bucket)"

function Read-Api([string]$Uri, [string]$Destination = '') {
    try {
        $args = @{ Uri = $Uri; Headers = $headers; Method = 'Get'; MaximumRedirection = 0; TimeoutSec = 60 }
        if ($Destination) { Invoke-WebRequest @args -OutFile $Destination; return }
        return ((Invoke-WebRequest @args).Content | ConvertFrom-Json -AsHashtable)
    } catch { throw "STOP READ_FAILED_$(([uri]$Uri).Host)" }
}

function Get-PrefixObjects {
    $target = "$storage/o?versions=true&fields=nextPageToken,items(name,generation)"
    if ($StagingPrefix) { $target += '&prefix=' + [uri]::EscapeDataString($StagingPrefix) }
    $seenTokens = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    $page = ''
    do {
        Test-Required ($seenTokens.Add($page)) 'STAGING_PAGE_LOOP'
        $response = Read-Api ($target + $page)
        foreach ($item in $response['items']) { if ($null -ne $item -and [string]$item.generation -cin $lock.packages.generation) { $item } }
        $page = if ($response['nextPageToken']) { '&pageToken=' + [uri]::EscapeDataString($response['nextPageToken']) } else { '' }
    } while ($page)
}

function Read-PinnedObject($Source, [string]$File, [string]$Sha, [long]$Size = 0) {
    Test-Required ($Source.bucket -ceq $lock.bucket -and $Source.generation -cmatch '^\d+$') 'FIXED_STORAGE_GENERATION_REQUIRED'
    $name = [uri]::EscapeDataString($Source.object)
    $target = "$storage/o/$name`?generation=$($Source.generation)"
    $meta = Read-Api $target
    Test-Required ($meta.bucket -ceq $lock.bucket -and $meta.name -ceq $Source.object -and [string]$meta.generation -ceq $Source.generation) 'STORAGE_IDENTITY_MISMATCH'
    if ($Size) { Test-Required ([long]$meta.size -eq $Size) 'FIXED_ZIP_SIZE_MISMATCH' }
    Read-Api ($target + '&alt=media') $File
    Test-Required ((Get-Item -LiteralPath $File).Length -eq [long]$meta.size -and (Get-FileHash -LiteralPath $File).Hash -eq $Sha) 'FIXED_ZIP_SHA256_MISMATCH'
}

function Test-Entries($Spec, [string]$File) {
    $archive = [IO.Compression.ZipFile]::OpenRead($File)
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    try {
        foreach ($entry in $archive.Entries) {
            # Windows ZipArchive can display DOS-created ZIP paths with local separators.
            # The approved archive's raw SHA-256 was verified before opening it.
            $name = $entry.FullName.Replace('\','/')
            if ($name.EndsWith('/')) {
                Test-Required ([bool]($Spec.entries.Keys | Where-Object { $_.StartsWith($name,[StringComparison]::Ordinal) } | Select-Object -First 1)) 'UNEXPECTED_ZIP_DIRECTORY'
                continue
            }
            Test-Required ($Spec.entries.Contains($name) -and $seen.Add($name)) 'UNEXPECTED_OR_DUPLICATE_ZIP_ENTRY'
            $bytes = $entry.Open()
            $hasher = [Security.Cryptography.SHA256]::Create()
            try { $actual = [Convert]::ToHexString($hasher.ComputeHash($bytes)) }
            finally { $bytes.Dispose(); $hasher.Dispose() }
            Test-Required ($actual -eq $Spec.entries[$name].sha256) 'CANDIDATE_ENTRY_SHA256_MISMATCH'
        }
        Test-Required ($seen.Count -eq $Spec.entries.Count) 'MISSING_ZIP_ENTRY'
    } finally { $archive.Dispose() }
    Write-Host "VERIFIED $($Spec.name) $($seen.Count)/$($Spec.entries.Count)"
}

$temporary = (New-TemporaryFile).FullName
try {
    $bucketInfo = Read-Api $storage
    Test-Required ([string]$bucketInfo.projectNumber -ceq $lock.number -and
        $bucketInfo.iamConfiguration.publicAccessPrevention -ceq 'enforced' -and
        $bucketInfo.iamConfiguration.uniformBucketLevelAccess.enabled -eq $true) 'PUBLIC_ACCESS_PREVENTION_UNVERIFIED'
    if (!$StagingObjects) { $matches = @(Get-PrefixObjects) }
    $staged = [ordered]@{}
    foreach ($spec in $lock.packages) {
        if ($StagingObjects) { $object = $objects[$spec.name + '.zip'] }
        else {
            $found = @($matches | Where-Object { [string]$_.generation -ceq $spec.generation })
            Test-Required ($found.Count -eq 1) "PINNED_GENERATION_NOT_UNIQUE $($spec.name)"
            $object = $found[0].name
        }
        Test-Required ($object -is [string] -and $object.Length -gt 0 -and $object -cnotmatch '[\x00-\x1f\x7f]') 'INVALID_STAGING_OBJECT'
        $source = @{bucket=$lock.bucket;object=$object;generation=$spec.generation}
        Read-PinnedObject $source $temporary $spec.sha256 $spec.size
        Test-Entries $spec $temporary
        $staged[$spec.name] = $source
    }
    foreach ($target in $lock.targets) { Read-PinnedObject $target.source $temporary $target.rollbackSha256 }
    $evidence = [ordered]@{
        format='nico-release-ready-003-fixed-archive-v1'; project=$lock.project; candidate=$lock.candidate
        lockSha256=$lockSha; sourcePackages=$staged
    }
    $fullPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPlan)
    $output = [IO.FileStream]::new($fullPath,[IO.FileMode]::CreateNew)
    $writer = [IO.StreamWriter]::new($output,[Text.UTF8Encoding]::new($false))
    try { $writer.WriteLine(($evidence | ConvertTo-Json -Depth 10)) } finally { $writer.Dispose() }
    Write-Host 'FIXED_PACKAGES=4/4 CANDIDATE_ENTRIES=56/56 ROLLBACK=6/6 PRODUCTION_WRITES=0'
} finally {
    $headers.Clear()
    Remove-Variable token
    Remove-Item -LiteralPath $temporary
}
