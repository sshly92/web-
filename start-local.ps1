param(
    [switch]$NoBrowser,
    [ValidateRange(1, 65535)][int]$WebPort = 4200,
    [string]$PostgresDataPath
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'local-process-state.ps1')
$server = Join-Path $PSScriptRoot 'server'
$web = Join-Path $PSScriptRoot 'web'
$statePath = Join-Path $server 'data/local-start'
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source

function Invoke-ProjectNpm([string]$directory, [string[]]$arguments) {
    Push-Location -LiteralPath $directory
    try {
        & $npm @arguments
        if ($LASTEXITCODE -ne 0) { throw "npm $($arguments -join ' ') failed in $directory." }
    } finally {
        Pop-Location
    }
}

function Test-LocalPort([string]$address, [int]$port) {
    $client = [Net.Sockets.TcpClient]::new()
    try {
        return ($client.ConnectAsync($address, $port).Wait(700) -and $client.Connected)
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Get-MockMateHealth([string]$url) {
    try {
        $health = Invoke-RestMethod -Uri "$url/api/health" -UseBasicParsing -TimeoutSec 2
        if ($health.status -eq 'ok' -and $health.ai -in @('mock', 'openai-compatible')) { return $health }
    } catch {
        return $null
    }
}

function Wait-MockMateHealth([string]$url, [System.Diagnostics.Process]$process, [string]$logDirectory) {
    $until = [DateTime]::UtcNow.AddSeconds(60)
    do {
        $health = Get-MockMateHealth $url
        if ($health) { return $health }
        if ($process.HasExited) { break }
        Start-Sleep -Milliseconds 600
    } while ([DateTime]::UtcNow -lt $until)
    throw "Service at $url did not become ready. Logs: $logDirectory"
}

$startupLock = $null
$started = @()
try {
    if (!$node -or !$npm -or [int]((& $node --version) -replace '^v(\d+)\..*$', '$1') -lt 24) {
        throw 'Install Node.js 24 or later with npm, then run this launcher again.'
    }
    if (!(Test-Path -LiteralPath (Join-Path $server '.env') -PathType Leaf)) {
        throw 'Set DATABASE_URL in server/.env using server/.env.example, then try again.'
    }
    $startupLock = Enter-MockMateServiceLock $statePath
    $logDirectory = Join-Path $statePath ((Get-Date -Format 'yyyyMMdd-HHmmss') + "-$PID")

    Push-Location -LiteralPath $server
    try {
        $output = @'
try {
  const database = new URL(process.env.DATABASE_URL);
  const apiPort = Number(process.env.PORT ?? 3000);
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !database.hostname ||
      !Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) throw new Error();
  console.log(JSON.stringify({ dbHost: database.hostname.replace(/^\[|\]$/g, ''), dbPort: Number(database.port || 5432), apiPort }));
} catch {
  process.exitCode = 1;
}
'@ | & $node '--env-file=.env' '-'
        if ($LASTEXITCODE -ne 0) { throw 'Check DATABASE_URL and PORT in server/.env.' }
        $settings = $output | ConvertFrom-Json
    } finally {
        Pop-Location
    }

    $apiUrl = "http://127.0.0.1:$($settings.apiPort)"
    $webUrl = "http://localhost:$WebPort"
    if ($settings.apiPort -eq $WebPort) { throw 'The frontend and API need different ports.' }
    $apiHealth = Get-MockMateHealth $apiUrl
    if (!$apiHealth -and !(Test-LocalPort $settings.dbHost $settings.dbPort)) {
        New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
        $pgRoot = Join-Path $env:LOCALAPPDATA 'MockMate/PostgreSQL16'
        $pgCtl = Get-MockMatePostgresControl
        if (!$PostgresDataPath) { $PostgresDataPath = Join-Path $pgRoot 'data' }
        if ($settings.dbHost -notin @('127.0.0.1', 'localhost', '::1') -or
            !(Test-Path -LiteralPath $pgCtl -PathType Leaf) -or
            !(Test-Path -LiteralPath (Join-Path $PostgresDataPath 'PG_VERSION') -PathType Leaf)) {
            throw "Start the PostgreSQL instance configured in server/.env ($($settings.dbHost):$($settings.dbPort))."
        }
        $PostgresDataPath = (Resolve-Path -LiteralPath $PostgresDataPath).Path
        $launchTime = [DateTime]::UtcNow
        & $pgCtl -D $PostgresDataPath -o "-p $($settings.dbPort)" -l (Join-Path $logDirectory 'postgres.log') -w start
        if ($LASTEXITCODE -ne 0) { throw "PostgreSQL could not start. Logs: $logDirectory" }
        $postgres = Get-Process -Id (Read-MockMatePostgresPid $PostgresDataPath)
        if ($postgres.ProcessName -ne 'postgres' -or $postgres.StartTime.ToUniversalTime() -lt $launchTime) {
            throw "Could not verify ownership of the new PostgreSQL process. Logs: $logDirectory"
        }
        Save-MockMateProcess $statePath 'postgres' $postgres $PostgresDataPath
        $apiHealth = Get-MockMateHealth $apiUrl
    }

    if (!$apiHealth) {
        if (Test-LocalPort '127.0.0.1' $settings.apiPort) { throw "Port $($settings.apiPort) is busy and the MockMate API is not healthy." }
        New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
        if (!(Test-Path -LiteralPath (Join-Path $server 'node_modules/fastify/package.json'))) {
            Invoke-ProjectNpm $server @('ci')
        }
        Invoke-ProjectNpm $server @('run', 'db:migrate')
        $oldHost = $env:HOST
        try {
            $env:HOST = '127.0.0.1'
            $api = Start-Process -FilePath $node -ArgumentList '--env-file=.env','src/server.ts' -WorkingDirectory $server -PassThru -WindowStyle Hidden `
                -RedirectStandardOutput (Join-Path $logDirectory 'api.log') -RedirectStandardError (Join-Path $logDirectory 'api-error.log')
        } finally {
            $env:HOST = $oldHost
        }
        $started += $api
        Save-MockMateProcess $statePath 'api' $api
        $apiHealth = Wait-MockMateHealth $apiUrl $api $logDirectory
    }

    $webHealth = Get-MockMateHealth $webUrl
    if (!$webHealth) {
        if ((Test-LocalPort '127.0.0.1' $WebPort) -or (Test-LocalPort '::1' $WebPort)) { throw "Port $WebPort is busy and the MockMate frontend is not healthy." }
        New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
        $angular = 'node_modules/@angular/cli/bin/ng.js'
        if (!(Test-Path -LiteralPath (Join-Path $web $angular))) { Invoke-ProjectNpm $web @('ci') }
        $proxy = Get-Content -Raw -LiteralPath (Join-Path $web 'proxy.conf.json') | ConvertFrom-Json
        $arguments = @($angular, 'serve', '--host', 'localhost', '--port', $WebPort)
        if ($proxy.'/api'.target -ne $apiUrl) {
            $proxy.'/api'.target = $apiUrl
            $proxyPath = Join-Path $logDirectory 'proxy.conf.json'
            [IO.File]::WriteAllText($proxyPath, ($proxy | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
            $arguments += @('--proxy-config', ('"' + $proxyPath + '"'))
        }
        $oldAnalytics = $env:NG_CLI_ANALYTICS
        $oldPort = $env:PORT
        try {
            $env:NG_CLI_ANALYTICS = 'false'
            # Angular gives the PORT environment variable precedence over --port.
            $env:PORT = [string]$WebPort
            $front = Start-Process -FilePath $node -ArgumentList $arguments -WorkingDirectory $web -PassThru -WindowStyle Hidden `
                -RedirectStandardOutput (Join-Path $logDirectory 'web.log') -RedirectStandardError (Join-Path $logDirectory 'web-error.log')
        } finally {
            $env:NG_CLI_ANALYTICS = $oldAnalytics
            $env:PORT = $oldPort
        }
        $started += $front
        Save-MockMateProcess $statePath 'web' $front
        $webHealth = Wait-MockMateHealth $webUrl $front $logDirectory
    }

    $homepage = Invoke-WebRequest -Uri $webUrl -UseBasicParsing -TimeoutSec 4
    if ($homepage.Content -notmatch '<app-root\b' -or $webHealth.ai -ne $apiHealth.ai) { throw "The frontend at $webUrl did not return the expected MockMate app." }
    Write-Host "MockMate is ready: $webUrl"
    Write-Host "API: $apiUrl/api/health (AI: $($apiHealth.ai))"
    if ($started.Count) { Write-Host "Startup logs: $logDirectory" }
    if (!$NoBrowser) {
        try { Start-Process $webUrl } catch { Write-Warning "Open $webUrl in your browser." }
    }
} catch {
    foreach ($process in $started) {
        if (!$process.HasExited) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue }
    }
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($startupLock) { $startupLock.Dispose() }
}
