$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'local-process-state.ps1')
$statePath = Join-Path $PSScriptRoot 'server/data/local-start'
$recordPath = Join-Path $statePath 'processes'
$serviceLock = $null
$failed = $false
$stopped = 0

try {
    $serviceLock = Enter-MockMateServiceLock $statePath
    $shutdownOrder = @{ web = 1; api = 2; postgres = 3 }
    $entries = if (Test-Path -LiteralPath $recordPath) {
        foreach ($file in Get-ChildItem -LiteralPath $recordPath -File -Filter '*.json') {
            try {
                $record = Get-Content -Raw -LiteralPath $file.FullName | ConvertFrom-Json
                if ($record.kind -notin @('web', 'api', 'postgres') -or $record.processId -notmatch '^[1-9][0-9]*$' -or
                    $record.startedAt -notmatch '^[0-9]+$' -or $file.Name -ne "$($record.processId)-$($record.startedAt).json") {
                    throw 'Invalid process record.'
                }
                [pscustomobject]@{ file = $file; record = $record }
            } catch {
                $failed = $true
                Write-Warning "Could not read $($file.Name). Its service was left alone."
            }
        }
    }

    foreach ($entry in ($entries | Sort-Object { $shutdownOrder[$_.record.kind] })) {
        $record = $entry.record
        try {
            $process = Find-MockMateRecordedProcess $record
            if (!$process) {
                Remove-Item -LiteralPath $entry.file.FullName
                continue
            }
            if ($record.kind -eq 'postgres') {
                if ($failed) { throw 'An earlier service could not be verified or stopped.' }
                if (!$record.dataPath -or (Read-MockMatePostgresPid $record.dataPath) -ne $process.Id) {
                    throw 'The PostgreSQL data directory does not match the recorded process.'
                }
                & (Get-MockMatePostgresControl) -D $record.dataPath -m smart -t 15 -w stop
                if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL is waiting on clients. Close their connections and try again.' }
            } else {
                Stop-Process -InputObject $process
                if (!$process.WaitForExit(10000)) { throw 'The service is still running.' }
            }
            Remove-Item -LiteralPath $entry.file.FullName
            $stopped++
            Write-Host "Stopped MockMate $($record.kind)."
        } catch {
            $failed = $true
            Write-Warning "Could not stop MockMate $($record.kind): $($_.Exception.Message)"
        }
    }
    if ($failed) { exit 1 }
    if (!$stopped) { Write-Host 'There are no running services owned by this MockMate launcher.' }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($serviceLock) { $serviceLock.Dispose() }
}
