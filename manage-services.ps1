param(
  [Parameter(Position = 0)]
  [ValidateSet("start", "stop", "restart", "status", "trace", "build")]
  [string]$Action = "status",

  [switch]$Force
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSCommandPath
$AppRoot = Join-Path $RepoRoot "apps\wellbore-survey-tauri"
$BridgeRoot = Join-Path $AppRoot "bridge-go"
$StatePath = Join-Path $RepoRoot ".service-pids.json"
$LogDir = Join-Path $RepoRoot ".service-logs"

$Services = @(
  @{
    Name = "rpc"
    DisplayName = "Wellbore RPC"
    Port = 9280
    StartupTimeoutMs = 45000
    WorkingDir = $RepoRoot
    Launch = 'go run ./cmd/wellbore-survey-rpc -listen 127.0.0.1:9280'
  },
  @{
    Name = "bridge"
    DisplayName = "HTTP Bridge"
    Port = 9380
    StartupTimeoutMs = 45000
    WorkingDir = $BridgeRoot
    # Single-quoted RHS avoids embedded " in -Command (breaks Start-Process argument parsing).
    Launch = '$env:WBS_RPC_TARGET=''127.0.0.1:9280''; $env:WBS_BRIDGE_LISTEN=''127.0.0.1:9380''; go run ./cmd/bridge'
  },
  @{
    Name = "tauri"
    DisplayName = "Tauri Dev"
    Port = 1420
    StartupTimeoutMs = 180000
    WorkingDir = $AppRoot
    Launch = 'npm run tauri dev'
  }
)

function Escape-SingleQuotedPath([string]$Path) {
  if ([string]::IsNullOrEmpty($Path)) {
    return ""
  }
  return $Path.Replace("'", "''")
}

function Ensure-LogDir {
  if (-not (Test-Path -LiteralPath $LogDir)) {
    New-Item -ItemType Directory -Path $LogDir | Out-Null
  }
}

function ConvertFrom-JsonToHashtable([string]$Raw) {
  if ([string]::IsNullOrWhiteSpace($Raw)) {
    return @{}
  }
  # Windows PowerShell 5.1: ConvertFrom-Json has no -AsHashtable (added in PowerShell 6+).
  if ($PSVersionTable.PSVersion.Major -ge 6) {
    try {
      return ($Raw | ConvertFrom-Json -AsHashtable -ErrorAction Stop)
    } catch {
      return @{}
    }
  }
  try {
    $root = $Raw | ConvertFrom-Json -ErrorAction Stop
  } catch {
    return @{}
  }
  if ($null -eq $root) {
    return @{}
  }
  $state = @{}
  foreach ($prop in $root.PSObject.Properties) {
    $val = $prop.Value
    $entry = @{}
    if ($null -ne $val -and $val -is [PSCustomObject]) {
      foreach ($p2 in $val.PSObject.Properties) {
        $entry[$p2.Name] = $p2.Value
      }
    }
    $state[$prop.Name] = $entry
  }
  return $state
}

function Load-State {
  if (-not (Test-Path -LiteralPath $StatePath)) {
    return @{}
  }
  try {
    $raw = Get-Content -LiteralPath $StatePath -Raw -ErrorAction Stop
    return (ConvertFrom-JsonToHashtable -Raw $raw)
  } catch {
    return @{}
  }
}

function Save-State([hashtable]$state) {
  if ($null -eq $state -or $state.Count -eq 0) {
    "{}" | Set-Content -LiteralPath $StatePath -Encoding UTF8
    return
  }
  ($state | ConvertTo-Json -Depth 8) | Set-Content -LiteralPath $StatePath -Encoding UTF8
}

function Add-NetstatListenPids([int]$Port, [System.Collections.Generic.HashSet[int]]$Into) {
  $lines = & netstat.exe -ano -p tcp 2>$null | Select-String -Pattern "LISTENING"
  if ($null -eq $lines) {
    return
  }
  foreach ($line in $lines) {
    $parts = ($line.ToString() -replace "\s+", " ").Trim().Split(" ")
    if ($parts.Length -lt 5) {
      continue
    }
    $localAddr = $parts[1]
    $pidText = $parts[4]
    if ($localAddr -match ":(\d+)$") {
      $localPort = [int]$Matches[1]
      if ($localPort -eq $Port) {
        $parsedProcessId = 0
        if ([int]::TryParse($pidText, [ref]$parsedProcessId)) {
          if ($parsedProcessId -gt 0) {
            [void]$Into.Add($parsedProcessId)
          }
        }
      }
    }
  }
}

function Get-PortPids([int]$Port) {
  $results = New-Object System.Collections.Generic.HashSet[int]

  # Get-NetTCPConnection: do not use -State Listen as a parameter (can miss 127.0.0.1 listeners on some hosts).
  $connections = @(Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue | Where-Object { $_.State -eq "Listen" })
  foreach ($connection in $connections) {
    $ownerProcessId = [int]$connection.OwningProcess
    if ($ownerProcessId -gt 0) {
      [void]$results.Add($ownerProcessId)
    }
  }

  # Always merge netstat: complements CIM (e.g. race, address family, policy).
  Add-NetstatListenPids -Port $Port -Into $results

  return @($results)
}

function Get-ProcessInfoByPid([int]$ProcessId) {
  try {
    return Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId"
  } catch {
    return $null
  }
}

function Wait-ForPort([int]$Port, [int]$TimeoutMs = 30000) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    $pids = Get-PortPids -Port $Port
    if ($pids.Count -gt 0) {
      return $true
    }
    Start-Sleep -Milliseconds 250
  }
  return $false
}

