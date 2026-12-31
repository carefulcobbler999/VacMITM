# Makes a zip for installing on another PC. Only what is listed here goes in. Your settings, logins, certificate and
# device data stay out of it, and so does anything else that is kept in this folder.
param([string]$Out = (Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'VacMITM-Installer.zip'))
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$include = @(
    'Install VacMITM.cmd', 'Check Router.cmd', 'installer', 'pairing'
    'Dockerfile', '.dockerignore', 'compose.yaml', 'compose.turn.yaml', 'config.example.toml'
    'pyproject.toml', 'requirements.txt', 'uv.lock', 'src', 'tests', 'map_page'
    'start_onboarding.py', 'start_onboarding_gui.py', 'onboarding_shared.py', 'ui.html', 'roborock_onboard.sh', 'mitm_redirect.py', 'patcher'
    'README.md', 'LICENSE', 'CONTRIBUTING.md', 'docs', 'mkdocs.yml', '.gitignore', '.gitattributes'
    'repository.yaml', 'roborock_local_server_addon', 'roborock_local_server_beta_addon'
)
$missing = $include | Where-Object { -not (Test-Path -LiteralPath (Join-Path $root $_)) }
if ($missing) { throw "Nothing was packed, because these are missing: $($missing -join ', ')" }
$files = $include | ForEach-Object { Get-ChildItem -LiteralPath (Join-Path $root $_) -Recurse -File -Force } | Where-Object {
    $relative = $_.FullName.Substring($root.Length + 1)
    $relative -notlike '*__pycache__*' -and $relative -notin 'installer\Router guide.html', 'installer\READ ME FIRST.txt' -and $_.Name -notlike '*.log' -and $_.Name -notlike '.env*'
}
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
if (Test-Path $Out) { Remove-Item $Out }
$zip = [IO.Compression.ZipFile]::Open($Out, 'Create')
try {
    # Next to the folder, so that it's the first thing someone sees in the zip. A text file also opens without extracting.
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$PSScriptRoot\READ ME FIRST.txt", 'READ ME FIRST.txt') | Out-Null
    foreach ($file in $files) { [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, 'VacMITM/' + $file.FullName.Substring($root.Length + 1).Replace('\', '/')) | Out-Null }
} finally { $zip.Dispose() }
"Wrote $Out ($(@($files).Count + 1) files)"
