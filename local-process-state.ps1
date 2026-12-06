function Enter-MockMateServiceLock([string]$statePath) {
    New-Item -ItemType Directory -Path $statePath -Force | Out-Null
    try {
        return [IO.File]::Open((Join-Path $statePath 'startup.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    } catch [IO.IOException] {
        throw 'Another MockMate start or stop is already running. Wait for it to finish and try again.'
    }
}

function Get-MockMatePostgresControl {
    return Join-Path $env:LOCALAPPDATA 'MockMate/PostgreSQL16/native/bin/pg_ctl.exe'
}

function Read-MockMatePostgresPid([string]$dataPath) {
    return [int](Get-Content -LiteralPath (Join-Path $dataPath 'postmaster.pid') -TotalCount 1)
}

function Get-MockMateProcessStart([System.Diagnostics.Process]$process) {
    return $process.StartTime.ToUniversalTime().Ticks.ToString([Globalization.CultureInfo]::InvariantCulture)
}

function Save-MockMateProcess([string]$statePath, [string]$kind, [System.Diagnostics.Process]$process, [string]$dataPath) {
    $recordPath = Join-Path $statePath 'processes'
    New-Item -ItemType Directory -Path $recordPath -Force | Out-Null
    $record = [ordered]@{
        kind = $kind
        processId = $process.Id
        startedAt = Get-MockMateProcessStart $process
    }
    if ($dataPath) { $record.dataPath = $dataPath }
    $file = Join-Path $recordPath "$($record.processId)-$($record.startedAt).json"
    [IO.File]::WriteAllText("$file.tmp", ($record | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
    [IO.File]::Move("$file.tmp", $file)
}

function Find-MockMateRecordedProcess($record) {
    $process = Get-Process -Id $record.processId -ErrorAction SilentlyContinue
    if (!$process) { return $null }
    # Windows can assign an old PID to an unrelated service.
    $expectedName = if ($record.kind -eq 'postgres') { 'postgres' } else { 'node' }
    if ($process.ProcessName -eq $expectedName -and (Get-MockMateProcessStart $process) -eq $record.startedAt) {
        return $process
    }
}