function Wait-PortClosed([int]$Port, [int]$TimeoutMs = 10000) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  while ($sw.ElapsedMilliseconds -lt $TimeoutMs) {
    $pids = Get-PortPids -Port $Port
    if ($pids.Count -eq 0) {
      return $true
    }
    Start-Sleep -Milliseconds 250
  }
  return $false
}

function Kill-Pid([int]$ProcessId, [string]$Reason) {
  if ($ProcessId -le 0) {
    return
  }
  try {
    $hasTaskKill = $null -ne (Get-Command taskkill.exe -ErrorAction SilentlyContinue)
    if ($hasTaskKill) {
      $killProc = Start-Process -FilePath "taskkill.exe" `
        -ArgumentList @("/PID", [string]$ProcessId, "/T", "/F") `
        -Wait -PassThru -WindowStyle Hidden -NoNewWindow
      if ($null -ne $killProc.ExitCode -and $killProc.ExitCode -gt 0 -and $killProc.ExitCode -ne 128) {
        Write-Host ("[WARN] taskkill exit {0} pid={1} reason={2}" -f $killProc.ExitCode, $ProcessId, $Reason)
      }
    } else {
      Stop-Process -Id $ProcessId -Force -ErrorAction Stop
    }
    Write-Host ("[KILL] pid={0} reason={1}" -f $ProcessId, $Reason)
  } catch {
    Write-Host ("[WARN] failed to kill pid={0} reason={1}" -f $ProcessId, $Reason)
  }
}

function Stop-ServiceByDefinition([hashtable]$Service, [hashtable]$State, [switch]$ForceKillOnly) {
  $name = $Service.Name
  $port = [int]$Service.Port
  $savedPid = 0
  if ($State.ContainsKey($name)) {
    $entry = $State[$name]
    if ($entry -is [hashtable] -and $entry.ContainsKey("portPids")) {
      foreach ($pp in @($entry["portPids"])) {
        try {
          $ppId = [int]$pp
          if ($ppId -gt 0) {
            Kill-Pid -ProcessId $ppId -Reason "$name saved_portPid"
          }
        } catch {
        }
      }
    }
    if ($entry -is [hashtable] -and $entry.ContainsKey("pid")) {
      $savedPid = [int]$entry["pid"]
    }
  }

  if ($savedPid -gt 0) {
    Kill-Pid -ProcessId $savedPid -Reason "$name saved_launcher_pid"
  }

  $portPids = Get-PortPids -Port $port
  foreach ($ownerProcessId in $portPids) {
    Kill-Pid -ProcessId $ownerProcessId -Reason "$name port_$port"
  }

  if (-not (Wait-PortClosed -Port $port -TimeoutMs 10000)) {
    Write-Host ("[WARN] port {0} still in use after stop attempt" -f $port)
    if ($ForceKillOnly) {
      $retryPids = Get-PortPids -Port $port
      foreach ($ownerProcessId in $retryPids) {
        Kill-Pid -ProcessId $ownerProcessId -Reason "$name forced_port_$port"
      }
    }
  }

  if ($State.ContainsKey($name)) {
    $State.Remove($name) | Out-Null
  }
}

