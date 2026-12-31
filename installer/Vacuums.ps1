# What setup says about a vacuum and a router: which way fits, in which order to do things, and when there's no point in installing.
# The facts are in vacuums.json, which the setup guide uses too. This only turns them into sentences and marks.
$VacuumFile = Join-Path (Split-Path $PSScriptRoot) 'src\roborock_local_server\admin_ui\vacuums.json'
$RouterFile = Join-Path (Split-Path $PSScriptRoot) 'src\roborock_local_server\admin_ui\routers.json'
$ReportsPage = 'https://github.com/Python-roborock/local_roborock_server/blob/main/docs/tested_vacuums.md'
$Unlisted = "It's not in the list"
$Unknown = "I don't know which one I have"

function Get-Vacuums { $all = [IO.File]::ReadAllText($VacuumFile) | ConvertFrom-Json; $all.vacuums | ForEach-Object { $_ } }
# Who makes the certificate when nobody chose. Let's Encrypt gives the same kind as Tailscale. For the rest, more vacuums take the one from ZeroSSL.
function Get-Maker($vacuum) { if ($vacuum.tailscale -eq 'yes') { 'letsencrypt' } else { 'zerossl' } }
function New-Line($head, $text) { [pscustomobject]@{ head = $head; text = $text } }

# $name is a name from the list, or one of the two answers above. Tone is good, warn, bad or ask.
# Steps are in the order to do them. Notes come after those. Marks belong to the ways on the next page.
function Get-VacuumAdvice($vacuums, [string]$name) {
    $vacuum = @($vacuums | Where-Object { $_.name -eq $name })[0]
    if (-not $vacuum) { $vacuum = [pscustomobject]@{ name = ''; reports = 0 } }
    # Several names can share an entry, such as "S7, S7+". A sentence only needs the first.
    $short = if ($vacuum.name) { ($vacuum.name -split ',')[0] } else { 'vacuum' }
    $advice = @{ Name = $vacuum.name; Short = $short; Title = ''; Tone = 'good'; Best = ''; Actalis = $false; NoActalis = $vacuum.actalis -eq 'no'; Maker = Get-Maker $vacuum; Accepts = ''; Stop = $false; Reports = [int]$vacuum.reports; Steps = @(); Notes = @(); Marks = @{} }
    if ($vacuum.stop) {
        $advice.Title = if ($vacuum.title) { $vacuum.title } else { 'Can''t be paired yet' }; $advice.Tone = 'bad'; $advice.Stop = $true
        $advice.Notes = @(New-Line 'Installing won''t help for now' $vacuum.stop)
        return $advice
    }
    $older = 'Some older vacuums only take that certificate.'
    $last = @()
    $again = 'Open setup again and type in its two codes. The name stays the same.'
    if ($vacuum.tailscale -eq 'yes') {
        $advice.Best = 'Tailscale'; $advice.Title = 'Works, also with Tailscale'
        $why = if ($vacuum.proof) { $vacuum.proof } else { 'This vacuum accepted the kind of certificate it gives.' }
        $steps = @(New-Line 'Choose Tailscale' "It takes the fewest steps. $why DuckDNS works too.")
        $notes = @()
    } elseif ($vacuum.zerossl -eq 'yes') {
        $advice.Best = 'DuckDNS'; $advice.Title = 'Works with DuckDNS'
        $steps = @(New-Line 'Choose DuckDNS' 'This vacuum accepted the certificate it gives.')
        $notes = @(New-Line 'Tailscale may work too' 'But nobody has reported it for this vacuum yet.')
    } elseif ($vacuum.actalis -eq 'yes' -and $vacuum.zerossl -ne 'mixed') {
        $advice.Best = 'DuckDNS'; $advice.Actalis = $true; $advice.Title = 'Works, but not with every choice'; $advice.Tone = 'warn'
        $why = if ($vacuum.tailscale -eq 'no' -and $vacuum.zerossl -eq 'no') { 'It''s the only one that worked.' } else { 'It''s the only one that people have reported as working.' }
        $steps = @(New-Line 'Choose DuckDNS, with a certificate from Actalis' "$why You need two accounts for it. Both have a free plan, but Actalis may ask for a payment method.")
        $notes = @(if ($vacuum.tailscale -eq 'no') { New-Line 'Don''t choose Tailscale' 'This vacuum refused the kind of certificate it gives.' }
            else { New-Line 'Tailscale probably won''t work' $(if ($vacuum.refused) { $vacuum.refused } else { 'Nobody has reported it, and the S6 Pure, S5 Max and S7 refused the kind of certificate it gives.' }) })
    } else {
        $advice.Best = 'DuckDNS'; $advice.Title = if ($name -eq $Unknown) { 'You can still go on' } else { 'Nobody has reported this one yet' }; $advice.Tone = 'ask'
        $steps = @(New-Line 'Choose DuckDNS' 'Its usual certificate is the best one to start with.')
        $last = @(New-Line 'If pairing keeps failing, add a certificate from Actalis' "$(if ($vacuum.like) { $vacuum.like } else { $older }) $again")
        $notes = @(New-Line 'It may work' 'Most Roborock vacuums that people have tried do. Some that were sold in China don''t.')
        if ($name -eq $Unknown) { $steps = @(New-Line 'Look for its name first' 'It''s on the box and in the app you use it with. If you find it, choose it above, because some vacuums need something special.') + $steps }
    }
    if ($vacuum.steps) { $steps = @($vacuum.steps | ForEach-Object { $_ }); $last = @($vacuum.fallback | Where-Object { $_ }); $notes = @() }
    if ($vacuum.notes) { $notes = @($vacuum.notes | ForEach-Object { $_ }) }
    if ($vacuum.title) { $advice.Title = $vacuum.title; if ($vacuum.title -ne 'Worked for one person') { $advice.Tone = 'warn' } }
    if ($vacuum.best) { $advice.Best = $vacuum.best }
    if ($vacuum.camera -eq 'yes') {
        $notes += New-Line 'Do you want live video from its camera?' "Then choose dynv6. People have seen live video from this vacuum.$(if ('yes' -notin $vacuum.zerossl, $vacuum.tailscale) { ' But nobody has reported the certificate that dynv6 gives.' })"
    }
    $advice.Steps = @($vacuum.start | Where-Object { $_ }) + $steps + @($vacuum.router | Where-Object { $_ }) + @($vacuum.pair | Where-Object { $_ }) + $last
    $advice.Notes = @($notes) + @($vacuum.later | Where-Object { $_ })

    $your = "your $short"
    $marks = $advice.Marks
    $marks.Tailscale = switch ("$($vacuum.tailscale)") { 'yes' { 'good', "Works with $your" } 'no' { 'warn', "Probably won't work with $your" } default { if ($advice.Actalis) { 'warn', "Probably won't work with $your" } elseif ($vacuum.name) { 'none', "Not reported yet for $your" } } }
    $marks.DuckDNS = switch ($(if ($advice.Maker -eq 'letsencrypt') { 'yes' } else { "$($vacuum.zerossl)" })) { 'yes' { 'good', "Works with $your" } 'no' { 'warn', "Probably won't work with $your" } 'ecdsa' { 'warn', "Probably won't work with $your" } 'mixed' { 'none', "Mixed reports for $your" } default { if ($vacuum.name) { 'none', "Not reported yet for $your" } } }
    $marks.dynv6 = if ($vacuum.camera -eq 'no') { 'none', "$(if ($vacuum.name) { "The $short" } else { 'It' }) has no camera" } elseif ($advice.Actalis -or ($advice.Maker -eq 'zerossl' -and $vacuum.zerossl -in 'no', 'ecdsa')) { 'warn', "Probably won't work with $your" } elseif ($vacuum.camera -eq 'yes') { 'none', 'People got live video from it' } elseif ($vacuum.camera -eq 'failed') { 'none', 'One person tried, and got no live video' } elseif ($vacuum.name) { 'none', 'No reports of live video yet' }
    if ($vacuum.zerossl -eq 'ecdsa') { $marks.Files = 'good', "Best for $your" }
    else { $marks[$advice.Best] = 'good', $(if ($advice.Reports) { "Best for $your" } else { 'Best to start with' }) }
    $worked = @(if ($vacuum.tailscale -eq 'yes') { 'Let''s Encrypt' }; if ($vacuum.zerossl -in 'yes', 'mixed') { 'ZeroSSL' }; if ($vacuum.zerossl -eq 'ecdsa') { 'ZeroSSL with an ECDSA key' }; if ($vacuum.actalis -eq 'yes') { 'Actalis' })
    if ($worked) { $advice.Accepts = "For the $short, a certificate from $($worked -join ' or ') has worked." }
    $advice
}

