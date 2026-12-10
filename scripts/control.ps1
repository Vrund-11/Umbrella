param(
  [ValidateSet('launch', 'toggle', 'start', 'stop', 'tray')]
  [string]$Action = 'launch',
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stateDir = Join-Path $root '.localbridge'
$pidFile = Join-Path $stateDir 'daemon.pid'
$adminTokenFile = Join-Path $stateDir 'admin.token'
$trayPidFile = Join-Path $stateDir 'tray.pid'
$uiProfileDir = Join-Path $stateDir 'ui-profile'
$envFile = Join-Path $root '.env'
$logFile = Join-Path $stateDir 'logs\daemon.log'
$icoPath = Join-Path $root 'assets\umbrella.ico'

function Get-ConfigPort {
  if (Test-Path -LiteralPath $envFile) {
    $m = Select-String -LiteralPath $envFile -Pattern '^MCP_PORT=(\d+)' | Select-Object -First 1
    if ($m) { return [int]$m.Matches[0].Groups[1].Value }
  }
  return 4317
}

function Test-ApiAlive([int]$Port) {
  try {
    $null = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/config" -TimeoutSec 1
    return $true
  } catch {
    return $false
  }
}

function Get-RunningDaemonPid {
  if (Test-Path -LiteralPath $pidFile) {
    $raw = (Get-Content -LiteralPath $pidFile -Raw -ErrorAction SilentlyContinue).Trim()
    if ($raw -match '^\d+$') {
      $proc = Get-Process -Id ([int]$raw) -ErrorAction SilentlyContinue
      if ($proc -and $proc.ProcessName -eq 'node') { return [int]$raw }
    }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  }
  $port = Get-ConfigPort
  $conn = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return $null
}

function Get-RunningTrayPid {
  if (-not (Test-Path -LiteralPath $trayPidFile)) { return $null }
  $raw = (Get-Content -LiteralPath $trayPidFile -Raw -ErrorAction SilentlyContinue).Trim()
  if ($raw -match '^\d+$') {
    $proc = Get-Process -Id ([int]$raw) -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -match '^powershell') { return [int]$raw }
  }
  Remove-Item -LiteralPath $trayPidFile -Force -ErrorAction SilentlyContinue
  return $null
}

function Stop-AllBridge {
  $port = Get-ConfigPort
  $headers = @{}
  if (Test-Path -LiteralPath $adminTokenFile) {
    $tok = (Get-Content -LiteralPath $adminTokenFile -Raw -ErrorAction SilentlyContinue).Trim()
    if ($tok) { $headers['X-Umbrella-Admin'] = $tok }
  }
  try { Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/stop-daemon" -Method POST -Headers $headers -TimeoutSec 2 | Out-Null } catch {}
  Start-Sleep -Milliseconds 350
  $dpid = Get-RunningDaemonPid
  if ($dpid) {
    & taskkill /PID $dpid /T /F 2>&1 | Out-Null
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  }
  $tpid = Get-RunningTrayPid
  if ($tpid -and $tpid -ne $PID) {
    Stop-Process -Id $tpid -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $trayPidFile -Force -ErrorAction SilentlyContinue
  }
}

function Open-ObservatoryApp([int]$Port) {
  $url = "http://127.0.0.1:$Port/ui"
  New-Item -ItemType Directory -Path $uiProfileDir -Force | Out-Null
  $edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
  $chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
  $args = @("--app=$url", "--user-data-dir=$uiProfileDir", '--window-size=1420,900', '--no-first-run', '--no-default-browser-check')
  if (Test-Path -LiteralPath $edge) {
    Start-Process -FilePath $edge -ArgumentList $args
  } elseif (Test-Path -LiteralPath $chrome) {
    Start-Process -FilePath $chrome -ArgumentList $args
  } else {
    Start-Process $url
  }
}

function Show-Tray {
  $port = Get-ConfigPort
  New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
  Set-Content -LiteralPath $trayPidFile -Value ([string]$PID) -Encoding UTF8

  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing

  $tray = New-Object System.Windows.Forms.NotifyIcon
  if (Test-Path -LiteralPath $icoPath) {
    $tray.Icon = New-Object System.Drawing.Icon($icoPath)
  } else {
    $tray.Icon = [System.Drawing.SystemIcons]::Application
  }
  $tray.Text = "Umbrella Running (Port $port)"
  $tray.Visible = $true

  $menu = New-Object System.Windows.Forms.ContextMenuStrip

  $openUi = $menu.Items.Add("Open Umbrella Dashboard (http://127.0.0.1:$port/ui)")
  $openUi.Add_Click({ Open-ObservatoryApp $port })

  $copyGem = $menu.Items.Add("Copy MCP URL (Gemini Web)")
  $copyGem.Add_Click({
    try {
      $cfg = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/config" -TimeoutSec 2
      $u = if ($cfg.publicUrl) { $cfg.publicUrl } else { $cfg.localUrl }
      [System.Windows.Forms.Clipboard]::SetText($u)
      $tray.ShowBalloonTip(1800, "Umbrella", "Copied MCP URL: $u", [System.Windows.Forms.ToolTipIcon]::Info)
    } catch {}
  })

  $copyClaude = $menu.Items.Add("Copy URL + Token (Claude / ChatGPT)")
  $copyClaude.Add_Click({
    try {
      $cfg = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/config" -TimeoutSec 2
      $u = if ($cfg.publicUrl) { $cfg.publicUrl } else { $cfg.localUrl }
      [System.Windows.Forms.Clipboard]::SetText("$u?access_token=$($cfg.authToken)")
      $tray.ShowBalloonTip(2400, "Umbrella", "Copied URL + Token (Treat like your PC password - never share!)", [System.Windows.Forms.ToolTipIcon]::Warning)
    } catch {}
  })

  $menu.Items.Add("-") | Out-Null

  $stopItem = $menu.Items.Add("Turn OFF Umbrella (0 MB RAM)")
  $stopItem.Add_Click({
    $tray.Visible = $false
    $tray.Dispose()
    Stop-AllBridge
    [System.Windows.Forms.Application]::Exit()
  })

  $tray.ContextMenuStrip = $menu
  $tray.Add_DoubleClick({ Open-ObservatoryApp $port })

  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = 3000
  $timer.Add_Tick({
    if (-not (Get-RunningDaemonPid)) {
      $timer.Stop()
      $tray.Visible = $false
      $tray.Dispose()
      [System.Windows.Forms.Application]::Exit()
    }
  })
  $timer.Start()

  [System.Windows.Forms.Application]::Run()
}

if ($Action -eq 'tray') { Show-Tray; exit 0 }

$port = Get-ConfigPort
$runningPid = Get-RunningDaemonPid

if ($Action -eq 'stop' -or ($Action -eq 'toggle' -and $runningPid)) {
  Stop-AllBridge
  exit 0
}

if (-not $runningPid -and -not (Test-ApiAlive $port)) {
  New-Item -ItemType Directory -Path (Split-Path $logFile -Parent) -Force | Out-Null
  $null = Start-Process -FilePath 'node.exe' -ArgumentList @('src/server.mjs') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $logFile -RedirectStandardError ($logFile + '.err') -PassThru
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 250
    if (Test-ApiAlive $port) { break }
  }
}

if (-not (Get-RunningTrayPid)) {
  Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-STA', '-File', $PSCommandPath, '-Action', 'tray') -WindowStyle Hidden
}

if (($Action -eq 'launch') -and -not $NoBrowser) {
  Open-ObservatoryApp $port
}
