# The only part that runs as administrator: installs WSL 2 and Docker Desktop if they're missing, and Tailscale for people who chose it.
# For everyone else it adds the server's name to Windows' hosts file, so that the dashboard opens on this PC.
# Setup.ps1 starts it through one Windows prompt. Exit codes: 0 done, 3010 done but a restart is needed, 1 failed.
param([Parameter(Mandatory)][string]$Report, [switch]$AcceptDockerTerms, [switch]$HasDocker, [switch]$InstallTailscale, [ValidatePattern('^(api-[a-z0-9.-]+)?$')][string]$ServerName, [switch]$Video)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$env:PSModulePath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules;$env:ProgramFiles\WindowsPowerShell\Modules"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'amd64' }
$work = Join-Path $env:SystemRoot "Temp\roborock-setup-$([guid]::NewGuid().ToString('N'))"
$restart = $false

function Say($text) { [IO.File]::AppendAllText($Report, "$text`r`n") }

# Installers come straight from their makers and only run if the maker's signature is valid.
function Get-Signed($url, $file, $publisher) {
    $path = Join-Path $work $file
    & "$env:SystemRoot\System32\curl.exe" --fail --location --silent --proto '=https' --proto-redir '=https' --retry 8 --retry-delay 3 --retry-all-errors --speed-limit 2000 --speed-time 45 --continue-at - --output $path $url
    if ($LASTEXITCODE -ne 0) { throw "The download of $file failed (curl $LASTEXITCODE). Check the internet connection and try again." }
    $signature = Get-AuthenticodeSignature $path
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch "(^|, )O=`"?$([regex]::Escape($publisher))") {
        throw "$file is not signed by $publisher, so it was not run."
    }
    $path
}
function Invoke-Installer($file, [string[]]$arguments, $name) {
    for ($try = 1; ; $try++) {
        Say "Installing $name"
        $process = Start-Process $file -ArgumentList $arguments -PassThru -WindowStyle Hidden
        $null = $process.Handle # keeps the exit code readable
        $process.WaitForExit()
        if ($process.ExitCode -ne 1618) { break }
        # Windows does one install at a time, and a new PC is often busy with its own updates.
        if ($try -ge 45) { throw 'Windows is still busy with another install. Let Windows Update finish, then run setup again.' }
        Say 'Waiting until Windows finishes another install'
        Start-Sleep -Seconds 20
    }
    if ($process.ExitCode -in 3010, 1641) { $script:restart = $true }
    elseif ($process.ExitCode -ne 0) { throw "The $name installer stopped with code $($process.ExitCode)." }
}

