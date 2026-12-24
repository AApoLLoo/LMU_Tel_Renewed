# Runs everything on this PC, then opens the app: database, server, site. `-Stop` stops the three, `-Export` writes the whole database to export.jsonl.
# Data and generated secrets stay in %LOCALAPPDATA%\FBT Local, never in the repository.
param([switch]$Stop, [switch]$Export)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$local = "$env:LOCALAPPDATA\FBT Local"
$data = "$local\pg"
$dbPort = 54329
$pg = Get-ChildItem "$env:USERPROFILE\.theseus\postgresql\*\bin" -ErrorAction SilentlyContinue | Select-Object -Last 1 -ExpandProperty FullName
if (-not $pg) { throw "PostgreSQL introuvable dans $env:USERPROFILE\.theseus : lance une fois 'cargo test -p fbt-server' dans bridge-rs." }

function Test-Port($port) { [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) }
function Wait-Port($port, $what) {
  foreach ($i in 1..60) { if (Test-Port $port) { return }; Start-Sleep -Milliseconds 500 }
  throw "$what ne demarre pas : voir les journaux dans $local"
}
function New-Secret {
  $b = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  -join ($b | ForEach-Object { $_.ToString('x2') })
}
# Only a process this script started: its id and its start time were written down.
function Stop-Mine($name) {
  $f = "$local\$name.pid"
  if (-not (Test-Path $f)) { return }
  $id, $ticks = (Get-Content $f) -split ' '
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and "$($p.StartTime.Ticks)" -eq $ticks) { Stop-Process -Id $id -Force }
  Remove-Item $f
}
function Start-Mine($name, $exe, $arguments, $dir) {
  $p = Start-Process $exe -ArgumentList $arguments -WorkingDirectory $dir -WindowStyle Hidden -PassThru -RedirectStandardOutput "$local\$name.log" -RedirectStandardError "$local\$name.err.log"
  Set-Content "$local\$name.pid" "$($p.Id) $($p.StartTime.Ticks)"
}

if ($Stop) {
  Stop-Mine 'site'
  Stop-Mine 'server'
  if (Test-Path "$data\postmaster.pid") { Start-Process "$pg\pg_ctl.exe" -ArgumentList "-D `"$data`" -m fast stop" -WindowStyle Hidden -Wait }
  'Tout est arrete.'
  return
}

New-Item -ItemType Directory -Force $local | Out-Null
foreach ($s in 'db', 'jwt') { if (-not (Test-Path "$local\$s.secret")) { [IO.File]::WriteAllText("$local\$s.secret", (New-Secret)) } }
$dbSecret = [IO.File]::ReadAllText("$local\db.secret")

if (-not (Test-Path "$data\PG_VERSION")) {
  $p = Start-Process "$pg\initdb.exe" -ArgumentList "-D `"$data`" -U fbt -E UTF8 --locale=C -A scram-sha-256 --pwfile=`"$local\db.secret`"" -WindowStyle Hidden -Wait -PassThru
  if ($p.ExitCode) { throw 'La base ne se cree pas.' }
}
if (-not (Test-Port $dbPort)) {
  Start-Process "$pg\pg_ctl.exe" -ArgumentList "-D `"$data`" -l `"$local\pg.log`" -o `"-p $dbPort -h 127.0.0.1`" start" -WindowStyle Hidden # no -Wait: it would wait for the database itself
  Wait-Port $dbPort 'La base'
}
if ($Export) {
  $env:DATABASE_URL = "postgres://fbt:$dbSecret@127.0.0.1:$dbPort/postgres"
  $env:JWT_SECRET = [IO.File]::ReadAllText("$local\jwt.secret")
  $env:SITE_ORIGIN = 'http://127.0.0.1:4173'
  try { & "$root\bridge-rs\target\release\fbt-server.exe" export "$local\export.jsonl" } finally { Remove-Item Env:DATABASE_URL, Env:JWT_SECRET, Env:SITE_ORIGIN }
  if ($LASTEXITCODE) { throw 'Export impossible.' }
  return
}
if (-not (Test-Port 8080)) {
  $env:DATABASE_URL = "postgres://fbt:$dbSecret@127.0.0.1:$dbPort/postgres"
  $env:JWT_SECRET = [IO.File]::ReadAllText("$local\jwt.secret")
  $env:SITE_ORIGIN = 'http://127.0.0.1:4173'
  Start-Mine 'server' "$root\bridge-rs\target\release\fbt-server.exe" '--' "$root\bridge-rs"
  Remove-Item Env:DATABASE_URL, Env:JWT_SECRET
  Wait-Port 8080 'Le serveur'
}
if (-not (Test-Port 4173)) {
  Start-Mine 'site' (Get-Command node.exe).Source 'node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort' "$root\site"
  Wait-Port 4173 'Le site'
}
$app = "$env:LOCALAPPDATA\FBT Bridge\fbt-bridge.exe"
if (Test-Path $app) { Start-Process $app } else { "Appli non installee : lance l'installeur, puis recommence." }
'Base, serveur et site en marche.'
