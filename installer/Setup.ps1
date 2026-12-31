# The setup window. "Install VacMITM.cmd" opens it.
#   -Check   lists what is already done on this PC, in the console, and changes nothing.
#   -Router  opens the router part again. "Check Router.cmd" opens it.
#   -Resume  carries on after the restart; Windows starts it by itself.
param([switch]$Check, [switch]$Resume, [switch]$Router)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# A PowerShell 7 parent leaves its own module folders in here, which break Windows PowerShell.
$env:PSModulePath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules;$env:ProgramFiles\WindowsPowerShell\Modules"
. "$PSScriptRoot\Steps.ps1"
. "$PSScriptRoot\Vacuums.ps1"

if ($Check) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    foreach ($item in (Get-SetupCheck).GetEnumerator()) { '{0,-26} {1}' -f $item.Key, $(if ($item.Value) { 'OK' } else { 'to do' }) }
    return
}

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$first = $false
$only = New-Object Threading.Mutex $true, 'Local\RoborockServerSetup', ([ref]$first)
if (-not $first) { [Windows.MessageBox]::Show('Setup is already open.', 'VacMITM setup') | Out-Null; return }

$folderProblem = if (-not (Get-ConfigName)) { Get-FolderProblem }
if ($folderProblem) { [Windows.MessageBox]::Show($folderProblem, 'VacMITM setup') | Out-Null; return }

$window = [Windows.Markup.XamlReader]::Parse([IO.File]::ReadAllText("$PSScriptRoot\Setup.xaml"))
$w = @{}
foreach ($id in 'Heading', 'Intro', 'Pages', 'PageVacuum', 'Vacuum', 'VacuumEmpty', 'VacuumHint', 'Advice', 'AdviceDot', 'AdviceSign', 'AdviceCheck', 'AdviceTitle', 'AdviceLines', 'AdviceReports', 'AdviceCount', 'AdviceLink', 'AdviceLinkText', 'SeveralHint', 'PageRouter', 'RouterBox', 'RouterEmpty', 'RouterHint', 'RouterAdvice', 'RouterDot', 'RouterSign', 'RouterCheck', 'RouterTitle', 'RouterLines', 'MarkTailscale', 'MarkDuckDNS', 'MarkDynv6', 'MarkDomain', 'MarkFiles', 'MoreDuckDNS', 'MoreDomain', 'ChoiceHint', 'DuckActalis', 'DuckActalisWhy', 'DuckMailHint', 'DomainActalis', 'DomainActalisWhy', 'DomainMailHint', 'PageChoice', 'PageTailscale', 'PageDuckDNS', 'PageDynv6', 'PageDomain', 'PageFiles', 'PageForm', 'PageError', 'FolderHint', 'Next', 'Back', 'WayTailscale', 'WayDuckDNS', 'WayDynv6', 'WayDomain', 'WayFiles', 'DuckSteps', 'DuckName', 'DuckToken', 'DuckTokenHint', 'DuckNameHint', 'DuckMakerLabel', 'DuckMaker', 'DuckMailPart', 'DuckMail', 'DuckKid', 'DuckHmac', 'ShortSteps', 'ShortName', 'ShortEnding', 'ShortNameHint', 'ShortToken', 'ShortTokenHint', 'ShortMakerLabel', 'ShortMaker', 'ShortMailPart', 'ShortMail', 'ShortMailHint', 'DomainSteps', 'DomainName', 'DomainNameHint', 'DomainVideo', 'DomainToken', 'DomainTokenHint', 'DomainMakerLabel', 'DomainMaker', 'DomainMailPart', 'DomainMail', 'DomainKid', 'DomainHmac', 'FilesAccepts', 'FilesName', 'FilesNameHint', 'FilesVideo', 'FilesCertificate', 'FilesCertificateBrowse', 'FilesKey', 'FilesKeyBrowse', 'Password', 'Repeat', 'Email', 'Pin', 'AwakePart', 'Awake', 'AwakeHint', 'Terms', 'Progress', 'Steps', 'Status', 'Extra', 'Working', 'Main', 'Second', 'Third', 'Scroll') { $w[$id] = $window.FindName($id) }
$w.FolderHint.Text = "Your server will run from this folder, so keep it: $Root"
$window.MaxHeight = [Math]::Min(840, [Windows.SystemParameters]::WorkArea.Height) # on a small screen the pages scroll
# The window grows downwards with its text. This keeps the buttons at the bottom on the screen.
$window.Add_SizeChanged({
    $area = [Windows.SystemParameters]::WorkArea
    if ($window.Top + $window.ActualHeight -gt $area.Bottom) { $window.Top = [Math]::Max($area.Top, $area.Bottom - $window.ActualHeight) }
})
$ui = [hashtable]::Synchronized(@{})
$script:worker = $null
$script:answers = $null
$script:finished = $false
$script:page = 'Vacuum'
$script:advice = $null
$script:way = ''
$script:secondAction = $null
$brush = { param($color) [Windows.Media.BrushConverter]::new().ConvertFromString($color) }

