param([switch]$CheckOnly, [switch]$CopyPairingKey)

$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $PSScriptRoot
$bridgePath = Join-Path $PSScriptRoot 'bridge.cjs'
$nodePath = (Get-Command node -ErrorAction Stop).Source
$codexPath = $env:LJTC_CODEX_EXE
if ($codexPath -and !(Test-Path -LiteralPath $codexPath -PathType Leaf)) {
    throw 'LJTC_CODEX_EXE points to a missing executable.'
}
if (!$codexPath) {
    $codexCommand = Get-Command codex -CommandType Application -ErrorAction SilentlyContinue
    if ($codexCommand) { $codexPath = $codexCommand.Source }
}
if (!$codexPath) {
    # Codex desktop bundles its executable without adding it to a normal terminal's PATH.
    $desktopRoots = @(
        (Join-Path $env:LOCALAPPDATA 'OpenAI\Codex\bin'),
        (Join-Path $env:USERPROFILE 'AppData\Local\OpenAI\Codex\bin')
    ) | Select-Object -Unique
    $bundled = foreach ($desktopRoot in $desktopRoots) {
        if (Test-Path -LiteralPath $desktopRoot) {
            Get-ChildItem -LiteralPath $desktopRoot -Filter codex.exe -Recurse -File -ErrorAction SilentlyContinue
        }
    }
    $latest = $bundled | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($latest) { $codexPath = $latest.FullName }
}
if (!$codexPath) {
    throw 'Codex executable not found. Install Codex desktop/CLI, or set LJTC_CODEX_EXE to its full executable path.'
}
if ($CheckOnly) {
    Write-Output "Node: $nodePath"
    Write-Output "Codex: $codexPath"
    return
}
# A separate visible terminal keeps the launch command and logs accessible.
$launchCommand = "Set-Location -LiteralPath '$($projectPath.Replace("'", "''"))'`n`$env:LJTC_CODEX_EXE = '$($codexPath.Replace("'", "''"))'`n& '$($nodePath.Replace("'", "''"))' '$($bridgePath.Replace("'", "''"))'"
if ($CopyPairingKey) {
    $serverPath = Join-Path $PSScriptRoot 'server.cjs'
    $pairingKey = & $nodePath $serverPath --pair
    if ($LASTEXITCODE -ne 0 -or !$pairingKey) {
        throw 'Could not get the Local MCP pairing key.'
    }
    Set-Clipboard -Value $pairingKey
    $launchCommand = "Write-Host 'Local MCP pairing key copied. Paste it into the extension and click Connect MCP.'`n$launchCommand"
}
$encodedCommand = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes("Write-Host 'node mcp/bridge.cjs'`n$launchCommand"))
Start-Process powershell.exe -ArgumentList '-NoExit', '-EncodedCommand', $encodedCommand
