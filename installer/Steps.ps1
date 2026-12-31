# The work behind the setup window. Loading this file changes nothing; Invoke-Setup does the install.
# Every step first checks whether it is already done, so running setup again is safe.
$Root = Split-Path $PSScriptRoot
$Tailscale = "$env:ProgramFiles\Tailscale\tailscale.exe"
# Setup installs Docker Desktop for everyone on the PC. Docker's own installer puts it in the second place, for one person.
$DockerDir = "$env:ProgramFiles\Docker\Docker", "$env:LOCALAPPDATA\Programs\DockerDesktop" | Where-Object { Test-Path "$_\Docker Desktop.exe" } | Select-Object -First 1
if (-not $DockerDir) { $DockerDir = "$env:ProgramFiles\Docker\Docker" }
$DockerBin = "$DockerDir\resources\bin"
$DockerApp = "$DockerDir\Docker Desktop.exe"
$Container = 'roborock-local-server'
$MapContainer = 'vacmitm-map'
$TaskName = 'Roborock certificate renewal'
$StateDir = Join-Path $env:LOCALAPPDATA 'RoborockSetup'
$PowerShellExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"

function Write-SetupLog($text) {
    New-Item -ItemType Directory -Force $StateDir | Out-Null
    [IO.File]::AppendAllText((Join-Path $StateDir 'setup.log'), "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $text`r`n")
}

# Runs a console program without a window. Returns its exit code and output instead of throwing.
function Invoke-Tool($file, [string[]]$arguments, [int]$timeoutSeconds = 60) {
    $info = New-Object Diagnostics.ProcessStartInfo $file
    $info.Arguments = ($arguments | ForEach-Object { if ($_ -match '[\s"]') { '"' + $_.Replace('"', '\"') + '"' } else { $_ } }) -join ' '
    $info.WorkingDirectory = $Root
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = $info.StandardErrorEncoding = [Text.Encoding]::UTF8
    $process = [Diagnostics.Process]::Start($info)
    $out = $process.StandardOutput.ReadToEndAsync()
    $err = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit($timeoutSeconds * 1000)) {
        try { $process.Kill() } catch { }
        return [pscustomobject]@{ Code = -1; Out = ''; Err = "Timed out after $timeoutSeconds seconds." }
    }
    [pscustomobject]@{ Code = $process.ExitCode; Out = $out.Result; Err = $err.Result }
}

# Same format as hash_password in configure.py.
function Get-PasswordHash([string]$text, [int]$iterations = 600000) {
    $salt = New-Object byte[] 16
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($salt)
    $random.Dispose()
    $derive = New-Object Security.Cryptography.Rfc2898DeriveBytes ([Text.Encoding]::UTF8.GetBytes($text)), $salt, $iterations, ([Security.Cryptography.HashAlgorithmName]::SHA256)
    try { "pbkdf2_sha256`$$iterations`$$(ConvertTo-Base64Url $salt)`$$(ConvertTo-Base64Url $derive.GetBytes(32))" } finally { $derive.Dispose() }
}
function ConvertTo-Base64Url([byte[]]$bytes) { [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_') }
function New-Secret {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    $random.Dispose()
    ConvertTo-Base64Url $bytes
}

# How the server gets its name and its certificate: Tailscale, DuckDNS, dynv6 (for live video), Domain (the owner's own, with DNS at
# Cloudflare) or Files (certificate files the owner already has). The first page asks, and after that config.toml says which one it is.
function Get-SetupWay {
    $file = Join-Path $Root 'config.toml'
    if (-not (Test-Path $file -PathType Leaf)) { return '' }
    switch ([regex]::Match([IO.File]::ReadAllText($file), '(?m)^\s*mode\s*=\s*"(cloudflare_acme|duckdns_acme|dynv6_acme|provided)"').Groups[1].Value) {
        'duckdns_acme' { 'DuckDNS' }
        'dynv6_acme' { 'dynv6' }
        'cloudflare_acme' { 'Domain' }
        default { if ((Get-ConfigName) -like '*.ts.net') { 'Tailscale' } else { 'Files' } }
    }
}
$EmailPattern = '^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$'
# Vacuums accept at most 32 characters for "name:port/", and they leave out the "api-" at the start. For live video it's only 15,
# so then the server uses port 443, which nobody has to write down. Everything else about live video is in docs/camera.md.
function Test-NameFits([string]$name, [bool]$video) { if ($video) { "$($name -replace '^api-')/".Length -le 15 } else { "$($name -replace '^api-'):555/".Length -le 32 } }
$VideoPorts = '40160-40179' # Windows hands out the usual 49160-49179 to other programs
function Get-ConfigValue([string]$pattern) {
    $file = Join-Path $Root 'config.toml'
    if (Test-Path $file -PathType Leaf) { [regex]::Match([IO.File]::ReadAllText($file), $pattern).Groups[1].Value }
}
# Who makes the certificate of a server that already has settings: letsencrypt, zerossl or actalis.
function Get-ConfigMaker { $maker = Get-ConfigValue '(?m)^\s*acme_server\s*=\s*"([a-z]+)"'; if ($maker) { $maker } else { 'zerossl' } }
function Test-VideoOn { [bool](Get-ConfigValue '(?m)^\[turn\]\s*\n\s*mode\s*=\s*"(provided)"') }
function Get-ServerPort { $port = Get-ConfigValue '(?m)^\s*https_port\s*=\s*([0-9]+)'; if ($port) { [int]$port } else { 555 } }
function Get-ServerAddress([string]$name) { $port = Get-ServerPort; "https://$name$(if ($port -ne 443) { ":$port" })/admin" }
# The names other devices look for: the server's own, and for live video also the one without "api-".
function Get-ServerNames([string]$name, [bool]$video) { $name; if ($video) { $name -replace '^api-' } }

# Asks a website something. Code is 0 when it didn't answer at all. The address can hold a token, so it never goes into the log.
function Invoke-Service([string]$method, [string]$url, [string]$token, $body) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ask = @{ Method = $method; Uri = $url; UseBasicParsing = $true; TimeoutSec = 20 }
    if ($token) { $ask.Headers = @{ Authorization = "Bearer $token" } }
    if ($body) { $ask.Body = $body | ConvertTo-Json; $ask.ContentType = 'application/json' }
    try {
        $answer = Invoke-WebRequest @ask
        [pscustomobject]@{ Code = [int]$answer.StatusCode; Text = [Text.Encoding]::UTF8.GetString($answer.RawContentStream.ToArray()) }
    } catch {
        [pscustomobject]@{ Code = $(if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }); Text = '' }
    }
}