# What speaks against someone's own certificate for this vacuum, or nothing. Someone can still go on with it.
function Get-CertificateWarning($vacuum, [string]$file) {
    $all = @([regex]::Matches([IO.File]::ReadAllText($file), '(?s)-----BEGIN CERTIFICATE-----(.+?)-----END CERTIFICATE-----') | ForEach-Object { New-Object Security.Cryptography.X509Certificates.X509Certificate2 (, [Convert]::FromBase64String(($_.Groups[1].Value -replace '\s'))) })
    $own = $all[0]
    $chain = New-Object Security.Cryptography.X509Certificates.X509Chain
    $chain.ChainPolicy.RevocationMode = 'NoCheck'
    foreach ($more in $all | Select-Object -Skip 1) { $null = $chain.ChainPolicy.ExtraStore.Add($more) }
    $null = $chain.Build($own)
    if (@($chain.ChainStatus | Where-Object { "$($_.Status)" -match 'UntrustedRoot|PartialChain' }).Count) { return 'Windows doesn''t trust the maker of this certificate, so the vacuum probably won''t either.' }
    $short = ($vacuum.name -split ',')[0]
    $maker, $kind = switch -Regex ($own.Issuer) { "Let's Encrypt" { 'Let''s Encrypt', 'tailscale' } 'ZeroSSL' { 'ZeroSSL', 'zerossl' } 'Actalis' { 'Actalis', 'actalis' } }
    if ($vacuum -and $kind) {
        $said = $vacuum.$kind
        $ecdsa = $own.PublicKey.Oid.Value -eq '1.2.840.10045.2.1'
        if ($said -eq 'no' -or ($said -eq 'ecdsa' -and -not $ecdsa)) { return "This certificate is from $maker$(if ($said -eq 'ecdsa') { ' with an RSA key' }), and the $short refused that kind when someone tried it." }
        if (-not $said -and $vacuum.actalis -eq 'yes') { return "This certificate is from $maker. For the $short, only one from Actalis has been reported as working." }
    }
    if ($own.NotAfter -lt (Get-Date).AddDays(30)) { return "This certificate ends on $($own.NotAfter.ToString('yyyy-MM-dd')), so you need a new one soon." }
}

