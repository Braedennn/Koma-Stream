# Starts both anime backend servers as hidden background processes with logs.
#   AniVault (default 3000) + AllAnime (default 8000)
# They keep running until the machine reboots or stop-servers.ps1 is called;
# closing windows/terminals can no longer kill them. Logs: .\logs\
param([switch]$NoPause)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null

function Find-KomaPort([int]$First) {
    for ($port = $First; $port -le 65535; $port++) {
        if ($port -eq 4000) { continue }
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
        try {
            $listener.Start()
            return $port
        } catch [System.Net.Sockets.SocketException] {
            continue
        } finally {
            $listener.Stop()
        }
    }
    throw 'No free backend port'
}

$pidFile = Join-Path $root '.server-pids'
if (Test-Path $pidFile) {
    foreach ($recordedId in ((Get-Content $pidFile -Raw) -split '\s+')) {
        if ($recordedId -notmatch '^\d+$') { continue }
        $existing = Get-CimInstance Win32_Process -Filter "ProcessId=$recordedId" -ErrorAction SilentlyContinue
        if ($existing -and $existing.CommandLine -like "*$logs*" -and $existing.CommandLine -match '-NoExit') {
            throw 'A Koma development server is still running. Use restart-servers.ps1.'
        }
    }
}
$streamPort = Find-KomaPort 3000
$cataloguePort = Find-KomaPort ([Math]::Max(8000, $streamPort + 1))
$quotedLogs = $logs.Replace("'", "''")

# Hidden -NoExit shells: stop-servers.ps1 recognizes exactly this shape.
$win1 = Start-Process powershell -WorkingDirectory "$root\anivault-scraper" -WindowStyle Hidden -PassThru `
    -ArgumentList '-NoExit', '-Command', "`$env:PORT=$streamPort; `$env:HOST='127.0.0.1'; npm run dev *>> '$quotedLogs\anivault.log'"
$win2 = Start-Process powershell -WorkingDirectory "$root\allanime-api" -WindowStyle Hidden -PassThru `
    -ArgumentList '-NoExit', '-Command', ".\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port $cataloguePort *>> '$quotedLogs\allanime.log'"

@{stream = $streamPort; catalogue = $cataloguePort} | ConvertTo-Json -Compress |
    Set-Content -Path (Join-Path $logs 'ports.json') -Encoding ascii

# Remember the shell PIDs so stop-servers.ps1 can kill the whole dev-watcher
# trees, not just whatever currently owns the ports.
"$($win1.Id) $($win2.Id)" | Set-Content "$root\.server-pids" -Encoding ascii

Write-Host ""
Write-Host "=== Servers starting (hidden background processes) ===" -ForegroundColor Green
Write-Host "  AniVault  (primary, playback) : http://localhost:$streamPort/api"
Write-Host "  AllAnime  (catalog/search)    : http://127.0.0.1:$cataloguePort"
Write-Host ""
Write-Host "  API key location: anivault-scraper\.env -> ANIVAULT_API_KEY"
Write-Host "  Required as 'x-anivault-api-key' header on every /api/* call"
Write-Host "  except /api/proxy/hls|video|subtitle (keyless, Origin-gated)."
Write-Host ""
Write-Host "  Logs (append): logs\anivault.log and logs\allanime.log"
Write-Host "  Ready when anivault.log prints 'AniVault API running on http://localhost:$streamPort'"
Write-Host "  and allanime.log prints 'Uvicorn running on http://127.0.0.1:$cataloguePort'."
Write-Host ""
Write-Host "Stop everything with: .\stop-servers.ps1"

if (-not $NoPause) { Read-Host "`nPress Enter to close this window" | Out-Null }
