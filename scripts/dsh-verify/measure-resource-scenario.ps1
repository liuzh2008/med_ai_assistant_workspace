# Requires DSH Web instances already running with their launch-token URLs.
# Measures DSH host processes only (not the local model server or test clients).
param(
  [Parameter(Mandatory=$true)][ValidateSet('one-instance-two-sessions','two-instances-one-session-each')][string]$Scenario,
  [Parameter(Mandatory=$true)][int[]]$Ports,
  [Parameter(Mandatory=$true)][string]$UrlA,
  [string]$UrlB,
  [int]$PreSettleSeconds = 5,
  [int]$PostSettleSeconds = 5,
  [int]$TimeoutSeconds = 240,
  [int]$SampleIntervalMs = 250,
  [string]$ProbeRoot = ''
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

if (-not $ProbeRoot) { $ProbeRoot = Join-Path ([IO.Path]::GetTempPath()) 'dsh-resource-compare' }
$nodeScript = Join-Path $PSScriptRoot 'verify-single-session.mjs'

# High-frequency sampling uses Get-Process only; WorkingSetPrivate is slow and sampled once at baseline and end.
function Get-FastSnapshot {
  param([int[]]$Pids)
  $procs = @(Get-Process -Id $Pids -ErrorAction SilentlyContinue)
  $threads = @($procs | ForEach-Object { $_.Threads.Count } | Measure-Object -Sum).Sum
  [pscustomobject]@{
    time = [DateTimeOffset]::Now.ToString('o')
    pidCount = $procs.Count
    workingSetBytes = [long](($procs | Measure-Object WorkingSet64 -Sum).Sum)
    privateBytes = [long](($procs | Measure-Object PrivateMemorySize64 -Sum).Sum)
    cpuSeconds = [double](@($procs | Measure-Object CPU -Sum).Sum)
    threads = [int]$threads
    handles = [long](@($procs | Measure-Object HandleCount -Sum).Sum)
    perProcess = @($procs | ForEach-Object {
      [pscustomobject]@{
        pid = $_.Id
        workingSetBytes = [long]$_.WorkingSet64
        privateBytes = [long]$_.PrivateMemorySize64
        cpuSeconds = [double]$_.CPU
        threads = [int]$_.Threads.Count
        handles = [int]$_.HandleCount
      }
    })
  }
}

function Get-SlowExtra {
  param([int[]]$Pids)
  $filter = ($Pids | ForEach-Object { "IDProcess=$($_)" }) -join ' OR '
  $perf = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter $filter -ErrorAction SilentlyContinue)
  [pscustomobject]@{
    workingSetPrivateBytes = [long](($perf | Measure-Object WorkingSetPrivate -Sum).Sum)
    workingSetBytes = [long](($perf | Measure-Object WorkingSet -Sum).Sum)
    privateBytes = [long](($perf | Measure-Object PrivateBytes -Sum).Sum)
    percentProcessorTime = [int](($perf | Measure-Object PercentProcessorTime -Maximum).Maximum)
  }
}

$listeners = @($Ports | ForEach-Object {
  $conn = Get-NetTCPConnection -State Listen -LocalPort $_ -ErrorAction Stop | Select-Object -First 1
  [pscustomobject]@{ port = $_; pid = [int]$conn.OwningProcess }
})
$dshPids = @($listeners | ForEach-Object { $_.pid } | Sort-Object -Unique)

$probeRoot = $ProbeRoot
New-Item -ItemType Directory -Force -Path $probeRoot | Out-Null

Start-Sleep -Seconds $PreSettleSeconds
$baseline = Get-FastSnapshot -Pids $dshPids
$baselineExtra = Get-SlowExtra -Pids $dshPids

$env:DSH_VERIFY_TIMEOUT_MS = [string]($TimeoutSeconds * 1000)

$outA = Join-Path $probeRoot "$Scenario-client-a.stdout.json"
$errA = Join-Path $probeRoot "$Scenario-client-a.stderr.txt"
$outB = Join-Path $probeRoot "$Scenario-client-b.stdout.json"
$errB = Join-Path $probeRoot "$Scenario-client-b.stderr.txt"
$startedAt = [DateTimeOffset]::Now
$env:DSH_VERIFY_URL = $UrlA
$env:DSH_VERIFY_LABEL = 'A'
$procA = Start-Process -FilePath 'node' -ArgumentList ('"' + $nodeScript + '"') -WorkingDirectory $PSScriptRoot -RedirectStandardOutput $outA -RedirectStandardError $errA -PassThru -WindowStyle Hidden
$env:DSH_VERIFY_URL = $(if ($Scenario -eq 'two-instances-one-session-each') { $UrlB } else { $UrlA })
$env:DSH_VERIFY_LABEL = 'B'
$procB = Start-Process -FilePath 'node' -ArgumentList ('"' + $nodeScript + '"') -WorkingDirectory $PSScriptRoot -RedirectStandardOutput $outB -RedirectStandardError $errB -PassThru -WindowStyle Hidden

