# Posts one Windows notification as Herdr: win-toast.ps1 <title> <subtitle> <message> [image]
# The texts arrive as arguments and go into the XML as text nodes, so nothing in them runs.
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$title, $subtitle, $message, $image = $args
# The id Herdr registers for its own notifications (HKCU\Software\Classes\AppUserModelId\Herdr.Desktop): sender name and icon.
# Windows drops a toast under an id it does not know without an error; then PowerShell's id still shows it.
$app = 'Herdr.Desktop'
if (-not (Test-Path "HKCU:\Software\Classes\AppUserModelId\$app")) { $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe' }
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text/><text/><text/></binding></visual></toast>")
$texts = $xml.GetElementsByTagName('text')
$texts.Item(0).InnerText = "$title"
$texts.Item(1).InnerText = "$subtitle"
$texts.Item(2).InnerText = "$message"
# Notifications draw only PNG, JPG or GIF. A bot's picture is SVG: draw it once with headless Edge into a PNG kept in %TEMP%.
if ($image -like '*.svg' -and (Test-Path -LiteralPath $image)) {
  $dir = "$env:TEMP\herdr-toast"
  $png = "$dir\" + [IO.Path]::GetFileNameWithoutExtension($image) + '.png'
  $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not (Test-Path -LiteralPath $png) -and $edge) {
    New-Item -ItemType Directory -Force $dir > $null
    "<style>*{margin:0}</style><img src='$(([Uri](Resolve-Path -LiteralPath $image).Path).AbsoluteUri)' width=256 height=256>" | Set-Content -Encoding utf8 "$dir\icon.html"
    Start-Process $edge -WindowStyle Hidden -ArgumentList '--headless', '--disable-gpu', '--no-first-run', "--user-data-dir=`"$dir\edge`"",
      '--default-background-color=00000000', '--hide-scrollbars', '--window-size=256,256', "--screenshot=`"$png`"", "`"$dir\icon.html`""
    # Edge leaves helper processes behind; wait for the file (up to 15 s), then stop only the Edges using this profile.
    for ($i = 0; $i -lt 30 -and -not (Test-Path -LiteralPath $png); $i++) { Start-Sleep -Milliseconds 500 }
    Start-Sleep -Milliseconds 300
    Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*$dir\edge*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  $image = if (Test-Path -LiteralPath $png) { $png } else { $null }
}
if ($image -and (Test-Path -LiteralPath $image)) {
  $img = $xml.CreateElement('image')
  $img.SetAttribute('placement', 'appLogoOverride')
  $img.SetAttribute('src', ([Uri](Resolve-Path -LiteralPath $image).Path).AbsoluteUri)
  $xml.GetElementsByTagName('binding').Item(0).AppendChild($img) > $null
}
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