try {
    New-Item -ItemType Directory $work | Out-Null

    Say 'Turning on the Windows features Docker needs'
    foreach ($feature in 'VirtualMachinePlatform', 'Microsoft-Windows-Subsystem-Linux') {
        $state = (Get-WindowsOptionalFeature -Online -FeatureName $feature).State
        if (-not $state -and $feature -ne 'VirtualMachinePlatform') { continue } # a Windows that no longer has the old part doesn't need it
        if ($state -ne 'Enabled') {
            Enable-WindowsOptionalFeature -Online -FeatureName $feature -All -NoRestart -WarningAction SilentlyContinue | Out-Null
            $restart = $true
        }
    }

    if (-not (Test-Path "$env:ProgramFiles\WSL\wsl.exe")) {
        # The MSI, not "wsl --install": that download can stall for good.
        Say 'Downloading WSL 2 from Microsoft'
        $release = Invoke-RestMethod 'https://api.github.com/repos/microsoft/WSL/releases/latest' -UseBasicParsing
        $suffix = if ($arch -eq 'arm64') { 'arm64' } else { 'x64' }
        $asset = $release.assets | Where-Object { $_.name -like "wsl.*.$suffix.msi" } | Select-Object -First 1
        if (-not $asset) { throw 'Could not find the WSL installer in Microsoft''s latest release.' }
        $msi = Get-Signed $asset.browser_download_url 'wsl.msi' 'Microsoft Corporation'
        Invoke-Installer "$env:SystemRoot\System32\msiexec.exe" @('/i', "`"$msi`"", '/qn', '/norestart') 'WSL 2'
    }

    if ($InstallTailscale -and -not (Test-Path "$env:ProgramFiles\Tailscale\tailscale.exe")) {
        Say 'Downloading Tailscale'
        $msi = Get-Signed "https://pkgs.tailscale.com/stable/tailscale-setup-latest-$arch.msi" 'tailscale.msi' 'Tailscale Inc.'
        Invoke-Installer "$env:SystemRoot\System32\msiexec.exe" @('/i', "`"$msi`"", '/qn', '/norestart') 'Tailscale'
    }

    # HasDocker: Docker Desktop can also be installed for one person, in a folder that the administrator running this may not see.
    if (-not $HasDocker -and -not (Test-Path "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe")) {
        if (-not $AcceptDockerTerms) { throw 'Docker''s terms were not accepted.' }
        Say 'Downloading Docker Desktop (about 600 MB)'
        $exe = Get-Signed "https://desktop.docker.com/win/main/$arch/Docker%20Desktop%20Installer.exe" 'DockerDesktopInstaller.exe' 'Docker Inc'
        Invoke-Installer $exe @('install', '--quiet', '--accept-license', '--backend=wsl-2') 'Docker Desktop'
    }

    Say 'Letting your home network reach the server'
    $rules = @(, @('RoborockLocalServer', 'Roborock local server', 'TCP', @(555, 8881)))
    if ($Video) { # the last one is what Steps.ps1 looks for
        $rules += , @('RoborockLocalServer443', 'Roborock local server, short address', 'TCP', @(443))
        $rules += , @('RoborockLocalVideo', 'Roborock local server, live video', 'UDP', @('3478', '40160-40179'))
    }
    foreach ($rule in $rules) {
        if (Get-NetFirewallRule -Name $rule[0] -ErrorAction SilentlyContinue) { continue }
        New-NetFirewallRule -Name $rule[0] -DisplayName $rule[1] -Direction Inbound -Action Allow -Protocol $rule[2] -LocalPort $rule[3] -RemoteAddress LocalSubnet | Out-Null
    }
    if ($ServerName) {
        Say 'Letting this PC find the server by its name'
        $hosts = "$env:SystemRoot\System32\drivers\etc\hosts"
        foreach ($name in @($ServerName) + $(if ($Video) { $ServerName -replace '^api-' })) { # the vacuum's camera leaves out the api-
            $text = [IO.File]::ReadAllText($hosts)
            if ($text -match "(?m)^\s*127\.0\.0\.1\s+([^#\r\n]*\s)?$([regex]::Escape($name))(\s|$)") { continue }
            $newLine = if ($text -and -not $text.EndsWith("`n")) { "`r`n" } else { '' }
            try { [IO.File]::AppendAllText($hosts, "${newLine}127.0.0.1 $name # VacMITM, this PC runs it`r`n", [Text.Encoding]::ASCII) }
            catch { throw "Windows didn't let setup add the server's name to $hosts. A security program may protect that file. Add this line to it yourself: 127.0.0.1 $name" }
        }
    }
    $code = if ($restart) { 3010 } else { 0 }
} catch {
    Say "ERROR: $($_.Exception.Message)"
    $code = 1
} finally {
    # Setup asks for a restart while this key exists. Windows forgets a volatile key when it really restarts. Signing out doesn't count,
    # and neither does shutting down with fast startup: the new Windows features need the real thing.
    if ($restart) { [Microsoft.Win32.Registry]::LocalMachine.CreateSubKey('SOFTWARE\VacMITM-RestartNeeded', [Microsoft.Win32.RegistryKeyPermissionCheck]::Default, [Microsoft.Win32.RegistryOptions]::Volatile).Close() }
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}
exit $code