function Start-ServiceByDefinition([hashtable]$Service, [hashtable]$State, [switch]$ForceExistingKill) {
  $name = $Service.Name
  $display = $Service.DisplayName
  $port = [int]$Service.Port
  $startupTimeoutMs = if ($Service.ContainsKey("StartupTimeoutMs")) { [int]$Service.StartupTimeoutMs } else { 45000 }
  $cwd = $Service.WorkingDir
  $launch = $Service.Launch

  $inUse = Get-PortPids -Port $port
  if ($inUse.Count -gt 0) {
    if ($ForceExistingKill) {
      foreach ($ownerProcessId in $inUse) {
        Kill-Pid -ProcessId $ownerProcessId -Reason "$name prestart_port_$port"
      }
      Start-Sleep -Milliseconds 500
    } else {
      throw ("Cannot start {0}: port {1} is already in use by pid(s): {2}. Use -Force to kill and continue." -f $name, $port, ($inUse -join ","))
    }
  }

  $stdoutLog = Join-Path $LogDir ("{0}.out.log" -f $name)
  $stderrLog = Join-Path $LogDir ("{0}.err.log" -f $name)

  if ($name -eq "tauri") {
    # Nested PowerShell + Start-Process stream redirection can break npm/node on Windows (vite
    # may bind then the tree exits). Run under cmd with shell redirection and clear CI-style env.
    $comspec = if (-not [string]::IsNullOrWhiteSpace($env:ComSpec)) { $env:ComSpec } else { "$env:SystemRoot\System32\cmd.exe" }
    $cmdLine = "set `"CI=`" & set `"GITHUB_ACTIONS=`" & cd /d `"$cwd`" & call npm run tauri dev >> `"$stdoutLog`" 2>> `"$stderrLog`""
    $proc = Start-Process -FilePath $comspec `
      -ArgumentList @("/c", $cmdLine) `
      -WorkingDirectory $cwd `
      -WindowStyle Hidden `
      -PassThru
  } else {
    $cwdEsc = Escape-SingleQuotedPath $cwd
    $command = "Set-Location -LiteralPath '$cwdEsc'; $launch"
    $proc = Start-Process -FilePath "powershell.exe" `
      -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", $command) `
      -WorkingDirectory $cwd `
      -WindowStyle Hidden `
      -RedirectStandardOutput $stdoutLog `
      -RedirectStandardError $stderrLog `
      -PassThru
  }

  if (-not $proc -or $proc.Id -le 0) {
    throw ("Failed to start {0}" -f $name)
  }

  $ready = Wait-ForPort -Port $port -TimeoutMs $startupTimeoutMs
  if (-not $ready) {
    Kill-Pid -ProcessId $proc.Id -Reason "$name start_timeout"
    throw ("{0} did not bind port {1} within timeout ({2} ms). See logs: {3}, {4}" -f $display, $port, $startupTimeoutMs, $stdoutLog, $stderrLog)
  }

  $boundPids = @(Get-PortPids -Port $port)
  $boundPidText = if ($boundPids.Count -gt 0) { $boundPids -join "," } else { "unknown" }
  Write-Host ("[OK] started {0} launcherPid={1} port={2} portPid={3}" -f $name, $proc.Id, $port, $boundPidText)

  $State[$name] = @{
    pid = $proc.Id
    portPids = $boundPids
    port = $port
    startedAt = (Get-Date).ToString("o")
    workingDir = $cwd
    stdout = $stdoutLog
    stderr = $stderrLog
  }
}

function Print-TraceForService([hashtable]$Service, [hashtable]$State) {
  $name = $Service.Name
  $display = $Service.DisplayName
  $port = [int]$Service.Port
  $savedPid = ""
  if ($State.ContainsKey($name)) {
    $entry = $State[$name]
    if ($entry -is [hashtable] -and $entry.ContainsKey("pid")) {
      $savedPid = [string]$entry["pid"]
    }
  }

  $portPids = Get-PortPids -Port $port
  if ($portPids.Count -eq 0) {
    Write-Host ("[TRACE] {0} ({1}) port={2} LISTENING=none savedPid={3}" -f $name, $display, $port, $savedPid)
    return
  }

  foreach ($ownerProcessId in $portPids) {
    $proc = Get-ProcessInfoByPid -ProcessId $ownerProcessId
    if ($null -eq $proc) {
      Write-Host ("[TRACE] {0} ({1}) port={2} pid={3} process=unknown" -f $name, $display, $port, $ownerProcessId)
      continue
    }
    Write-Host ("[TRACE] {0} ({1}) port={2} pid={3} name={4} cmd={5}" -f $name, $display, $port, $ownerProcessId, $proc.Name, $proc.CommandLine)
  }
}