# ---- The pages before the install: Vacuum, Router, Choice, then the page of that choice, then Form ----
$PageText = @{
    Vacuum    = 'Which vacuum do you have?', 'Vacuums differ in what they accept, so setup asks this first.'
    Router    = 'Which router do you have?', 'It has to help your vacuum find the server, and not every router can.'
    Choice    = 'How should your server get its name?', 'Your vacuum and your app find the server by its name, and only trust it with a certificate for that name.'
    Tailscale = 'Tailscale', "There's nothing to type here. Setup stops at these moments and opens the right page for you."
    DuckDNS   = 'Your free DuckDNS name', 'Do this on duckdns.org, then fill it in here.'
    dynv6     = 'A short name, for live video', 'Do this on dynv6.com, then fill it in here.'
    Domain    = 'Your own domain', 'Do this at Cloudflare, then fill it in here.'
    Files     = 'Your own certificate', 'For a name that starts with api-, from a certificate maker your vacuum accepts.'
    Form      = 'Set up your server', ''
}
function Show-Page($page) {
    $script:page = $page
    foreach ($name in $PageText.Keys) { $w["Page$name"].Visibility = if ($name -eq $page) { 'Visible' } else { 'Collapsed' } }
    $w.Heading.Text, $w.Intro.Text = $PageText[$page]
    if ($page -eq 'Form') { $w.Intro.Text = "Fill this in once. Setup does the rest and asks when it needs you: one Windows prompt$(if ($script:way -eq 'Tailscale') { ', a Tailscale sign-in, one switch in Tailscale' }) and usually one restart." }
    $w.PageError.Text = ''
    $w.Next.Content = if ($page -eq 'Form') { 'Install' } else { 'Next' }
    $w.Next.IsEnabled = switch ($page) { 'Vacuum' { [bool]$script:advice } 'Router' { [bool]$script:homeRouter } 'Choice' { [bool]$script:way } default { $true } }
    $w.Back.Content = 'Back'
    $w.Back.Visibility = if ($page -eq 'Vacuum') { 'Collapsed' } else { 'Visible' }
    if ($page -eq 'Vacuum' -and $script:advice.Stop) { $w.Next.Content = 'Close setup'; $w.Back.Content = 'Install anyway'; $w.Back.Visibility = 'Visible' }
    $w.Scroll.ScrollToTop()
}