$samples = New-Object System.Collections.Generic.List[object]
while (-not ($procA.HasExited -and $procB.HasExited)) {
  $samples.Add((Get-FastSnapshot -Pids $dshPids))
  Start-Sleep -Milliseconds $SampleIntervalMs
}
$endedAt = [DateTimeOffset]::Now
$procA.WaitForExit()
$procB.WaitForExit()

Start-Sleep -Seconds $PostSettleSeconds
$post = Get-FastSnapshot -Pids $dshPids
$postExtra = Get-SlowExtra -Pids $dshPids

function Read-ClientSummary {
  param([string]$Path, [int]$ExitCode)
  if (-not (Test-Path -LiteralPath $Path)) {
    return [pscustomobject]@{ exitCode = $ExitCode; parseError = 'stdout file missing' }
  }
  $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
  if (-not $raw) {
    return [pscustomobject]@{ exitCode = $ExitCode; parseError = 'stdout empty' }
  }
  try {
    $json = $raw | ConvertFrom-Json -ErrorAction Stop
    return [pscustomobject]@{
      exitCode = $ExitCode
      pass = $json.pass
      label = $json.label
      sessionId = $json.sessionId
      marker = $json.marker
      toolCalls = $json.toolCalls
      toolResults = $json.toolResults
      toolDurationsMs = @($json.tools | ForEach-Object { $_.durationMs })
      turnDurationMs = $json.turnDurationMs
      turnEndReason = $json.turnEndReason
      events = $json.events
    }
  } catch {
    return [pscustomobject]@{ exitCode = $ExitCode; parseError = $_.Exception.Message; raw = $raw.Substring(0, [Math]::Min(500, $raw.Length)) }
  }
}

$peak = [pscustomobject]@{
  workingSetBytes = [long](@($samples | Measure-Object -Property workingSetBytes -Maximum).Maximum)
  privateBytes = [long](@($samples | Measure-Object -Property privateBytes -Maximum).Maximum)
  cpuSeconds = [double](@($samples | Measure-Object -Property cpuSeconds -Maximum).Maximum)
  threads = [int](@($samples | Measure-Object -Property threads -Maximum).Maximum)
  handles = [long](@($samples | Measure-Object -Property handles -Maximum).Maximum)
  sampleCount = $samples.Count
}

$result = [pscustomobject]@{
  scenario = $Scenario
  ports = $Ports
  pids = $dshPids
  startedAt = $startedAt.ToString('o')
  endedAt = $endedAt.ToString('o')
  wallDurationSeconds = [Math]::Round(($endedAt - $startedAt).TotalSeconds, 3)
  baseline = [pscustomobject]@{
    fast = $baseline
    workingSetPrivateBytes = $baselineExtra.workingSetPrivateBytes
    perfWorkingSetBytes = $baselineExtra.workingSetBytes
    perfPrivateBytes = $baselineExtra.privateBytes
  }
  peak = $peak
  post = [pscustomobject]@{
    fast = $post
    workingSetPrivateBytes = $postExtra.workingSetPrivateBytes
    perfWorkingSetBytes = $postExtra.workingSetBytes
    perfPrivateBytes = $postExtra.privateBytes
  }
  cpuDeltaSeconds = [Math]::Round($post.cpuSeconds - $baseline.cpuSeconds, 3)
  workingSetDeltaBytes = $post.workingSetBytes - $baseline.workingSetBytes
  privateDeltaBytes = $post.privateBytes - $baseline.privateBytes
  workingSetPrivateDeltaBytes = $postExtra.workingSetPrivateBytes - $baselineExtra.workingSetPrivateBytes
  clients = @(
    (Read-ClientSummary -Path $outA -ExitCode $procA.ExitCode)
    (Read-ClientSummary -Path $outB -ExitCode $procB.ExitCode)
  )
}

$jsonPath = Join-Path $probeRoot "$Scenario-measurement.json"
$json = $result | ConvertTo-Json -Depth 12
[IO.File]::WriteAllText($jsonPath, $json, [Text.UTF8Encoding]::new($false))
$json
