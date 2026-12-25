param(
    [ValidatePattern('^[a-p]{32}$')][string]$ExtensionId,
    [switch]$Uninstall,
    [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
$root = (Get-Item -LiteralPath (Split-Path -Parent $PSScriptRoot)).FullName
$name = 'com.autojobapply.assessment'
$folder = Join-Path $PSScriptRoot '.local'
$manifest = Join-Path $folder "$name.json"
$launcher = Join-Path $folder 'launch.cmd'
# Brave also searches the Chrome native host registry on Windows.
$key = "Software\Google\Chrome\NativeMessagingHosts\$name"
$registry = [Microsoft.Win32.Registry]::CurrentUser
$existing = $registry.OpenSubKey($key)
if ($existing) {
    $old = $existing.GetValue('')
    $existing.Close()
    if ($old -ne $manifest) { throw "A different installation is registered at $old" }
}
if ($Uninstall) {
    if ($existing -and !$CheckOnly) { $registry.DeleteSubKey($key) }
    return
}
if (!$ExtensionId) {
    # Chromium hashes the absolute unpacked extension path as UTF-16LE on Windows.
    $bytes = [Text.Encoding]::Unicode.GetBytes($root.Substring(0,1).ToUpperInvariant() + $root.Substring(1))
    $hash = [Security.Cryptography.SHA256]::Create().ComputeHash($bytes)
    $ExtensionId = -join ($hash[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
}
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if ([int](& $node -p "process.versions.node.split('.')[0]") -lt 22) { throw 'Install Node.js 22 or newer.' }
if ($node -match '[^\x20-\x7E]|[%!]') { throw 'Use an ASCII Node.js installation path without % or !.' }
$config = @{
    name = $name
    description = 'Auto Job Apply - ChatGPT page assessment'
    type = 'stdio'
    path = $launcher
    allowed_origins = @("chrome-extension://$ExtensionId/")
}
if (!$CheckOnly) {
    [IO.Directory]::CreateDirectory($folder) | Out-Null
    $cmd = "@echo off" + [Environment]::NewLine + ('"{0}" "%~dp0..\host.cjs"' -f $node) + [Environment]::NewLine
    [IO.File]::WriteAllText($launcher, $cmd, [Text.Encoding]::ASCII)
    [IO.File]::WriteAllText($manifest, ($config | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
    $entry = $registry.CreateSubKey($key)
    try { $entry.SetValue('', $manifest) } finally { $entry.Close() }
}
Write-Output "Extension ID: $ExtensionId"
Write-Output "Native host: $manifest"