# ---- The first page: a list of vacuums, and under it what to do for the chosen one ----
function New-Text($text, $color, $size, $weight) {
    $block = New-Object Windows.Controls.TextBlock
    $block.Text = $text; $block.Foreground = & $brush $color; $block.FontSize = $size; $block.FontWeight = $weight; $block.TextWrapping = 'Wrap'
    $block
}
function Add-AdviceLine($list, $line, [int]$number) {
    $words = New-Object Windows.Controls.StackPanel
    $words.Children.Add((New-Text $line.head '#17181A' 15 'SemiBold')) | Out-Null
    $more = New-Text $line.text '#595C63' 14 'Normal'; $more.Margin = '0,2,0,0'
    $words.Children.Add($more) | Out-Null
    $row = New-Object Windows.Controls.DockPanel
    if ($number) {
        $circle = New-Object Windows.Controls.Border
        $circle.Width = 24; $circle.Height = 24; $circle.CornerRadius = 12; $circle.BorderThickness = 1; $circle.BorderBrush = & $brush '#17181A'
        $circle.VerticalAlignment = 'Top'; $circle.Margin = '0,1,12,0'
        $digit = New-Text "$number" '#17181A' 13 'SemiBold'; $digit.HorizontalAlignment = 'Center'; $digit.VerticalAlignment = 'Center'
        $circle.Child = $digit
        $row.Children.Add($circle) | Out-Null
    }
    $row.Children.Add($words) | Out-Null
    $box = New-Object Windows.Controls.Border
    $box.Child = $row; $box.Padding = '0,11'; $box.BorderBrush = & $brush '#DCDDE0'; $box.BorderThickness = if ($list.Children.Count) { '0,1,0,0' } else { '0' }
    $list.Children.Add($box) | Out-Null
}
$MarkColor = @{ good = '#157347'; warn = '#8A5A00'; bad = '#B42318'; ask = '#595C63'; none = '#595C63' }
function Write-Advice($part, $advice) {
    $w["${part}Title"].Text = $advice.Title
    $w["${part}Dot"].Background = & $brush $MarkColor[$advice.Tone]
    $w["${part}Sign"].Text = switch ($advice.Tone) { 'good' { '' } 'warn' { '!' } 'bad' { [string][char]0x00D7 } default { '?' } }
    $w["${part}Check"].Visibility = if ($advice.Tone -eq 'good') { 'Visible' } else { 'Collapsed' }
    $list = $w["${part}Lines"]
    $list.Children.Clear()
    $number = 0
    foreach ($line in $advice.Steps) { $number++; Add-AdviceLine $list $line $number }
    foreach ($line in $advice.Notes) { Add-AdviceLine $list $line 0 }
}
function Show-Router($router) {
    $script:homeRouter = $router
    Write-Advice 'Router' (Get-RouterAdvice $router)
    $w.RouterEmpty.Visibility = 'Collapsed'; $w.RouterHint.Visibility = 'Collapsed'; $w.RouterAdvice.Visibility = 'Visible'
    Show-Page 'Router'
}
function Show-Advice($name) {
    $advice = $script:advice = Get-VacuumAdvice $vacuums $name
    Write-Advice 'Advice' $advice
    $w.SeveralHint.Visibility = if ($advice.Stop) { 'Collapsed' } else { 'Visible' }
    $w.AdviceCount.Text = if ($advice.Reports -eq 1) { 'Based on one person''s report. ' } elseif ($advice.Reports) { "Based on $($advice.Reports) reports. " } else { '' }
    $w.AdviceLinkText.Text = if ($advice.Reports -eq 1) { 'Read it' } elseif ($advice.Reports) { 'Read them' } elseif ($advice.Stop) { 'See if that has changed' } else { 'See what people have reported' }
    $w.VacuumEmpty.Visibility = 'Collapsed'; $w.VacuumHint.Visibility = 'Collapsed'; $w.Advice.Visibility = 'Visible'
    Show-Page 'Vacuum'
}
$ZeroSSLHint = 'ZeroSSL makes the certificate and wants an email address. From spring 2027 it may give free accounts only 3 certificates. If yours ever stops renewing, the dashboard warns you. Then open setup again and choose another maker.'
# Puts the way that fits the vacuum first, chooses it, and says what is known about the others. Someone can still pick any of them.
function Set-Choices {
    $advice = $script:advice
    $ways = @('Tailscale', 'DuckDNS', 'dynv6', 'Domain', 'Files')
    if ($advice.Best) { $ways = @($advice.Best) + @($ways | Where-Object { $_ -ne $advice.Best }) }
    $boxes = @($ways | ForEach-Object { $w["Way$_"].Parent })
    foreach ($box in $boxes) { $w.PageChoice.Children.Remove($box) }
    for ($i = 0; $i -lt $boxes.Count; $i++) { $boxes[$i].BorderThickness = if ($i) { '0,1,0,0' } else { '0' }; $w.PageChoice.Children.Insert($i, $boxes[$i]) }
    foreach ($way in $ways) {
        $mark = $advice.Marks[$way]
        $w["Mark$way"].Visibility = if ($mark) { 'Visible' } else { 'Collapsed' }
        if ($mark) { $w["Mark$way"].Text = $mark[1]; $w["Mark$way"].Foreground = & $brush $MarkColor[$mark[0]] }
    }
    $w.MoreDuckDNS.Text = "The next page asks for the two Actalis codes your $($advice.Short) needs."
    $w.MoreDomain.Text = 'This one works with Actalis too.'
    $w.MoreDuckDNS.Visibility = $w.MoreDomain.Visibility = if ($advice.Actalis) { 'Visible' } else { 'Collapsed' }
    $w.ChoiceHint.Visibility = if ($advice.Best) { 'Collapsed' } else { 'Visible' }
    if ($advice.Best) { $w["Way$($advice.Best)"].IsChecked = $true }
    # Let's Encrypt asks for no email address, and a vacuum that takes its certificates doesn't need another maker.
    $easy = $advice.Maker -eq 'letsencrypt'
    foreach ($page in 'Duck', 'Short', 'Domain') { $w["${page}MailPart"].Visibility = if ($easy) { 'Collapsed' } else { 'Visible' }; $w["${page}MailHint"].Text = $ZeroSSLHint }
    $w.FilesAccepts.Text = $advice.Accepts; $w.FilesAccepts.Visibility = if ($advice.Accepts) { 'Visible' } else { 'Collapsed' }
    foreach ($page in 'Duck', 'Domain') {
        $w["${page}Actalis"].Visibility = if ($advice.NoActalis -or $easy) { 'Collapsed' } else { 'Visible' }
        $w["${page}Actalis"].IsExpanded = $advice.Actalis
        $w["${page}Actalis"].Header = if ($advice.Actalis) { "Your $($advice.Short) needs a certificate from Actalis" } else { 'If pairing keeps failing: use a certificate from Actalis' }
        $w["${page}ActalisWhy"].Text = if ($advice.Actalis) { 'That''s most likely the only kind it accepts.' } else { 'Some vacuums only accept that kind. You can also add it later.' }
        if ($advice.Actalis) { $w["${page}MailHint"].Text = 'Actalis makes the certificate and wants an email address.' }
    }
    $script:toldActalis = $false
}
$Makers = [Collections.ArrayList]@('letsencrypt', 'zerossl', 'actalis') # in the order of the lists in Setup.xaml
# On the page of a server that already has settings: asks only for what the chosen maker needs and the settings don't have.
function Show-Maker($prefix) {
    $maker = $Makers[$w["${prefix}Maker"].SelectedIndex]
    $w["${prefix}MailPart"].Visibility = if ($maker -ne 'letsencrypt' -and -not (Get-ConfigValue '(?m)^\s*email\s*=\s*"([^"]+)"')) { 'Visible' } else { 'Collapsed' }
    if ($prefix -eq 'Short') { return }
    $w["${prefix}Actalis"].Visibility = if ($maker -eq 'actalis') { 'Visible' } else { 'Collapsed' }
    $w["${prefix}Actalis"].IsExpanded = $true
    $w["${prefix}Actalis"].Header = 'The two codes from Actalis'
    $w["${prefix}ActalisWhy"].Text = if ((Get-ConfigMaker) -eq 'actalis') { 'Leave them empty to keep the ones you have.' } else { 'Older vacuums often accept only this maker.' }
}
# The page of a way for a server that already has its settings: someone may have a new token or new certificate files.
function Show-SavedPage($way) {
    $script:way = $way
    Show-Page $way
    $w.Heading.Text = 'This server already has settings'
    $w.Intro.Text = 'Setup keeps them, checks every part and rebuilds the server.'
    $prefix = switch ($way) { 'DuckDNS' { 'Duck' } 'dynv6' { 'Short' } default { $way } }
    $w["${prefix}Name"].Text = (Get-ConfigName) -replace $(switch ($way) { 'DuckDNS' { '\.duckdns\.org$' } 'dynv6' { '^api-r\.|\.v6\.[a-z]+$' } default { '^$' } })
    $w["${prefix}Name"].IsEnabled = $false
    if ($way -eq 'dynv6') { $w.ShortEnding.SelectedIndex = [int]((Get-ConfigName) -like '*.navy'); $w.ShortEnding.IsEnabled = $false }
    if ($way -in 'Domain', 'Files') { $w["${prefix}Video"].Visibility = 'Collapsed' } # it comes with the name, so it can't change here
    if ($way -eq 'Files') { $w.FilesNameHint.Text = 'Do you have new certificate files? Choose both. Leave the fields empty to keep the ones you have.' }
    else {
        $w["${prefix}Steps"].Visibility = 'Collapsed'
        # Someone may need another maker later: for a new vacuum, or because one stops giving free certificates.
        $w["${prefix}MakerLabel"].Visibility = $w["${prefix}Maker"].Visibility = 'Visible'
        $w["${prefix}Maker"].SelectedIndex = $Makers.IndexOf((Get-ConfigMaker))
        Show-Maker $prefix
        if ($way -eq 'DuckDNS') { $w.DuckNameHint.Visibility = 'Collapsed' }
        $w["${prefix}TokenHint"].Text = 'Only if you made a new token. Leave this empty to keep the one you have.'
        if ($way -in 'Domain', 'dynv6') { $w["${prefix}NameHint"].Visibility = 'Collapsed' }
    }
    $w.Next.Content = 'Continue'
    $w.Back.Visibility = 'Collapsed'
}
function Get-WayAnswers {
    switch ($script:way) {
        'DuckDNS' { @{ Way = 'DuckDNS'; Name = $w.DuckName.Text; Token = $w.DuckToken.Password.Trim(); Mail = $w.DuckMail.Text.Trim(); Kid = $w.DuckKid.Text.Trim(); Hmac = $w.DuckHmac.Password.Trim() } }
        'dynv6' { @{ Way = 'dynv6'; Video = $true; Name = $w.ShortName.Text; Ending = [string]$w.ShortEnding.SelectedItem.Content; Token = $w.ShortToken.Password.Trim(); Mail = $w.ShortMail.Text.Trim() } }
        'Domain' { @{ Way = 'Domain'; Video = [bool]$w.DomainVideo.IsChecked; Name = $w.DomainName.Text; Token = $w.DomainToken.Password.Trim(); Mail = $w.DomainMail.Text.Trim(); Kid = $w.DomainKid.Text.Trim(); Hmac = $w.DomainHmac.Password.Trim() } }
        'Files' { @{ Way = 'Files'; Video = [bool]$w.FilesVideo.IsChecked; Name = $w.FilesName.Text; Certificate = $w.FilesCertificate.Text.Trim().Trim('"'); Key = $w.FilesKey.Text.Trim().Trim('"') } }
        default { @{ Way = $script:way } }
    }
}
# Who makes the certificate: chosen on the page when there are settings already, and otherwise the one that fits the vacuum.
function Get-ChosenMaker($given) {
    if ($given.Way -notin 'DuckDNS', 'dynv6', 'Domain') { return }
    if ($given.Kid) { return 'actalis' }
    if (Get-ConfigName) { return $Makers[$w[$(switch ($given.Way) { 'DuckDNS' { 'DuckMaker' } 'dynv6' { 'ShortMaker' } default { 'DomainMaker' } })].SelectedIndex] }
    if ($script:advice) { $script:advice.Maker } else { 'zerossl' }
}
# Docker Desktop may be gone from a PC that has settings. Its terms are only on the form, which isn't shown then.
function Confirm-Docker {
    if (Test-Path $DockerApp) { return $true }
    [Windows.MessageBox]::Show("This also installs Docker Desktop. Choosing Yes accepts Docker's terms: https://www.docker.com/legal/docker-subscription-service-agreement", 'VacMITM setup', 'YesNo') -eq 'Yes'
}

