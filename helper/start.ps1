# Starts Echo's download helper on this computer and makes it reachable from your phone through a free
# Cloudflare quick tunnel (an https://….trycloudflare.com address). Stop both with Ctrl+C.
#
# The first run makes a secret token in helper\helper.key. Each run writes helper\connect.txt with a link
# that sets up Echo on a device in one tap. The tunnel address changes every time this starts, so open
# the new link on your phone after a restart.
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$keyFile = Join-Path $here 'helper.key'
$linkFile = Join-Path $here 'connect.txt'
$app = 'https://vikingkom.github.io/echo-listening-studio/'

if (-not (Test-Path $keyFile)) {
  $b = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  [IO.File]::WriteAllText($keyFile, (($b | ForEach-Object { $_.ToString('x2') }) -join ''))
}
$env:ECHO_HELPER_TOKEN = (Get-Content $keyFile -Raw).Trim()
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')

$helper = Start-Process node -ArgumentList "`"$here\server.js`"" -NoNewWindow -PassThru
Write-Host "Download helper started (process $($helper.Id)). Starting the Cloudflare tunnel..."
try {
  # cloudflared writes its log to stderr: in Windows PowerShell that must not count as an error
  $ErrorActionPreference = 'Continue'
  & cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8787 2>&1 | ForEach-Object {
    $line = "$_"
    if ($line -match '(https://[a-z0-9-]+\.trycloudflare\.com)') {
      $url = $Matches[1]
      $link = $app + '#helper=' + [Uri]::EscapeDataString($url) + '&token=' + $env:ECHO_HELPER_TOKEN
      [IO.File]::WriteAllText($linkFile, $link)
      Write-Host ''
      Write-Host "Helper address: $url"
      Write-Host "Setup link saved in $linkFile - open it on your phone to connect Echo."
      Write-Host ''
    } elseif ($line -match 'ERR|error') { Write-Host $line }
  }
} finally {
  Stop-Process -Id $helper.Id -ErrorAction SilentlyContinue
  Write-Host 'Download helper stopped.'
}