# Tries the token by clearing the name's text record. That's the record a certificate needs, and nothing else changes.
function Test-DuckToken([string]$name, [string]$token) {
    $own = $name -replace '\.duckdns\.org$'
    $answer = Invoke-Service 'GET' "https://www.duckdns.org/update?domains=$own&token=$([uri]::EscapeDataString($token))&txt=vacmitm&clear=true"
    if ($answer.Text.Trim() -eq 'OK') { return }
    if ($answer.Text.Trim() -eq 'KO') { return "DuckDNS says no. Check that $own is in your list on duckdns.org, and copy the token again." }
    'DuckDNS didn''t answer. Check the internet connection and try again.'
}

# Tries the token by adding a text record and removing it again, and first adds the name to the account if it isn't there yet.
function Test-Dynv6Token([string]$zone, [string]$token) {
    $api = 'https://dynv6.com/api/v2/zones'
    $answer = Invoke-Service 'GET' $api $token
    # It can take minutes to refuse a wrong token, but without one it answers at once.
    if ($answer.Code -eq 0 -and (Invoke-Service 'GET' $api).Code -eq 401) { return 'dynv6 is online, but it didn''t answer for this token. Copy the token again. It''s the HTTP token on the page Keys.' }
    if ($answer.Code -eq 0 -or $answer.Code -ge 500) { return 'dynv6 didn''t answer. Check the internet connection and try again.' }
    if ($answer.Code -ne 200) { return 'dynv6 doesn''t accept this token. Copy it again. It''s the HTTP token on the page Keys.' }
    $own = $answer.Text | ConvertFrom-Json | ForEach-Object { $_ } | Where-Object { $_.name -eq $zone } | Select-Object -First 1
    if (-not $own) {
        $answer = Invoke-Service 'POST' $api $token @{ name = $zone }
        if ($answer.Code -notin 200, 201) { return "dynv6 didn't give you $zone. Someone else may have it already, so try other letters. You can also add it on dynv6.com yourself and then choose Next here." }
        $own = $answer.Text | ConvertFrom-Json
    }
    $answer = Invoke-Service 'POST' "$api/$($own.id)/records" $token @{ type = 'TXT'; name = '_vacmitm-check'; data = 'VacMITM setup' }
    if ($answer.Code -notin 200, 201) { return "This token can't change $zone. On the page Keys at dynv6.com, make an HTTP token that can change all your names." }
    $null = Invoke-Service 'DELETE' "$api/$($own.id)/records/$(($answer.Text | ConvertFrom-Json).id)" $token
}

# Tries the token by adding a text record and removing it again. Returns the problem, or the domain it found at Cloudflare.
function Test-CloudflareToken([string]$name, [string]$token) {
    $api = 'https://api.cloudflare.com/client/v4/zones'
    $labels = $name.Split('.')
    $zone = $null
    for ($i = 0; $i -le $labels.Count - 2 -and -not $zone; $i++) {
        $answer = Invoke-Service 'GET' "${api}?name=$($labels[$i..($labels.Count - 1)] -join '.')" $token
        if ($answer.Code -eq 0 -or $answer.Code -ge 500) { return @{ Problem = 'Cloudflare didn''t answer. Check the internet connection and try again.' } }
        if ($answer.Code -ne 200) { return @{ Problem = 'Cloudflare doesn''t accept this token. Copy it again, or make a new one.' } }
        $zone = @(($answer.Text | ConvertFrom-Json).result)[0]
    }
    if (-not $zone) { return @{ Problem = "This token can't find the domain of $name at Cloudflare. Check the name, and check that the token is for that domain." } }
    $answer = Invoke-Service 'POST' "$api/$($zone.id)/dns_records" $token @{ type = 'TXT'; name = "_vacmitm-check.$name"; content = '"VacMITM setup"'; ttl = 120 }
    if ($answer.Code -ne 200) { return @{ Problem = "This token can't change the DNS of $($zone.name). Make one from the template Edit zone DNS." } }
    $null = Invoke-Service 'DELETE' "$api/$($zone.id)/dns_records/$(($answer.Text | ConvertFrom-Json).result.id)" $token
    @{ Zone = [string]$zone.name }
}