function Show-Steps {
    $names = @($script:steps.Values)
    for ($i = 0; $i -lt $names.Count; $i++) {
        $line = $w.Steps.Children[$i]
        $step = [int]$ui.Step
        $mark, $color, $weight = if ($i -lt $step) { [char]0x2713, '#157347', 'Normal' } elseif ($i -eq $step) { [char]0x2022, '#17181A', 'Bold' } else { [char]0x2022, '#73767D', 'Normal' }
        $line.Text = "$mark  $($names[$i])"
        $line.Foreground = & $brush $color
        $line.FontWeight = $weight
    }
}
function Show-Button($button, $text) { $button.Content = $text; $button.Visibility = if ($text) { 'Visible' } else { 'Collapsed' } }

# The guide shows what matters for the vacuum and the router at the step it belongs to. Kept in files, because Windows may restart in between.
$VacuumChoice = Join-Path $StateDir 'vacuum.txt'
$RouterChoice = Join-Path $StateDir 'router.txt'
function Get-ChosenVacuum { if (Test-Path $VacuumChoice) { $name = [IO.File]::ReadAllText($VacuumChoice).Trim(); $vacuums | Where-Object { $_.name -eq $name } } }

function Show-Done {
    $w.Heading.Text = 'Your server is running'
    $w.Intro.Text = 'It starts by itself whenever you sign in to Windows.'
    $w.Pages.Visibility = 'Collapsed'; $w.Steps.Visibility = 'Collapsed'; $w.Working.Visibility = 'Collapsed'; $w.Progress.Visibility = 'Visible'
    $w.Status.Text = 'Next: open the setup guide'
    $w.Extra.Text = "It has four numbered chapters: your server, your router, your vacuum and your app. Go through them in order, or open the one you need. Sign in with the dashboard password you chose.`n`nDo chapter 2, your router, before chapter 3, pairing your vacuum. Without it the vacuum can't find this server.`n`nIs your vacuum new? Leave it switched off, and don't add it to any app yet. Chapter 3 starts by asking which way you want:`n  $([char]0x2022)  Skip the official Roborock app. Roborock never hears from the vacuum, but you get no vacuum updates.`n  $([char]0x2022)  Add it to that app once. Then you can download updates to this server and choose when to install them. But the vacuum can also update itself until you finish chapter 3. The guide shows how to make that less likely."
    $chosen = Get-ChosenVacuum
    if ($chosen.start) { $w.Extra.Text = "$($w.Extra.Text)`n`nAbout your $(($chosen.name -split ',')[0]): $($chosen.start[0].head -replace '(?<![?.])$', '.') $($chosen.start[0].text)" }
    $w.Extra.Visibility = 'Visible'
    Show-Button $w.Main 'Open the setup guide'
    Show-Button $w.Second 'Open the dashboard'
    Show-Button $w.Third 'Check the router'
}
function Show-RouterCheck {
    $window.Cursor = [Windows.Input.Cursors]::Wait
    try { $results = @(Get-RouterCheck) } finally { $window.Cursor = $null }
    $bad = @($results | Where-Object { -not $_.Ok }).Count
    $w.Status.Text = if ($bad) { 'Not ready yet' } else { 'Your router finds the server.' }
    $lines = @($results | ForEach-Object { "$(if ($_.Ok) { [char]0x2713 } else { [char]0x2717 })  $($_.Text)" })
    $w.Extra.Text = $lines -join "`n`n"
}

