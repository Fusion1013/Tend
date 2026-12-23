<#
  Copies the newest Tend backup from the server to this PC.
    .\copy-backup.ps1 -Server user@host -RemotePath /opt/tend/infra/backups
  Add -Register to run it every Sunday at 18:00. A missed run starts when the PC is next on.
  Needs SSH key login to the server.
#>
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$RemotePath,
  [string]$Target = "$env:USERPROFILE\Documents\TendBackups",
  [switch]$Register
)
$ErrorActionPreference = 'Stop'

if ($Register) {
  $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Server `"$Server`" -RemotePath `"$RemotePath`" -Target `"$Target`""
  Register-ScheduledTask -TaskName 'Tend backup copy' -Force `
    -Action (New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments) `
    -Trigger (New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 18:00) `
    -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries) | Out-Null
  Write-Output 'Scheduled for every Sunday at 18:00.'
  return
}

New-Item -ItemType Directory -Force $Target | Out-Null
$newest = ssh -o BatchMode=yes $Server "ls -1 '$RemotePath'/tend-*.db | tail -n 1"
if ($LASTEXITCODE -ne 0 -or -not $newest) { throw "No backup found in $RemotePath on $Server" }
$file = Join-Path $Target (Split-Path $newest -Leaf)
scp -q -o BatchMode=yes "${Server}:$newest" "$file.part"
if ($LASTEXITCODE -ne 0) { throw 'Copy failed' }

$stream = [IO.File]::OpenRead("$file.part")
$bytes = New-Object byte[] 15
[void]$stream.Read($bytes, 0, 15)
$stream.Close()
if ([Text.Encoding]::ASCII.GetString($bytes) -ne 'SQLite format 3') { throw "Not a database: $file.part" }
Move-Item -Force "$file.part" $file
# Lets the app warn when the last copy gets old (used by the weekly report)
ssh -o BatchMode=yes $Server "touch '$RemotePath/last-desktop-copy'"
Write-Output "Copied to $file"
