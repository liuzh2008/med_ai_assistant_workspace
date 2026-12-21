param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('first', 'second', 'restore')]
    [string]$Phase,
    [string]$BackupRoot = 'D:\medai-dev\sag-wiki\backup\session-reuse3-20261221'
)
$ErrorActionPreference = 'Stop'
$dev = 'D:\medai-dev'
$envPath = Join-Path $dev 'config\diagnosis-test.env'
$line = Get-Content -LiteralPath $envPath -Encoding UTF8 | Where-Object { $_ -match '^DIAG_TEST_PATIENT_ID=' } | Select-Object -First 1
if (-not $line) { throw 'Missing DIAG_TEST_PATIENT_ID' }
$patientId = ($line -split '=', 2)[1].Trim()
$case = Join-Path $dev "sag-wiki\instances\patient\kb\$patientId"
if (-not (Test-Path -LiteralPath $case)) { throw "Patient case not found" }
$backup = Join-Path $BackupRoot $patientId

function Get-RelFiles([string]$root) {
    $rootLower = ([IO.Path]::GetFullPath($root)).ToLowerInvariant()
    Get-ChildItem -LiteralPath $root -Recurse -File | ForEach-Object {
        $full = [IO.Path]::GetFullPath($_.FullName)
        $rel = $full.Substring($rootLower.Length).TrimStart('\')
        [pscustomobject]@{ Full = $full; Rel = $rel }
    }
}

if ($Phase -eq 'first') {
    if (-not (Test-Path -LiteralPath $backup)) {
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backup) | Out-Null
        Copy-Item -LiteralPath $case -Destination $backup -Recurse
    }
    $backupFiles = @(Get-ChildItem -LiteralPath $backup -Recurse -File)
    if ($backupFiles.Count -ne 140) { throw "Unexpected backup file count: $($backupFiles.Count)" }
    $keep = @('2\2026-03-01\history-entry\', '2\2026-03-01\order\')
    $removed = 0
    Get-RelFiles $case | ForEach-Object {
        $rel = $_.Rel
        $allowed = $false
        foreach ($prefix in $keep) { if ($rel.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { $allowed = $true } }
        if (-not $allowed) {
            Remove-Item -LiteralPath $_.Full -Force
            $removed++
        }
    }
    $left = @(Get-ChildItem -LiteralPath $case -Recurse -File)
    Write-Output "phase=first removed=$removed files=$($left.Count) backup_files=$($backupFiles.Count) backup=$backup"
    if ($left.Count -ne 51) { throw "Unexpected first-phase file count: $($left.Count)" }
}
elseif ($Phase -eq 'second') {
    if (-not (Test-Path -LiteralPath $backup)) { throw 'Backup missing; run first phase first' }
    $addDirs = @('2\2026-03-01\lab-report', '2\2026-03-02\exam-report')
    foreach ($relDir in $addDirs) {
        $src = Join-Path $backup $relDir
        $dst = Join-Path $case $relDir
        if (-not (Test-Path -LiteralPath $src)) { throw "Backup dir missing: $relDir" }
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        Get-ChildItem -LiteralPath $src -File | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $dst $_.Name) -Force
        }
    }
    $left = @(Get-ChildItem -LiteralPath $case -Recurse -File)
    Write-Output "phase=second files=$($left.Count)"
    if ($left.Count -ne 58) { throw "Unexpected second-phase file count: $($left.Count)" }
}
elseif ($Phase -eq 'restore') {
    if (-not (Test-Path -LiteralPath $backup)) { throw 'Backup missing' }
    Get-RelFiles $backup | ForEach-Object {
        $dst = Join-Path $case $_.Rel
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
        Copy-Item -LiteralPath $_.Full -Destination $dst -Force
    }
    $files = @(Get-ChildItem -LiteralPath $case -Recurse -File)
    Write-Output "phase=restore files=$($files.Count) backup=$backup"
    if ($files.Count -ne 140) { throw "Unexpected restore file count: $($files.Count)" }
}