function Start-Work {
    $ui.Clear()
    $ui.Step = 0; $ui.Status = 'Starting'
    $script:finished = $false
    $w.Status.Text = 'Starting'
    # The steps differ from way to way, so the list is made here.
    $script:steps = Get-StepNames $(if (Get-ConfigName) { Get-SetupWay } else { $script:answers.Way })
    $w.Steps.Children.Clear()
    foreach ($name in $script:steps.Values) {
        $line = New-Object Windows.Controls.TextBlock
        $line.Margin = '0,3'
        $w.Steps.Children.Add($line) | Out-Null
    }
    $w.Pages.Visibility = 'Collapsed'; $w.Progress.Visibility = 'Visible'; $w.Working.Visibility = 'Visible'; $w.Extra.Visibility = 'Collapsed'
    $w.Steps.Visibility = 'Visible'; Show-Button $w.Third ''
    $w.Heading.Text = 'Setting up your server'
    $w.Intro.Text = 'You can keep using the PC. Leave this window open.'
    Show-Button $w.Main ''; Show-Button $w.Second ''
    if ($script:advice) { New-Item -ItemType Directory -Force $StateDir | Out-Null; [IO.File]::WriteAllText($VacuumChoice, $script:advice.Name) }
    if ($script:homeRouter) { New-Item -ItemType Directory -Force $StateDir | Out-Null; [IO.File]::WriteAllText($RouterChoice, $script:homeRouter.id) }
    $script:worker = [PowerShell]::Create()
    $null = $script:worker.AddScript({ param($steps, $ui, $answers) $ProgressPreference = 'SilentlyContinue'; try { . $steps; Invoke-Setup $ui $answers } catch { $ui.Error = $_.Exception.Message } }).AddArgument("$PSScriptRoot\Steps.ps1").AddArgument($ui).AddArgument($script:answers)
    $null = $script:worker.BeginInvoke()
    $timer.Start()
}