function Start-All([switch]$ForceExistingKill) {
  Ensure-LogDir
  $state = Load-State
  foreach ($svc in $Services) {
    Start-ServiceByDefinition -Service $svc -State $state -ForceExistingKill:$ForceExistingKill
    Save-State -state $state
  }
  Write-Host "[DONE] all services started in order: rpc -> bridge -> tauri"
}

function Stop-All([switch]$ForceStop) {
  $state = Load-State
  $reverse = @()
  for ($i = $Services.Count - 1; $i -ge 0; $i--) {
    $reverse += $Services[$i]
  }
  foreach ($svc in $reverse) {
    Stop-ServiceByDefinition -Service $svc -State $state -ForceKillOnly:$ForceStop
    Save-State -state $state
  }
  Write-Host "[DONE] all services stopped in order: tauri -> bridge -> rpc"
}

function Test-ProcessRunning([int]$ProcessId) {
  if ($ProcessId -le 0) {
    return $false
  }
  try {
    $p = Get-Process -Id $ProcessId -ErrorAction Stop
    return $null -ne $p
  } catch {
    return $false
  }
}

function Show-Status {
  $state = Load-State
  foreach ($svc in $Services) {
    $portPids = Get-PortPids -Port ([int]$svc.Port)
    $savedPid = ""
    $savedPidInt = 0
    if ($state.ContainsKey($svc.Name)) {
      $entry = $state[$svc.Name]
      if ($entry -is [hashtable] -and $entry.ContainsKey("pid")) {
        $savedPid = [string]$entry["pid"]
        [void][int]::TryParse($savedPid, [ref]$savedPidInt)
      }
    }
    if ($portPids.Count -gt 0) {
      Write-Host ("[UP]   {0} port={1} portPid={2} savedPid={3}" -f $svc.Name, $svc.Port, ($portPids -join ","), $savedPid)
    } else {
      $hint = ""
      if ($savedPidInt -gt 0) {
        if (Test-ProcessRunning -ProcessId $savedPidInt) {
          $hint = " launcher=yes"
        } else {
          $hint = " launcher=no"
        }
      }
      Write-Host ("[DOWN] {0} port={1} savedPid={2}{3}" -f $svc.Name, $svc.Port, $savedPid, $hint)
    }
  }
}

function Trace-All {
  $state = Load-State
  foreach ($svc in $Services) {
    Print-TraceForService -Service $svc -State $state
  }
}

function Invoke-BuildStep([string]$Label, [string]$WorkingDir, [string]$Command) {
  Write-Host ("[BUILD] {0}" -f $Label)
  $wdEsc = Escape-SingleQuotedPath $WorkingDir
  $proc = Start-Process -FilePath "powershell.exe" `
    -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "Set-Location -LiteralPath '$wdEsc'; $Command") `
    -WorkingDirectory $WorkingDir `
    -Wait `
    -PassThru

  if ($proc.ExitCode -ne 0) {
    throw ("Build step failed: {0} (exit={1})" -f $Label, $proc.ExitCode)
  }
  Write-Host ("[OK] build step passed: {0}" -f $Label)
}

function Invoke-BuildAll {
  Invoke-BuildStep -Label "rpc" -WorkingDir $RepoRoot -Command "go build ./cmd/wellbore-survey-rpc"
  Invoke-BuildStep -Label "bridge" -WorkingDir $BridgeRoot -Command "go build ./cmd/bridge"
  Invoke-BuildStep -Label "frontend" -WorkingDir $AppRoot -Command "npm run build"
  Write-Host "[DONE] build completed: rpc -> bridge -> frontend"
}

switch ($Action) {
  "start" {
    Start-All -ForceExistingKill:$Force
    break
  }
  "stop" {
    Stop-All -ForceStop:$Force
    break
  }
  "restart" {
    Stop-All -ForceStop:$true
    Start-All -ForceExistingKill:$Force
    break
  }
  "status" {
    Show-Status
    break
  }
  "trace" {
    Trace-All
    break
  }
  "build" {
    Invoke-BuildAll
    break
  }
}