# Returns what is wrong with someone's own certificate files, or nothing. Whether the two belong together is checked later, by the server.
function Test-CertificateFiles([string]$name, [string]$certificate, [string]$key, [bool]$video) {
    if (-not $certificate -or -not (Test-Path -LiteralPath $certificate -PathType Leaf)) { return 'Choose the certificate file.' }
    if (-not $key -or -not (Test-Path -LiteralPath $key -PathType Leaf)) { return 'Choose the private key file.' }
    $count = [regex]::Matches([IO.File]::ReadAllText($certificate), '-----BEGIN CERTIFICATE-----').Count
    if (-not $count) { return 'That isn''t a certificate file this can use. It has to be a PEM file, often called fullchain.pem.' }
    if ($count -lt 2) { return 'That file only holds your own certificate. Choose the one with the full chain, often called fullchain.pem.' }
    $secret = [IO.File]::ReadAllText($key)
    if ($secret -notmatch '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----') { return 'That isn''t a private key file this can use. It''s often called privkey.pem.' }
    if ($secret -match 'ENCRYPTED') { return 'That private key has a password. Save it without one first, because the server can''t type it.' }
    try { $read = New-Object Security.Cryptography.X509Certificates.X509Certificate2 $certificate } catch { return 'Windows can''t read that certificate file.' }
    if ($read.NotAfter -lt (Get-Date)) { return "That certificate ended on $($read.NotAfter.ToString('yyyy-MM-dd'))." }
    $names = @($read.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.17' } | ForEach-Object { [regex]::Matches($_.Format($false), '[=:]([^\s,=:]+)') } | ForEach-Object { $_.Groups[1].Value })
    foreach ($wanted in Get-ServerNames $name $video) {
        if ($names -notcontains $wanted -and $names -notcontains ($wanted -replace '^[^.]+', '*')) { return "That certificate isn't for $wanted. It's for $($names -join ', ').$(if ($wanted -ne $name) { ' Live video needs that name too.' })" }
    }
}

# Checks the page that belongs to a way, and fills in what it finds out. Returns what is wrong, or nothing.
# With settings saved already, empty fields mean "keep what I have".
function Test-WayAnswers($answers) {
    $saved = [bool](Get-ConfigName)
    if ($answers.Way -eq 'Tailscale') { return }
    if (-not $saved) {
        $answers.Name = $answers.Name.Trim().ToLowerInvariant()
        if ($answers.Way -eq 'DuckDNS') { $answers.Name = ($answers.Name -replace '\.duckdns\.org$') + '.duckdns.org' }
        if ($answers.Way -eq 'dynv6') {
            if ($answers.Name -notmatch '^[a-z0-9]{2,4}$') { return 'Use 2 to 4 letters or digits for the name. The vacuum''s camera can''t find longer ones.' }
            $answers.Name = "api-r.$($answers.Name)$($answers.Ending)"
        }
        if (-not $answers.Name -or $answers.Name -eq '.duckdns.org') { return 'Type the name first.' }
        if ($answers.Name -notlike 'api-*') { return 'The name has to start with api-, because vacuums only look for names like that.' }
        if ($answers.Name -notmatch '^api-[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') { return 'That name can''t work. Use only letters, digits and hyphens, with dots between the parts.' }
        if ($answers.Way -eq 'DuckDNS' -and $answers.Name.Split('.').Count -ne 3) { return 'Type only the name you added at DuckDNS, without any dots.' }
        if ($answers.Video -and -not (Test-NameFits $answers.Name $true)) { return 'That name is too long for live video. Use at most 14 characters after api-, or untick live video.' }
        if (-not (Test-NameFits $answers.Name)) { return $(if ($answers.Way -eq 'DuckDNS') { 'That name is too long for a vacuum. Use at most 19 characters.' } else { 'That name is too long for a vacuum. Use at most 27 characters after api-.' }) }
    }
    if ($answers.Way -eq 'Files') {
        if ($saved -and -not $answers.Certificate -and -not $answers.Key) { return }
        return Test-CertificateFiles $answers.Name $answers.Certificate $answers.Key $(if ($saved) { Test-VideoOn } else { [bool]$answers.Video })
    }
    if ($answers.Maker -ne 'letsencrypt' -and $answers.Mail -notmatch $EmailPattern -and -not ($saved -and (Get-ConfigValue '(?m)^\s*email\s*=\s*"([^"]+)"'))) { return 'Type your email address. ZeroSSL and Actalis don''t give a certificate without one.' }
    if ($answers.Kid -and $(if ($saved) { Test-VideoOn } else { $answers.Video })) { return "Live video can't use a certificate from Actalis, because that one is for a single name. Leave its two codes empty$(if (-not $saved) { ', or untick live video' })." }
    if ([bool]$answers.Kid -ne [bool]$answers.Hmac) { return 'Actalis gives you two codes. Type both, or leave both empty.' }
    if ($answers.Maker -eq 'actalis' -and -not $answers.Kid -and (Get-ConfigMaker) -ne 'actalis') { return 'Type the two codes from Actalis, or choose another maker.' }
    if ("$($answers.Kid)$($answers.Hmac)" -match '[^A-Za-z0-9_+/=-]') { return 'The Actalis codes can''t have spaces or other signs in them. Copy them again.' }
    if (-not $answers.Token) { return $(if (-not $saved) { 'Type the token.' }) }
    if ($answers.Token -match '\s') { return 'The token can''t have spaces in it. Copy it again.' }
    if ($answers.Way -eq 'DuckDNS') { return Test-DuckToken $answers.Name $answers.Token }
    if ($answers.Way -eq 'dynv6') { return Test-Dynv6Token ($(if ($saved) { Get-ConfigName } else { $answers.Name }) -replace '^api-r\.') $answers.Token }
    $found = Test-CloudflareToken $answers.Name $answers.Token
    $answers.Zone = $found.Zone
    if ($found.Problem) { return $found.Problem }
    if ($answers.Video -and -not ".$($answers.Name -replace '^api-')".EndsWith(".$($found.Zone)")) { return "For live video, put the name in front of your domain, such as api-r.$($found.Zone)." }
}

# Returns what is wrong with the form, or nothing.
function Test-Answers($answers) {
    if ($answers.Password.Length -lt 8) { return 'Use at least 8 characters for the dashboard password.' }
    if ($answers.Password -ne $answers.Password.Trim()) { return 'The password can''t start or end with a space.' }
    if ($answers.Email -notmatch $EmailPattern) { return 'The app sign-in name has to look like an email address. It can be made up.' }
    if ($answers.Pin -notmatch '^[0-9]{6}$') { return 'The PIN has to be exactly 6 digits.' }
    if (-not $answers.DockerTerms) { return 'Docker Desktop can only be installed if you accept Docker''s terms.' }
}

# The file configure.py writes for an embedded broker. The [tls] part follows from the way; Actalis is for older vacuums.
function New-ConfigText([string]$name, [string]$email, [string]$passwordHash, [string]$pinHash, [string]$secret, $answers = @{}) {
    $mode = switch ($answers.Way) { 'DuckDNS' { 'duckdns_acme' } 'dynv6' { 'dynv6_acme' } 'Domain' { 'cloudflare_acme' } default { 'provided' } }
    $cloudflare = if ($mode -eq 'cloudflare_acme') { '/run/secrets/cloudflare_token' }
    $token = if ($mode -in 'duckdns_acme', 'dynv6_acme') { $service = $mode -replace '_acme'; "`n${service}_token_file = `"/run/secrets/${service}_token`"" }
    $video = if ($answers.Video) { "`n[turn]`nmode = `"provided`"`nhost = `"`"`nport = 3478`nusername = `"vacmitm`"`npassword = `"$(New-Secret)`"`nrealm = `"$name`"`nttl = 86400`n" }
    @"
[network]
stack_fqdn = "$name"
bind_host = "0.0.0.0"
https_port = $(if ($answers.Video) { 443 } else { 555 })
mqtt_tls_port = 8881
region = "us"

[broker]
mode = "embedded"
host = "127.0.0.1"
port = 18830
mosquitto_binary = "mosquitto"
enable_topic_bridge = true

[storage]
data_dir = "/data"

[tls]
mode = "$mode"
base_domain = "$($answers.Zone)"
email = "$($answers.Mail)"
cloudflare_token_file = "$cloudflare"$token
renew_days_before = 30
renew_check_seconds = 43200
acme_server = "$(if ($answers.Maker -in 'letsencrypt', 'zerossl') { $answers.Maker } else { 'zerossl' })"
acme_eab_kid = ""
acme_eab_hmac_key = ""
acme_eab_kid_file = ""
acme_eab_hmac_key_file = ""
cert_file = "/data/certs/fullchain.pem"
key_file = "/data/certs/privkey.pem"

[admin]
password_hash = "$passwordHash"
session_secret = "$secret"
session_ttl_seconds = 86400
protocol_auth_enabled = true
new_connections_enabled = true
protocol_login_email = "$email"
protocol_login_pin_hash = "$pinHash"
$video
"@.Replace("`r`n", "`n")
}

# The server reads tokens and codes from files of their own, so that config.toml can be shown to someone without giving them away.
function Save-Secret([string]$file, [string]$value) { [IO.File]::WriteAllText((Join-Path $Root "secrets\$file"), $value) }
# Writes down what a way needs besides config.toml's text. Empty answers leave what's there.
function Save-WayAnswers($answers) {
    if ($answers.Token) { Save-Secret $(switch ($answers.Way) { 'DuckDNS' { 'duckdns_token' } 'dynv6' { 'dynv6_token' } default { 'cloudflare_token' } }) $answers.Token }
    $lines = @{}
    if ($answers.Kid) {
        Save-Secret 'acme_eab_kid' $answers.Kid
        Save-Secret 'acme_eab_hmac_key' $answers.Hmac
        $lines = @{ acme_server = 'actalis'; acme_eab_kid_file = '/run/secrets/acme_eab_kid'; acme_eab_hmac_key_file = '/run/secrets/acme_eab_hmac_key' }
    } elseif ($answers.Maker -and $answers.Maker -ne (Get-ConfigMaker)) {
        # The server gives the codes to whichever maker is chosen, so they go away with Actalis.
        $lines = @{ acme_server = $answers.Maker; acme_eab_kid_file = ''; acme_eab_hmac_key_file = '' }
    }
    if ($answers.Mail -and -not (Get-ConfigValue '(?m)^\s*email\s*=\s*"([^"]+)"')) { $lines.email = $answers.Mail }
    if ($lines.Count) {
        $file = Join-Path $Root 'config.toml'
        $text = [IO.File]::ReadAllText($file)
        foreach ($line in $lines.GetEnumerator()) {
            $text = [regex]::Replace($text, "(?m)^$($line.Key) = `"[^`"]*`"", "$($line.Key) = `"$($line.Value)`"")
        }
        [IO.File]::WriteAllText($file, $text, (New-Object Text.UTF8Encoding $false))
    }
    if ($answers.Certificate) {
        Copy-Item -LiteralPath $answers.Key (Join-Path $Root 'data\certs\privkey.pem') -Force
        Copy-Item -LiteralPath $answers.Certificate (Join-Path $Root 'data\certs\fullchain.pem') -Force
    }
}

