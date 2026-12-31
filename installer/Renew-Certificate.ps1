# Gets or renews the server's certificate through Tailscale. Setup runs it once, then a weekly task does.
# The server picks up a replaced certificate by itself within 12 hours.
param([string]$Root = (Split-Path $PSScriptRoot))
$ErrorActionPreference = 'Stop'
$certs = Join-Path $Root 'data\certs'
$stage = Join-Path $certs 'staging'
$log = Join-Path $Root 'data\certificate-renewal.log'

try {
    $match = [regex]::Match([IO.File]::ReadAllText((Join-Path $Root 'config.toml')), '(?m)^\s*stack_fqdn\s*=\s*"([a-z0-9.-]+)"')
    if (-not $match.Success) { throw 'config.toml has no stack_fqdn.' }
    New-Item -ItemType Directory -Force $stage | Out-Null
    $newCert = Join-Path $stage 'fullchain.pem'
    $newKey = Join-Path $stage 'privkey.pem'
    $ErrorActionPreference = 'Continue'
    $output = & "$env:ProgramFiles\Tailscale\tailscale.exe" cert --min-validity 720h --cert-file $newCert --key-file $newKey $match.Groups[1].Value 2>&1 | Out-String
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code -ne 0) { throw "tailscale cert failed ($code): $($output.Trim())" }
    $expires = (New-Object Security.Cryptography.X509Certificates.X509Certificate2 $newCert).NotAfter
    if ($expires -lt (Get-Date).AddDays(1)) { throw "The new certificate expires too soon: $expires" }

    $current = Join-Path $certs 'fullchain.pem'
    if ((Test-Path $current) -and (Get-FileHash $current).Hash -eq (Get-FileHash $newCert).Hash) {
        $message = 'OK, not due yet.'
    } else {
        Move-Item $newKey (Join-Path $certs 'privkey.pem') -Force
        Move-Item $newCert $current -Force
        $message = 'Renewed.'
    }
    $message = "$message Expires $($expires.ToString('yyyy-MM-dd'))"
    $result = 0
} catch {
    $message = "FAILED: $($_.Exception.Message)"
    $result = 1
} finally {
    Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
}
$message
try { "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $message" | Out-File $log -Append -Encoding utf8 } catch { }
exit $result
