# Checks the Windows installer end to end: installs MailNest for this Windows account, opens it,
# uninstalls it, and confirms nothing is left behind except the person's own data folder.
# Run from the repository root after `npm run package`:
#   & .\tests\installer\check-installer.ps1
# The installed copy opens on a throwaway profile, so no real mail is shown. The data folder
# (%APPDATA%\MailNest) is never touched: the check only confirms it is still there afterwards.
$ErrorActionPreference = 'Stop'

$version = (Get-Content (Join-Path $PSScriptRoot '..\..\apps\desktop\package.json') -Raw | ConvertFrom-Json).version
$setup = Resolve-Path (Join-Path $PSScriptRoot "..\..\apps\desktop\release\MailNest-Setup-$version.exe")
$installDir = Join-Path $env:LOCALAPPDATA 'Programs\MailNest'
$exe = Join-Path $installDir 'MailNest.exe'
$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\MailNest.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'MailNest.lnk'
$data = Join-Path $env:APPDATA 'MailNest'
$failed = 0

function Test-Step([string]$name, [bool]$ok) {
  if ($ok) { Write-Host "PASS  $name" } else { Write-Host "FAIL  $name"; $script:failed += 1 }
}
function Get-UninstallEntry {
  Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
    Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like 'MailNest*' }
}
function Wait-Until([scriptblock]$done, [int]$seconds = 30) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while (-not (& $done) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
  return [bool](& $done)
}

if (Test-Path $exe) { throw "MailNest is already installed in $installDir. Uninstall it first, so this check doesn't remove your copy." }
$dataBefore = Test-Path $data

Write-Host "Installing $setup"
Start-Process -FilePath $setup -ArgumentList '/S' -Wait
Test-Step 'app installed for this account' (Wait-Until { Test-Path $exe })
Test-Step 'Start menu shortcut' (Test-Path $startMenu)
Test-Step 'desktop shortcut' (Test-Path $desktop)
Test-Step 'listed in Installed apps' ([bool](Get-UninstallEntry))

$testProfile = Join-Path $env:TEMP "mailnest-install-check-$([guid]::NewGuid().ToString('N'))"
$app = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=`"$testProfile`"" -PassThru
$opened = Wait-Until { $window = Get-Process -Id $app.Id -ErrorAction SilentlyContinue; $window -and $window.MainWindowTitle -eq 'MailNest' -and $window.Responding }
Test-Step 'installed app opens its window' $opened
Stop-Process -Id $app.Id -ErrorAction SilentlyContinue
Wait-Until { -not (Get-Process -Name MailNest -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) } | Out-Null
Remove-Item $testProfile -Recurse -Force -ErrorAction SilentlyContinue

Write-Host 'Uninstalling'
Start-Process -FilePath (Join-Path $installDir 'Uninstall MailNest.exe') -ArgumentList '/S' -Wait
Test-Step 'app files removed' (Wait-Until { -not (Test-Path $exe) })
Test-Step 'Start menu shortcut removed' (Wait-Until { -not (Test-Path $startMenu) })
Test-Step 'desktop shortcut removed' (Wait-Until { -not (Test-Path $desktop) })
Test-Step 'removed from Installed apps' (Wait-Until { -not (Get-UninstallEntry) })
Test-Step 'data folder left as it was' ((Test-Path $data) -eq $dataBefore)

if ($failed) { Write-Host "$failed check(s) failed"; exit 1 }
Write-Host 'All installer checks passed'
