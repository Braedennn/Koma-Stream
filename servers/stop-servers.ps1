# Stops both anime backend servers.
#   1. Tree-kills the windows recorded by start-servers.ps1 (kills the whole
#      dev chain: npm -> ts-node-dev watcher -> server node, window included).
# Never terminate unrelated listeners on the default ports.
param([switch]$NoPause)

$root = $PSScriptRoot
$pidFile = Join-Path $root '.server-pids'

# Step 1: kill the start-script windows by recorded PID (guarded against PID reuse).
if (Test-Path $pidFile) {
    $recorded = (Get-Content $pidFile -Raw) -split '\s+' | Where-Object { $_ } | ForEach-Object { [int]$_ }
    foreach ($procId in $recorded) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
        if (-not $p) { continue }
        # Safety: only kill if it still looks like one of our -NoExit server windows.
        if ($p.CommandLine -notlike "*$root\logs\*" -or $p.Name -notin 'powershell.exe', 'pwsh.exe' -or $p.CommandLine -notmatch '-NoExit' -or $p.CommandLine -notmatch 'npm run dev|uvicorn main:app') {
            Write-Host "PID $procId no longer looks like a server window (now: $($p.Name)) - skipping."
            continue
        }
        Write-Host "Killing server window PID $procId ..."
        taskkill /PID $procId /T /F | Out-Null
    }
    Remove-Item $pidFile -ErrorAction SilentlyContinue
}

Remove-Item -LiteralPath (Join-Path $root 'logs\ports.json') -ErrorAction SilentlyContinue

if (-not $NoPause) { Read-Host "`nPress Enter to close this window" | Out-Null }
