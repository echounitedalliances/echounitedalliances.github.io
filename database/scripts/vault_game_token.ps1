<#
.SYNOPSIS
    Put the scraper's game sign-in into Supabase Vault, or take it back out.

.DESCRIPTION
    An unattended run cannot keep the sign-in in divisions/.session, because
    that file lives on this laptop. It goes in Vault instead, which the
    database already uses for the admin webhook (41_admin_apply_notice.sql),
    and which the runner can reach with the database password it needs anyway.

    The refresh token ROTATES on every use: whatever renews it must write the
    new one back, or the next run is locked out. So the workflow pulls before
    the run and pushes after it.

    The token is never echoed, never passed on a command line (where it would
    show in the process list) and never written to a log. It goes to psql on
    standard input.

.EXAMPLE
    # Once, from this laptop, to seed Vault from the local sign-in:
    .\database\scripts\vault_game_token.ps1 -Push

.EXAMPLE
    # Write Vault's copy back into divisions/.session (what CI does first):
    .\database\scripts\vault_game_token.ps1 -Pull
#>
[CmdletBinding()]
param(
    [switch]$Push,
    [switch]$Pull,
    [string]$ConnectionString,
    [string]$SecretName = 'game_refresh_token'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path 'database/sql/01_schema.sql')) { throw "Run this from the repository root." }
if ($Push -eq $Pull) { throw "Choose one: -Push (laptop -> Vault) or -Pull (Vault -> laptop)." }

# Echo's password is in its own credential file. Without this, psql falls back
# to the shared pgpass.conf, which another project's tool overwrites, and the
# only symptom is "password authentication failed for user postgres".
. (Join-Path $PSScriptRoot 'echo_credentials.ps1')
Use-EchoCredentials

if (-not $ConnectionString) {
    $cfg = @{}
    foreach ($line in Get-Content 'database/connection.txt') {
        if ($line -match '^\s*#') { continue }
        if ($line -match '^\s*([A-Z_]+)\s*=\s*(.+?)\s*$') { $cfg[$Matches[1]] = $Matches[2] }
    }
    $ConnectionString = "host=$($cfg['DB_HOST']) port=$($cfg['DB_PORT']) dbname=$($cfg['DB_NAME']) user=$($cfg['DB_USER']) sslmode=require"
}
$psql = (Get-Command psql -ErrorAction SilentlyContinue).Source
if (-not $psql) {
    $psql = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
            Select-Object -Last 1 -ExpandProperty FullName
}
if (-not $psql) { throw "psql not found." }

$sessionFile = 'divisions/.session'

if ($Push) {
    if (-not (Test-Path $sessionFile)) {
        throw "No $sessionFile. Sign in first: python divisions/game_session.py login-paste"
    }
    $token = (Get-Content $sessionFile -Raw | ConvertFrom-Json).refresh_token
    if (-not $token) { throw "$sessionFile has no refresh_token." }

    if ($token -match '\$gt\$') { throw "The token contains the quoting tag; refusing to build SQL with it." }

    # Single-quoted here-string: PowerShell expands nothing, so the $gt$ dollar
    # quoting reaches Postgres intact. The token replaces the placeholder and
    # the whole statement goes to psql on STANDARD INPUT -- never an argument
    # (argv is visible in the process list) and never a file on disk.
    $template = @'
do $gt$
declare
    v_id  uuid;
    v_tok text := $gt_tok$__TOKEN__$gt_tok$;
begin
    select id into v_id from vault.secrets where name = '__NAME__';
    if v_id is null then
        perform vault.create_secret(v_tok, '__NAME__',
            'The scraper game sign-in. Rotates on every renewal; the weekly writes the new one back.');
        raise notice 'created';
    else
        perform vault.update_secret(v_id, v_tok);
        raise notice 'updated';
    end if;
end
$gt$;
'@
    $body = $template.Replace('__TOKEN__', $token).Replace('__NAME__', $SecretName)
    $body | & $psql $ConnectionString -X -q -v ON_ERROR_STOP=1 -f -
    if ($LASTEXITCODE -ne 0) { throw "Vault write failed." }
    Write-Host "The game sign-in is in Vault as '$SecretName'." -ForegroundColor Green
    Write-Host "divisions/.session is unchanged; this laptop still works as before."
}

if ($Pull) {
    $token = (& $psql $ConnectionString -X -t -A -q -c `
        "select decrypted_secret from vault.decrypted_secrets where name = '$SecretName'" 2>$null |
        Select-Object -Last 1)
    if (-not "$token".Trim()) { throw "Vault has no '$SecretName'. Seed it first with -Push." }
    $json = [ordered]@{ refresh_token = "$token".Trim(); user_id = $null; saved_at = [int][double]::Parse((Get-Date -UFormat %s)) }
    New-Item -ItemType Directory -Force (Split-Path $sessionFile) | Out-Null
    [IO.File]::WriteAllText((Join-Path (Get-Location) $sessionFile),
        ($json | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding $false))
    Write-Host "Wrote $sessionFile from Vault (token not shown)." -ForegroundColor Green
}