$timer = New-Object Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(400)
$timer.Add_Tick({
    Show-Steps
    if (-not $ui.Error) { $w.Status.Text = [string]$ui.Status }
    if ($ui.Done) {
        Show-Done
    } elseif ($ui.Restart) {
        $w.Heading.Text = 'One restart, then it carries on'
        $w.Intro.Text = 'Save anything you have open first.'
        Show-Button $w.Main 'Restart now'
        Show-Button $w.Second 'Later'
    } elseif ($ui.Other) {
        $w.Heading.Text = 'This PC already has a VacMITM server'
        $w.Intro.Text = 'Nothing has changed there.'
        $w.Extra.Text = "The other one is in $($ui.Other). To check or repair it, open Install VacMITM in that folder.`n`nReplace it only to start over. The new server is empty: you pair your vacuum again and set up your schedules again. The old folder stays, but nothing runs from it anymore."
        $w.Extra.Visibility = 'Visible'
        Show-Button $w.Main 'Keep the old one'
        Show-Button $w.Second 'Replace it'
    } elseif ($ui.Error) {
        $w.Heading.Text = 'Setup stopped'
        $w.Intro.Text = 'Nothing is lost. Trying again picks up where it stopped.'
        $w.Status.Text = [string]$ui.Error
        Show-Button $w.Main 'Try again'
        Show-Button $w.Second 'Open the log'
    } else {
        Show-Button $w.Main $(if ($ui.Link) { $ui.LinkText } else { '' })
        return
    }
    $timer.Stop()
    $script:finished = $true
    $w.Working.Visibility = 'Collapsed'
})
$w.Main.Add_Click({
    if ($ui.Done) { Start-Process "$($ui.Address)#$(if ($Router) { 'router' } else { 'guide' })?pc=$($ui.Lan)$(if ($chosen = Get-ChosenVacuum) { "&vacuum=$([uri]::EscapeDataString($chosen.name))" })$(if (Test-Path $RouterChoice) { "&router=$([IO.File]::ReadAllText($RouterChoice).Trim())" })" }
    elseif ($ui.Restart) { try { Restart-Computer } catch { $w.Status.Text = 'Windows didn''t let setup restart the PC. Restart it from the Start menu. Setup carries on after you sign in again.' } }
    elseif ($ui.Other) { $window.Close() }
    elseif ($ui.Error) { if ((Get-ConfigName) -or $script:answers) { Start-Work } else { $w.Progress.Visibility = 'Collapsed'; $w.Pages.Visibility = 'Visible' } }
    elseif ($ui.Link) { Start-Process $ui.Link }
})
$w.Second.Add_Click({ if ($ui.Done) { Start-Process $ui.Address } elseif ($ui.Other) { if (-not $script:answers) { $script:answers = @{} }; $script:answers.Replace = $true; Start-Work } elseif ($ui.Error) { Start-Process notepad.exe -ArgumentList "`"$StateDir\setup.log`"" } else { $window.Close() } })
$w.Third.Add_Click({ Show-RouterCheck })
$window.AddHandler([Windows.Documents.Hyperlink]::RequestNavigateEvent, [Windows.Navigation.RequestNavigateEventHandler]{ param($from, $what) Start-Process $what.Uri.AbsoluteUri; $what.Handled = $true })
foreach ($name in 'Tailscale', 'DuckDNS', 'dynv6', 'Domain', 'Files') { $w["Way$name"].Add_Checked({ $script:way = [string]$this.Tag; $w.Next.IsEnabled = $true }) }
foreach ($name in 'FilesCertificate', 'FilesKey') {
    $w["${name}Browse"].Tag = $name
    $w["${name}Browse"].Add_Click({
        $dialog = New-Object Microsoft.Win32.OpenFileDialog
        $dialog.Filter = 'Certificate files|*.pem;*.crt;*.cer;*.key|All files|*.*'
        if ($dialog.ShowDialog($window)) { $w[[string]$this.Tag].Text = $dialog.FileName }
    })
}
$w.Next.Add_Click({
    if ($script:page -eq 'Vacuum') { if ($script:advice.Stop) { $window.Close() } else { Show-Page 'Router' }; return }
    if ($script:page -eq 'Router') { Set-Choices; Show-Page 'Choice'; return }
    if ($script:page -eq 'Choice') { Show-Page $script:way; return }
    $w.PageError.Text = ''
    if ($script:page -ne 'Form') {
        $given = Get-WayAnswers
        $given.Maker = Get-ChosenMaker $given
        if ($script:advice.Actalis -and $script:page -in 'DuckDNS', 'Domain' -and -not "$($given.Kid)$($given.Hmac)" -and -not $script:toldActalis) {
            $script:toldActalis = $true
            $w.PageError.Text = "Your $($script:advice.Short) most likely needs the two codes from Actalis, and they're empty. Type them in, or choose Next again to go on without them."
            return
        }
        $window.Cursor = [Windows.Input.Cursors]::Wait
        try { $problem = Test-WayAnswers $given } finally { $window.Cursor = $null }
        if ($problem) { $w.PageError.Text = $problem; $w.PageError.BringIntoView(); return }
        if ($given.Certificate -and $script:toldFile -ne $given.Certificate -and ($warning = Get-CertificateWarning $(if ($script:advice) { $vacuums | Where-Object { $_.name -eq $script:advice.Name } } else { Get-ChosenVacuum }) $given.Certificate)) {
            $script:toldFile = $given.Certificate
            $w.PageError.Text = "$warning Choose another file, or choose $($w.Next.Content) again to go on with this one."
            $w.PageError.BringIntoView()
            return
        }
        $script:wayAnswers = $given
        if (-not (Get-ConfigName)) { Show-Page 'Form'; return }
        if (-not (Confirm-Docker)) { return }
        $given.DockerTerms = $true
        $script:answers = $given
        Start-Work
        return
    }
    $given = @{ Password = $w.Password.Password; Email = $w.Email.Text.Trim(); Pin = $w.Pin.Text.Trim(); DockerTerms = [bool]$w.Terms.IsChecked }
    $problem = Test-Answers $given
    if (-not $problem -and $w.Repeat.Password -cne $given.Password) { $problem = 'The two passwords are different.' }
    if ($problem) { $w.PageError.Text = $problem; $w.PageError.BringIntoView(); return }
    $memory = [Math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
    if ($memory -lt 6 -and -not $script:toldMemory) { # a PC with 8 GB can show less, because its graphics take some
        $script:toldMemory = $true
        $w.PageError.Text = "This PC has about $memory GB of memory, and the server needs one with 8. It may be very slow or not start at all. Choose Install again to try it anyway."
        $w.PageError.BringIntoView()
        return
    }
    $given.KeepAwake = $w.AwakePart.Visibility -eq 'Visible' -and $w.Awake.IsChecked
    $script:answers = $given + $script:wayAnswers
    Start-Work
})
$w.Back.Add_Click({
    if ($script:page -eq 'Vacuum') { Show-Page 'Router'; return } # "Install anyway"
    Show-Page $(switch ($script:page) { 'Form' { $script:way } 'Choice' { 'Router' } 'Router' { 'Vacuum' } default { 'Choice' } })
})
$window.Add_Closing({
    if ($script:worker -and -not $script:finished) {
        if ([Windows.MessageBox]::Show('Setup is still working. Stop it?', 'VacMITM setup', 'YesNo') -ne 'Yes') { $_.Cancel = $true; return }
        $ui.Cancel = $true
    }
})
# With settings already saved there is nothing to ask, so setup just finishes or repairs the install.
$window.Add_ContentRendered({
    if ($Router) {
        $ui.Name = Get-ConfigName
        if (-not $ui.Name) { [Windows.MessageBox]::Show('Install the server first.', 'VacMITM setup') | Out-Null; $window.Close(); return }
        $ui.Lan = Get-LanAddress; $ui.Address = Get-ServerAddress $ui.Name; $ui.Done = $true
        Show-Done
        $w.Heading.Text = 'Your router and the vacuum'; $w.Intro.Text = 'Do this once, before you pair the vacuum.'
        return
    }
    if (-not (Get-ConfigName) -or $script:worker) { return }
    $way = Get-SetupWay
    if ($way -ne 'Tailscale') {
        if ($Resume -and (Confirm-Docker)) { $script:answers = @{ DockerTerms = $true }; Start-Work } else { Show-SavedPage $way }
        return
    }
    $question = 'This server already has settings. Setup keeps them, checks every part and rebuilds the server. Continue?'
    if (-not (Test-Path $DockerApp)) {
        $question += "`n`nThis also installs Docker Desktop. Choosing Yes accepts Docker's terms: https://www.docker.com/legal/docker-subscription-service-agreement"
        $script:answers = @{ DockerTerms = $true }
    } elseif ($Resume) { Start-Work; return }
    if ([Windows.MessageBox]::Show($question, 'VacMITM setup', 'YesNo') -eq 'Yes') { Start-Work } else { $window.Close() }
})
$w.ShortName.Text = -join ('bcdfghjkmnpqrstvwxz23456789'.ToCharArray() | Get-Random -Count 4) # any free name will do
$vacuums = @(Get-Vacuums)
$group = ''
foreach ($name in @($Unknown, $Unlisted) + $vacuums) {
    $item = New-Object Windows.Controls.ComboBoxItem
    if ($name -isnot [string]) {
        if ($name.group -ne $group) {
            $group = $name.group
            $title = New-Object Windows.Controls.ComboBoxItem
            $title.Content = $group; $title.IsEnabled = $false; $title.FontSize = 12.5; $title.FontWeight = 'Bold'; $title.Padding = '10,10,10,3'
            $w.Vacuum.Items.Add($title) | Out-Null
        }
        $name = $name.name
    }
    $item.Content = $name; $item.Padding = '10,6'
    $w.Vacuum.Items.Add($item) | Out-Null
}
foreach ($entry in Get-Routers) {
    $item = New-Object Windows.Controls.ComboBoxItem
    $item.Content = $entry.name; $item.Tag = $entry
    $w.RouterBox.Items.Add($item) | Out-Null
}
$w.RouterBox.Add_SelectionChanged({ if ($w.RouterBox.SelectedItem) { Show-Router $w.RouterBox.SelectedItem.Tag } })
foreach ($prefix in 'Duck', 'Short', 'Domain') { $w["${prefix}Maker"].Tag = $prefix; $w["${prefix}Maker"].Add_SelectionChanged({ if (Get-ConfigName) { Show-Maker ([string]$this.Tag) } }) }
if ($minutes = Get-SleepMinutes) {
    $w.AwakePart.Visibility = 'Visible'
    $w.AwakeHint.Text = "It goes to sleep after $minutes minutes now, and then your vacuum's app and schedules stop working. The screen can still turn off.$(if (Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue) { ' Keep a laptop open, too: closing it often puts it to sleep.' })"
}
$w.Vacuum.Add_SelectionChanged({ if ($w.Vacuum.SelectedItem) { Show-Advice ([string]$w.Vacuum.SelectedItem.Content) } })
$w.AdviceLink.NavigateUri = $ReportsPage
$script:way = Get-SetupWay
Show-Page $(if ($script:way) { 'Form' } else { 'Vacuum' }) # with settings saved, this only stands behind the question above
if ($Resume) { $window.Topmost = $true; $window.Add_Activated({ $window.Topmost = $false }) }
$window.ShowDialog() | Out-Null
$only.ReleaseMutex()