# For live video, Docker has to open more ports, and the vacuum has to know this PC's address. Returns whether that address changed.
function Save-VideoParts {
    if (-not (Test-VideoOn)) { return $false }
    $lan = Get-LanAddress
    if (-not $lan) { throw 'This PC has no connection to your home network, and live video needs its address there. Connect it, then run setup again.' }
    [IO.File]::WriteAllText((Join-Path $Root '.env'), "# Written by setup, for live video.`nCOMPOSE_PATH_SEPARATOR=;`nCOMPOSE_FILE=compose.yaml;compose.turn.yaml`nROBOROCK_SERVER_HTTPS_PORT=443`nROBOROCK_SERVER_TURN_RELAY_PORTS=$VideoPorts`n")
    $file = Join-Path $Root 'config.toml'
    $text = [IO.File]::ReadAllText($file)
    $new = [regex]::Replace($text, '(?m)(^\[turn\][^\[]*?^host = ")[^"]*"', "`${1}$lan`"")
    if ($new -eq $text) { return $false }
    [IO.File]::WriteAllText($file, $new, (New-Object Text.UTF8Encoding $false))
    $true
}

function Get-ConfigName { Get-ConfigValue '(?m)^\s*stack_fqdn\s*=\s*"([^"]+)"' }
# The server keeps running from this folder, so it has to be one that stays, and that nothing uploads. Returns what is wrong with it, or nothing.
# After how many minutes Windows puts this PC to sleep while it's plugged in, or 0 for never. The words powercfg prints depend on the
# language, but the last two numbers are always the ones for plugged in and for battery, in seconds.
function Get-SleepMinutes {
    try { $values = [regex]::Matches((Invoke-Tool "$env:SystemRoot\System32\powercfg.exe" @('/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE') 15).Out, '0x([0-9a-fA-F]{8})') } catch { return 0 }
    if ($values.Count -lt 2) { return 0 }
    [int][Math]::Ceiling([Convert]::ToInt64($values[$values.Count - 2].Groups[1].Value, 16) / 60)
}
function Get-FolderProblem {
    $here = "$($Root.TrimEnd('\'))\"
    $move = "Move the VacMITM folder somewhere else first, for example to $env:SystemDrive\VacMITM. Then open Install VacMITM there."
    foreach ($cloud in $env:OneDrive, $env:OneDriveConsumer, $env:OneDriveCommercial) {
        if ($cloud -and $here.StartsWith("$($cloud.TrimEnd('\'))\", 'OrdinalIgnoreCase')) { return "This folder is in OneDrive, which would upload your server's passwords and the maps of your home. $move" }
    }
    if ($env:TEMP -and $here.StartsWith("$($env:TEMP.TrimEnd('\'))\", 'OrdinalIgnoreCase')) { return "This folder is a temporary one, and Windows empties it sooner or later. $move" }
}
function Get-TailscaleStatus {
    if (-not (Test-Path $Tailscale)) { return }
    $result = Invoke-Tool $Tailscale @('status', '--json') 20
    try { $result.Out | ConvertFrom-Json } catch { }
}
function Get-TailscaleName($status) { if ($status -and $status.Self) { ([string]$status.Self.DNSName).TrimEnd('.').ToLowerInvariant() } }
# Tailscale's names open on this PC by themselves. The others only do once the router knows them, and the guide that explains
# the router is on the server's own page. So System.ps1 writes them in Windows' hosts file.
function Test-HostsName([string]$name) {
    [IO.File]::ReadAllText("$env:SystemRoot\System32\drivers\etc\hosts") -match "(?m)^\s*127\.0\.0\.1\s+([^#\r\n]*\s)?$([regex]::Escape($name))(\s|$)"
}
function Test-WindowsParts([string]$way) {
    $features = @(Get-CimInstance Win32_OptionalFeature -Filter "Name='VirtualMachinePlatform' OR Name='Microsoft-Windows-Subsystem-Linux'")
    $features.Name -contains 'VirtualMachinePlatform' -and -not @($features | Where-Object InstallState -ne 1).Count -and (Test-Path "$env:ProgramFiles\WSL\wsl.exe") -and (Test-Path $DockerApp) -and ($way -ne 'Tailscale' -or (Test-Path $Tailscale))
}
# Whether other devices at home get through Windows' firewall to the server: with setup's own rule, or the one Docker's installer makes.
function Test-Firewall([bool]$video) {
    if (Get-NetFirewallRule -Name $(if ($video) { 'RoborockLocalVideo' } else { 'RoborockLocalServer' }) -ErrorAction SilentlyContinue) { return $true }
    [bool]@(Get-NetFirewallRule -DisplayName 'Docker Desktop Backend' -ErrorAction SilentlyContinue | Where-Object { "$($_.Enabled) $($_.Direction) $($_.Action)" -eq 'True Inbound Allow' }).Count
}
function Test-DockerReady {
    if (-not (Test-Path "$DockerBin\docker.exe")) { return $false }
    (Invoke-Tool "$DockerBin\docker.exe" @('info', '--format', '{{.OSType}}') 30).Out.Trim() -eq 'linux'
}
# Two copies of VacMITM can't run on one PC. Returns the folder of the one that's already there, if it isn't this one.
function Get-OtherServer {
    $folder = (Invoke-Tool "$DockerBin\docker.exe" @('inspect', '--format', '{{index .Config.Labels "com.docker.compose.project.working_dir"}}', $Container) 30).Out.Trim().TrimEnd('\')
    if ($folder -and $folder -ne $Root.TrimEnd('\')) { $folder }
}
function Get-ServerHealth { (Invoke-Tool "$DockerBin\docker.exe" @('inspect', '--format', '{{.State.Health.Status}}', $Container) 30).Out.Trim() }
function Test-DashboardOpens($name) {
    try { (Invoke-WebRequest (Get-ServerAddress $name) -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200 } catch { $false }
}
# The program on this PC that already uses a port, or nothing. Docker itself doesn't count.
function Get-PortUser([int]$port) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique |
        ForEach-Object { (Get-Process -Id $_ -ErrorAction SilentlyContinue).ProcessName } | Where-Object { $_ -and $_ -notmatch '^(com\.docker|wslrelay|vpnkit)' } | Select-Object -First 1
}
# Asks the server what the vacuum's camera asks it, and then the relay that carries the video. Its question is an empty STUN request.
function Test-VideoReady([string]$name) {
    if ((Invoke-Service 'POST' "https://$($name -replace '^api-')/iot.roborock.com/fwapi/createca").Text -notlike '*turn:*') { return $false }
    $client = New-Object Net.Sockets.UdpClient
    try {
        $client.Client.ReceiveTimeout = 3000
        $client.Connect('127.0.0.1', 3478)
        $null = $client.Send([byte[]](0, 1, 0, 0, 0x21, 0x12, 0xA4, 0x42, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12), 20)
        $from = New-Object Net.IPEndPoint ([Net.IPAddress]::Any, 0)
        $reply = $client.Receive([ref]$from)
        $reply[0] -eq 1 -and $reply[1] -eq 1
    } catch { $false } finally { $client.Close() }
}
function Get-LanAddress {
    Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1 | ForEach-Object { @($_.IPv4Address)[0].IPAddress }
}
# The DNS server the router hands out: the router itself, or a helper such as Pi-hole.
function Get-NetworkDns {
    $network = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1
    if (-not $network) { return }
    $given = (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\$($network.NetAdapter.InterfaceGuid)" -ErrorAction SilentlyContinue).DhcpNameServer
    if ($given) { ($given -split '\s+')[0] } else { @($network.IPv4DefaultGateway)[0].NextHop }
}

# Asks the router itself for a name. Windows' own lookup won't do: Tailscale answers its names before the router sees them.
function Resolve-ThroughRouter([string]$name, [string]$router) {
    $query = [Collections.Generic.List[byte]]::new()
    $query.AddRange([byte[]](0x52, 0x42, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0))
    foreach ($label in $name.Split('.')) { $query.Add([byte]$label.Length); $query.AddRange([Text.Encoding]::ASCII.GetBytes($label)) }
    $query.AddRange([byte[]](0, 0, 1, 0, 1))
    $client = New-Object Net.Sockets.UdpClient
    try {
        $client.Client.ReceiveTimeout = 3000
        $client.Connect($router, 53)
        $null = $client.Send($query.ToArray(), $query.Count)
        $from = New-Object Net.IPEndPoint ([Net.IPAddress]::Any, 0)
        $reply = $client.Receive([ref]$from)
        $at = $query.Count
        for ($left = 256 * $reply[6] + $reply[7]; $left -gt 0; $left--) {
            while ($reply[$at] -ne 0 -and $reply[$at] -lt 192) { $at += $reply[$at] + 1 }
            $at += $(if ($reply[$at] -ge 192) { 2 } else { 1 })
            $type = 256 * $reply[$at] + $reply[$at + 1]
            $length = 256 * $reply[$at + 8] + $reply[$at + 9]
            if ($type -eq 1) { $reply[($at + 10)..($at + 13)] -join '.' }
            $at += 10 + $length
        }
    } catch { } finally { $client.Close() }
}

# True when the server answers at this address with a certificate Windows trusts for its name.
function Test-SecurePort([string]$address, [string]$name, [int]$port) {
    $client = New-Object Net.Sockets.TcpClient
    try {
        if (-not $client.ConnectAsync($address, $port).Wait(4000)) { return $false }
        $client.ReceiveTimeout = $client.SendTimeout = 5000
        $secure = New-Object Net.Security.SslStream $client.GetStream()
        $secure.AuthenticateAsClient($name, $null, [Security.Authentication.SslProtocols]::Tls12, $false)
        $true
    } catch { $false } finally { $client.Close() }
}

# What this PC can tell about the router. It can't see the vacuum's internet block.
function Get-RouterCheck {
    $name = Get-ConfigName
    $lan = Get-LanAddress
    $dns = Get-NetworkDns
    if (-not $name -or -not $lan -or -not $dns) { return [pscustomobject]@{ Ok = $false; Text = 'This PC has no server settings or no network connection yet.' } }
    foreach ($asked in Get-ServerNames $name (Test-VideoOn)) {
        $called = if ($asked -eq $name) { "the server's name" } else { "the name for live video, $asked," }
        $answer = @(Resolve-ThroughRouter $asked $dns)
        $text = if ($answer -contains $lan) { "Your network sends $called to this PC ($lan)." }
            elseif ($answer) { "Your network sends $called to $($answer -join ', '), but this PC is $lan. Correct the DNS entry." }
            else { "Your network doesn't know $($called.TrimEnd(',')) yet. Add the DNS entry." }
        [pscustomobject]@{ Ok = $answer -contains $lan; Text = $text }
    }
    $ports = (Test-SecurePort $lan $name (Get-ServerPort)) -and (Test-SecurePort $lan $name 8881)
    [pscustomobject]@{ Ok = $ports; Text = $(if ($ports) { 'The server answers on both ports with a trusted certificate.' } else { "The server doesn't answer at $lan. Check that Docker Desktop is running." }) }
}
function Test-RestartPending { Test-Path 'HKLM:\SOFTWARE\VacMITM-RestartNeeded' } # System.ps1 makes this key, and a restart removes it

# What an install would still have to do on this PC. Reads only.
function Get-SetupCheck {
    $name = Get-ConfigName
    $way = Get-SetupWay
    $docker = Test-DockerReady
    $check = [ordered]@{
        'Windows parts installed' = Test-WindowsParts $way
        'Restart not needed'      = -not (Test-RestartPending)
    }
    if ($way -eq 'Tailscale') {
        $status = Get-TailscaleStatus
        $check['Tailscale signed in'] = [bool]($status -and $status.BackendState -eq 'Running')
        $check['Name and HTTPS ready'] = [bool]($status -and (Get-TailscaleName $status) -like 'api-*' -and @($status.CertDomains) -contains (Get-TailscaleName $status))
    } elseif ($way) { $check['Name known on this PC'] = -not @(Get-ServerNames $name (Test-VideoOn) | Where-Object { -not (Test-HostsName $_) }).Count }
    $check['Settings saved'] = [bool]$name
    $check['Certificate in place'] = Test-Path (Join-Path $Root 'data\certs\fullchain.pem')
    $check['Docker running'] = $docker
    $check['Server healthy'] = $docker -and (Get-ServerHealth) -eq 'healthy'
    if ($way -eq 'Tailscale') { $check['Renewal task'] = Test-RenewalTask }
    $check['Dashboard opens'] = [bool]$name -and (Test-DashboardOpens $name)
    if (Test-VideoOn) { $check['Live video answers'] = Test-VideoReady $name }
    $check
}

# The steps the window lists, in order. With Tailscale, Windows gets the certificate. In the other ways the server does, so it's built first.
function Get-StepNames([string]$way) {
    if ($way -eq 'Tailscale') {
        return [ordered]@{ check = 'Check this PC'; install = 'Install Docker, WSL and Tailscale'; signin = 'Sign in to Tailscale'; name = 'Turn on HTTPS and save settings'; certificate = 'Get the certificate'; restart = 'Restart Windows'; docker = 'Start Docker'; start = 'Build and start the server'; keep = 'Keep it running' }
    }
    [ordered]@{ check = 'Check this PC'; install = 'Install Docker and WSL'; name = 'Save your settings'; restart = 'Restart Windows'; docker = 'Start Docker'; build = 'Build the server'; certificate = $(if ($way -eq 'Files') { 'Check the certificate' } else { 'Get the certificate' }); start = 'Start the server'; keep = 'Keep it running' }
}

# $ui is a synchronized hashtable the window reads: Step, Status, Link, LinkText, Done, Error, Restart, Other, Cancel.
function Invoke-Setup($ui, $answers) {
    $way = if (Get-ConfigName) { Get-SetupWay } else { $answers.Way }
    $order = @((Get-StepNames $way).Keys)
    function Step($step, $text) {
        if ($ui.Cancel) { throw 'Setup was closed.' }
        $ui.Link = ''; $ui.Status = $text; $ui.Step = [array]::IndexOf($order, $step)
        Write-SetupLog $text
    }
    function Wait-Until([scriptblock]$ready, [int]$seconds, $failure) {
        $until = (Get-Date).AddSeconds($seconds)
        while (-not (& $ready)) {
            if ($ui.Cancel) { throw 'Setup was closed.' }
            if ((Get-Date) -gt $until) { throw $failure }
            Start-Sleep -Seconds 2
        }
    }
    # A folder without settings is an old place of this one, or was cleared out, so nothing is lost there.
    function Test-Taken($folder) {
        if (-not $folder -or $answers.Replace -or -not (Test-Path -LiteralPath (Join-Path $folder 'config.toml'))) { return $false }
        Write-SetupLog "Another server is in $folder"
        $ui.Status = 'Only one can run at a time.'
        $ui.Other = $folder
        $true
    }
    try {
        Step 'check' 'Checking this PC'
        if (-not $way) { throw 'The settings are missing. Run setup again and choose how your server gets its name.' }
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        if ([Environment]::OSVersion.Version.Build -lt 19045 -or -not [Environment]::Is64BitOperatingSystem) { throw 'This needs 64-bit Windows 11, or Windows 10 version 22H2.' }
        $name = if (Get-ConfigName) { Get-ConfigName } else { $answers.Name }
        $video = if (Get-ConfigName) { Test-VideoOn } else { [bool]$answers.Video }
        # Asked here too, before anything is saved in this folder. It only works while Docker runs, so it's asked again later.
        if ((Test-Path $DockerApp) -and (Test-Taken (Get-OtherServer))) { return }
        if ($video -and ($program = Get-PortUser 443)) { throw "Live video needs port 443 on this PC, but $(if ($program -eq 'System') { 'Windows itself uses it, often for the web server IIS. Turn that off' } else { "the program $program already uses it. Close it" }), then run setup again." }
        foreach ($port in $(if ($video) { 443 } else { 555 }), 8881) {
            if ($program = Get-PortUser $port) { throw "VacMITM needs port $port on this PC, but the program $program already uses it. Close it, then run setup again." }
        }
        if ($answers.KeepAwake) { Write-SetupLog "Keep awake: $((Invoke-Tool "$env:SystemRoot\System32\powercfg.exe" @('/change', 'standby-timeout-ac', '0') 15).Code)" }
        $partsReady = Test-WindowsParts $way
        if (-not $partsReady) {
            $virtual = (Get-CimInstance Win32_ComputerSystem).HypervisorPresent -or @(Get-CimInstance Win32_Processor | Where-Object VirtualizationFirmwareEnabled).Count
            if (-not $virtual -and $env:PROCESSOR_ARCHITECTURE -ne 'ARM64') { throw 'Virtualization is turned off in this PC''s BIOS, and Docker can''t run without it. Turn on "Intel VT-x" or "AMD SVM" in the BIOS settings, then run setup again.' }
            # Docker's own minimum. Its installer would only say so after a long download.
            if (-not (Test-Path $DockerApp) -and [Environment]::OSVersion.Version.Build -in 22000..22630) { throw 'Docker needs a newer Windows 11. Open Settings, then Windows Update, and install what it offers until it says version 23H2 or higher. Then run setup again.' }
            if ((Get-PSDrive ($env:SystemDrive[0])).Free -lt 12GB) { throw "Docker needs about 12 GB of free space on $env:SystemDrive. Free some up, then run setup again." }
        }
        if (-not $partsReady -or -not (Test-Firewall $video) -or ($way -ne 'Tailscale' -and @(Get-ServerNames $name $video | Where-Object { -not (Test-HostsName $_) }).Count)) {
            Step 'install' 'Choose Yes in the Windows prompt'
            $report = Join-Path $StateDir 'system.log'
            [IO.File]::WriteAllText($report, '')
            $arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\System.ps1`" -Report `"$report`""
            if ($answers -and $answers.DockerTerms) { $arguments += ' -AcceptDockerTerms' }
            if (Test-Path $DockerApp) { $arguments += ' -HasDocker' }
            $arguments += if ($way -eq 'Tailscale') { ' -InstallTailscale' } else { " -ServerName $name" }
            if ($video) { $arguments += ' -Video' }
            try { $helper = Start-Process $PowerShellExe -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -PassThru } catch { throw 'Windows didn''t get your permission to install. Run setup again and choose Yes.' }
            $null = $helper.Handle
            $last = ''
            while (-not $helper.HasExited) {
                $line = Get-Content $report -Tail 1 -ErrorAction SilentlyContinue
                if ($line -and $line -ne $last) { $ui.Status = $last = $line; Write-SetupLog $line }
                Start-Sleep -Milliseconds 700
            }
            $helper.WaitForExit()
            if ($helper.ExitCode -notin 0, 3010) {
                $reason = Get-Content $report | Where-Object { $_ -like 'ERROR: *' } | Select-Object -Last 1
                throw $(if ($reason) { $reason.Substring(7) } else { "The Windows part of the install stopped with code $($helper.ExitCode)." })
            }
        }

        if ($way -eq 'Tailscale') {
            Step 'signin' 'Connecting to Tailscale'
            Wait-Until { Get-TailscaleStatus } 90 'Tailscale was installed but isn''t answering. Restart the PC, then run setup again.'
            $status = Get-TailscaleStatus
            # Right after Windows starts, it takes a moment before Tailscale knows whether someone is signed in.
            for ($i = 0; $i -lt 15 -and "$($status.BackendState)" -in '', 'NoState', 'Starting' -and -not $ui.Cancel; $i++) { Start-Sleep -Seconds 2; $status = Get-TailscaleStatus }
            if ($status.BackendState -ne 'Running') {
                # Someone who used Tailscale before may have settings of their own, and then it refuses "up" with only some of them. The name follows below.
                $up = if ($status.BackendState -eq 'NeedsLogin') { 'up', '--hostname=api-rr' } else { 'up' }
                $login = Start-Process $Tailscale -ArgumentList $up -WindowStyle Hidden -PassThru
                $null = $login.Handle
                try {
                    Wait-Until {
                        $script:status = Get-TailscaleStatus
                        if ($script:status.BackendState -eq 'Running') { return $true }
                        if ($login.HasExited -and $login.ExitCode -ne 0) { throw 'Tailscale couldn''t start its sign-in. Sign in from the Tailscale icon next to the clock, then run setup again.' }
                        if ([string]$script:status.AuthURL -like 'https://login.tailscale.com/*' -and -not $ui.Link) {
                            $ui.Status = 'Sign in to Tailscale in your browser. A free account is enough.'
                            $ui.LinkText = 'Open the sign-in page'
                            $ui.Link = [string]$script:status.AuthURL
                            Start-Process $ui.Link
                        }
                        $false
                    } 1800 'Nobody signed in to Tailscale within 30 minutes. Run setup again when you''re ready.'
                } finally { if (-not $login.HasExited) { try { $login.Kill() } catch { } } }
            }

            Step 'name' 'Setting the server''s name'
            $name = Get-ConfigName
            $status = Get-TailscaleStatus
            if ((Get-TailscaleName $status) -notlike 'api-*') {
                $result = Invoke-Tool $Tailscale @('set', '--hostname=api-rr')
                if ($result.Code -ne 0) { throw "Tailscale couldn't rename this PC: $($result.Err.Trim())" }
                Wait-Until { (Get-TailscaleName (Get-TailscaleStatus)) -like 'api-*' } 60 'Tailscale didn''t accept the new name. In its admin page, check that this PC isn''t set to a fixed name.'
            }
            $current = Get-TailscaleName (Get-TailscaleStatus)
            if ($name -and $name -ne $current) { throw "The saved settings are for $name, but this PC is now $current in Tailscale. Rename it back in Tailscale, or move config.toml out of this folder to start over." }
            $name = $current
            if (-not (Test-NameFits $name)) { throw "The name $name is too long for a vacuum. In Tailscale's DNS settings, switch to a shorter tailnet name, then run setup again." }
            if (@((Get-TailscaleStatus).CertDomains) -notcontains $name) {
                $ui.Status = 'In the page that opened, scroll to HTTPS Certificates and choose Enable HTTPS.'
                $ui.LinkText = 'Open the Tailscale page'
                $ui.Link = 'https://login.tailscale.com/admin/dns'
                Start-Process $ui.Link
                Wait-Until { @((Get-TailscaleStatus).CertDomains) -contains $name } 1800 'HTTPS wasn''t turned on within 30 minutes. Run setup again when you''re ready.'
                $ui.Link = ''
            }
        } else { Step 'name' 'Saving your settings' }
        New-Item -ItemType Directory -Force (Join-Path $Root 'secrets'), (Join-Path $Root 'data\certs') | Out-Null
        if (-not (Get-ConfigName)) {
            $ui.Status = 'Saving your settings'
            if (-not $answers) { throw 'The settings are missing. Run setup again and fill in the form.' }
            $text = New-ConfigText $name $answers.Email (Get-PasswordHash $answers.Password) (Get-PasswordHash $answers.Pin) (New-Secret) $answers
            [IO.File]::WriteAllText((Join-Path $Root 'config.toml'), $text, (New-Object Text.UTF8Encoding $false))
        }
        $before = Get-CertificateHash
        if ($answers) { Save-WayAnswers $answers }
        $moved = Save-VideoParts

        if ($way -eq 'Tailscale') {
            Step 'certificate' 'Getting the certificate. This can take a minute.'
            $result = Invoke-Tool $PowerShellExe @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "$PSScriptRoot\Renew-Certificate.ps1") 300
            if ($result.Code -ne 0) { throw "The certificate didn't come through. $($result.Out.Trim()) $($result.Err.Trim())" }
        }

        Step 'restart' 'Checking whether Windows needs a restart'
        if (Test-RestartPending) {
            # Windows runs this once at the next sign-in, so setup carries on by itself.
            $command = "powershell -nop -ep Bypass -sta -w Hidden -File `"$PSScriptRoot\Setup.ps1`" -Resume" # Windows allows 260 characters
            $runOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
            if (-not (Test-Path $runOnce)) { New-Item $runOnce | Out-Null }
            Set-ItemProperty $runOnce 'RoborockSetup' $command
            $ui.Status = 'Windows needs one restart. Setup carries on by itself after you sign in again. If you do it later, choose Restart in the Start menu, because Shut down isn''t enough.'
            $ui.Restart = $true
            return
        }

        Step 'docker' 'Starting Docker. The first start can take a few minutes.'
        $env:PATH = "$DockerBin;$env:PATH" # Docker looks for its own helpers there
        $settings = Join-Path $env:APPDATA 'Docker\settings-store.json'
        if (-not (Test-Path $settings)) {
            New-Item -ItemType Directory -Force (Split-Path $settings) | Out-Null
            [IO.File]::WriteAllText($settings, '{"AutoStart": true}', (New-Object Text.UTF8Encoding $false))
        }
        if (-not (Test-DockerReady)) {
            Start-Process $DockerApp
            $slow = (Get-Date).AddSeconds(45)
            Wait-Until {
                if (Test-DockerReady) { return $true }
                if ((Get-Date) -gt $slow) { $ui.Status = 'Docker is still starting. If its window asks you something, accept its terms and skip the rest. You don''t need a Docker account.' }
                $false
            } 600 'Docker didn''t start within 10 minutes. Open Docker Desktop, see what it says, then run setup again.'
        }

        $other = Get-OtherServer
        if (Test-Taken $other) { return }

        Step $(if ($way -eq 'Tailscale') { 'start' } else { 'build' }) 'Building the server. The first time takes several minutes.'
        if ($way -ne 'Tailscale') {
            $result = Invoke-Tool "$DockerBin\docker.exe" @('compose', '--progress', 'plain', 'build') 2400
            Write-SetupLog ($result.Out + $result.Err)
            if ($result.Code -ne 0) { throw "The server didn't build. The last message was: $(($result.Err.Trim() -split "`n")[-1])" }

            # The server's own program gets the certificate, or checks the files, and stops again. A problem shows up here in plain words.
            Step 'certificate' $(if ($way -eq 'Files') { 'Checking your certificate files' } else { 'Getting the certificate. This can take a few minutes.' })
            $result = Invoke-Tool "$DockerBin\docker.exe" @('compose', 'run', '--rm', '--no-deps', '-T', $Container, $Container, 'certificate', '--config', '/app/config.toml') 1200
            Write-SetupLog ($result.Out + $result.Err)
            if ($result.Code -ne 0) {
                $reason = [regex]::Match($result.Err, '(?m)^FAILED: (.+?)\s*$').Groups[1].Value
                if (-not $reason) { $reason = ($result.Err.Trim() -split "`n")[-1].Trim() }
                throw "The certificate isn't ready. $($reason.TrimEnd('.')). $(if ($way -eq 'Files') { 'Close this window, double-click Install VacMITM again and choose the files again.' } else { 'Try again in a few minutes. To change the token, close this window and double-click Install VacMITM again.' })"
            }
            Step 'start' 'Starting the server'
        }
        if ($other) {
            if ($way -eq 'Tailscale') {
                # Built first, so that the old server only stops once the new one can take over.
                $result = Invoke-Tool "$DockerBin\docker.exe" @('compose', '--progress', 'plain', 'build') 2400
                Write-SetupLog ($result.Out + $result.Err)
                if ($result.Code -ne 0) { throw "The server didn't build. The last message was: $(($result.Err.Trim() -split "`n")[-1])" }
            }
            Write-SetupLog "Replacing the server in $other. Its folder stays."
            $null = Invoke-Tool "$DockerBin\docker.exe" @('rm', '--force', $Container, $MapContainer) 120
        }
        $result = Invoke-Tool "$DockerBin\docker.exe" @('compose', '--progress', 'plain', 'up', '-d', '--build') 2400
        Write-SetupLog ($result.Out + $result.Err)
        if ($result.Code -ne 0) { throw "The server didn't build. The last message was: $(($result.Err.Trim() -split "`n")[-1])" }
        # A server that was already running looks for a new certificate only twice a day, and for new settings never, so give it a push.
        if ($before -and ($moved -or $before -ne (Get-CertificateHash))) { $null = Invoke-Tool "$DockerBin\docker.exe" @('restart', $Container) 120; Start-Sleep -Seconds 5 }
        $ui.Status = 'Waiting for the server to report healthy'
        Wait-Until { (Get-ServerHealth) -eq 'healthy' } 240 'The server started but isn''t healthy. In Docker Desktop, open roborock-local-server to see its log.'

        Step 'keep' $(if ($way -eq 'Tailscale') { 'Turning on automatic start and certificate renewal' } else { 'Turning on automatic start' })
        $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
        if (-not (Get-ItemProperty $run 'Docker Desktop' -ErrorAction SilentlyContinue)) { Set-ItemProperty $run 'Docker Desktop' "`"$DockerApp`"" }
        if ($way -eq 'Tailscale' -and -not (Test-RenewalTask)) { Register-RenewalTask $TaskName }
        if ($way -ne 'Tailscale') {
            # Left over when someone started over in this folder after using Tailscale. It would only fail every week.
            Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Where-Object { "$($_.Actions.Arguments)".Contains("$PSScriptRoot\") } | Unregister-ScheduledTask -Confirm:$false
            Remove-Item (Join-Path $Root 'data\certificate-renewal.log') -ErrorAction SilentlyContinue
        }
        $ui.Status = 'Opening the dashboard'
        Wait-Until { Test-DashboardOpens $name } 60 "The server is healthy, but $(Get-ServerAddress $name) doesn't open on this PC. $(if ($way -eq 'Tailscale') { 'Check that Tailscale is connected.' } elseif ($way -eq 'Files') { 'Check that the certificate comes from a maker that Windows trusts.' } else { 'Turn off any VPN on this PC, then try again.' })"
        if ($video) {
            $ui.Status = 'Checking live video'
            Wait-Until { Test-VideoReady $name } 60 'The server works, but live video doesn''t answer. In Docker Desktop, open roborock-local-server to see its log, then run setup again.'
        }
        $ui.Address = Get-ServerAddress $name
        $ui.Name = $name
        $ui.Lan = Get-LanAddress
        $ui.Step = $order.Count
        $ui.Done = $true
        Write-SetupLog 'Setup finished'
    } catch {
        Write-SetupLog "FAILED: $($_.Exception.Message) $($_.InvocationInfo.PositionMessage)"
        $ui.Error = $_.Exception.Message
    }
}

function Get-CertificateHash {
    $file = Join-Path $Root 'data\certs\fullchain.pem'
    if (Test-Path $file) { (Get-FileHash $file).Hash }
}
# A task that renews the certificate of another folder doesn't count: this server's certificate would run out after 90 days.
function Test-RenewalTask { [bool](Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Where-Object { "$($_.Actions.Arguments)".Contains("`"$PSScriptRoot\") }) }
function Register-RenewalTask($taskName) {
    $action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument "--headless $PowerShellExe -NoProfile -ExecutionPolicy Bypass -File `"$PSScriptRoot\Renew-Certificate.ps1`""
    $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At '12:00'
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30)
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'Renews the local Roborock server certificate through Tailscale' -Force | Out-Null
}
