# Deploy medcomm-app (backend + bundled Vue UI) to the test server.
# ASCII only: PowerShell 5.1 decodes BOM-less UTF-8 scripts as ANSI.
param(
    [string]$Repo = "",
    [string]$Server = "testserver",
    [int]$Port = 8090,
    [string]$RemoteBase = "/home/liuzh2008/medcomm",
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
if ($Repo) { Set-Location $Repo }
if (-not (Test-Path "app\pom.xml")) { throw "run this from impl/ (app/pom.xml not found)" }

if (-not (Test-Path "web\dist\index.html")) {
    throw "web/dist/index.html not found. Build the frontend first (cd web; npm install; npm run build)."
}

if (-not $SkipBuild) {
    Write-Host "==> building jar (app + core + adapters)"
    mvn -B -pl app -am package -DskipTests
    if ($LASTEXITCODE -ne 0) { throw "maven package failed" }
}

$jar = "app\target\medcomm-app.jar"
if (-not (Test-Path $jar)) { throw "missing $jar" }
$static = & jar tf $jar | Select-String -Pattern "BOOT-INF/classes/static/index.html"
if (-not $static) { throw "jar does not contain frontend assets; build web/dist before packaging" }

$sha = (& git rev-parse --short HEAD).Trim()
$version = "0.1.0-$sha"
$stage = "F:\Temp\medcomm-stage-$sha"
$tarball = "medcomm-app-$version.tar.gz"
$tarPath = "F:\Temp\$tarball"

Write-Host "==> staging $version"
if (Test-Path $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null
Copy-Item -LiteralPath $jar -Destination (Join-Path $stage "medcomm-app.jar")
Copy-Item -LiteralPath "deploy\server-run.sh" -Destination (Join-Path $stage "run.sh")
Copy-Item -LiteralPath "content" -Destination (Join-Path $stage "content") -Recurse

if (Test-Path $tarPath) { Remove-Item -LiteralPath $tarPath -Force }
& tar -czf $tarPath -C $stage .
if ($LASTEXITCODE -ne 0) { throw "tar failed" }

Write-Host "==> preparing remote dirs"
& ssh -o ConnectTimeout=10 $Server "mkdir -p '$RemoteBase/downloads' '$RemoteBase/releases'"
if ($LASTEXITCODE -ne 0) { throw "remote mkdir failed" }

Write-Host "==> uploading $tarball"
& scp -o ConnectTimeout=10 $tarPath "${Server}:$RemoteBase/downloads/"
if ($LASTEXITCODE -ne 0) { throw "scp failed" }

Write-Host "==> uploading install script"
& scp -o ConnectTimeout=10 "deploy\server-install.sh" "${Server}:/tmp/medcomm-server-install.sh"
if ($LASTEXITCODE -ne 0) { throw "scp install script failed" }

Write-Host "==> installing $version on $Server port $Port"
& ssh -o ConnectTimeout=10 $Server "PORT=$Port sh /tmp/medcomm-server-install.sh '$RemoteBase' '$version' '$tarball'"
if ($LASTEXITCODE -ne 0) { throw "remote install failed" }

Write-Host ""
Write-Host "Deployed: http://${Server}:$Port/ (release $version)"
Write-Host "Status:   ssh $Server `"sh $RemoteBase/current/run.sh status`""