function Get-Routers { [IO.File]::ReadAllText($RouterFile) | ConvertFrom-Json | ForEach-Object { $_ } }
# A server needs two things from the router. Whether it can point a name at this PC matters most, because without that no vacuum finds the server.
function Get-RouterAdvice($router) {
    $helper = 'The easier way is a router that has it, such as a GL.iNet. The other is Pi-hole or AdGuard Home on a device that''s always on, such as a Raspberry Pi.'
    $advice = @{ Id = $router.id; Title = ''; Tone = 'good'; Steps = @(); Notes = @() }
    switch ("$($router.names)") {
        'yes' {
            $advice.Title = 'It can do everything you need'
            $advice.Steps = @((New-Line 'Point the server''s name at this PC' 'That''s how the vacuum and your phone find it.'), (New-Line 'Block the vacuum''s internet' 'So it can''t send anything to Roborock or update itself.'))
            $advice.Notes = @(New-Line 'Both come after the install' 'The guide shows them step by step.')
        }
        'no' {
            $advice.Title = 'You need one extra device'; $advice.Tone = 'warn'
            $advice.Steps = @((New-Line 'Get a device that knows your server''s name' "The vacuum finds your server by name, and this router doesn't seem to have a setting for that. $helper"), (New-Line 'Then install the server' 'The guide shows how to set up the device and the router.'))
        }
        default {
            $box = $router.id -eq 'provider'
            $advice.Title = if ($box) { 'Many of these can''t do it' } else { 'Check two things first' }; $advice.Tone = if ($box) { 'warn' } else { 'ask' }
            $advice.Steps = @((New-Line 'Look for local DNS, DNS records or host names' 'They''re in the router''s settings. The vacuum finds your server by name, and this is where you enter it.'),
                $(if ($box) { New-Line 'Not there? Connect your own router to the box' 'For example a GL.iNet. This PC, your phone and the vacuum then go on that router.' } else { New-Line 'Not there? You need one extra device' $helper }),
                (New-Line 'Look for a way to block one device''s internet' 'It''s often under parental controls. Without it, the vacuum may update itself and send its maps to Roborock.'))
        }
    }
    if ($router.id -eq 'google') { $advice.Notes += New-Line 'The vacuum''s internet has to stay blocked' 'Google asks how long to pause a device. If it won''t let you pause with no end, use another router.' }
    if ($router.blocks -eq 'unsure') { $advice.Notes += New-Line 'Blocking the vacuum may cut off too much' 'It''s not certain that the vacuum can still reach your server once this router blocks its internet. The guide shows how to check. If it can''t, you need another router.' }
    $advice.Notes += New-Line 'Also have a second computer with Wi-Fi' 'You need it once, to pair the vacuum. This PC can''t do that, but a Mac or Linux computer can. Without one, there''s a way with only your phone, if you add the vacuum to the official Roborock app first.'
    $advice
}
