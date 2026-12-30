# 生成/重建根目录的 easyFFmpeg.lnk。
# 用法（项目根目录）：powershell -ExecutionPolicy Bypass -File scripts\create-shortcut.ps1
# 说明：快捷方式直接启动已签名的 node.exe，而不是未签名的 launch.cmd。

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$launchScript = Join-Path $root 'scripts\launch.mjs'
$shortcutPath = Join-Path $root 'easyFFmpeg.lnk'

if (-not (Test-Path $launchScript)) {
  throw "launch.mjs not found: $launchScript"
}

$node = (Get-Command node -ErrorAction Stop).Source
$iconPath = Join-Path $root 'easyFFmpeg.ico'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $node
$shortcut.Arguments = '"' + $launchScript + '"'
$shortcut.WorkingDirectory = $root
$shortcut.WindowStyle = 1
$shortcut.Description = 'easyFFmpeg - start local service and open browser'
if (Test-Path -LiteralPath $iconPath) {
  $shortcut.IconLocation = "$iconPath,0"
} else {
  $shortcut.IconLocation = "$node,0"
}
$shortcut.Save()

Write-Host "Created: $shortcutPath"
Write-Host "Target:  $node"
Write-Host "Args:    $launchScript"
