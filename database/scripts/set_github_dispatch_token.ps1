<#
.SYNOPSIS
    Store the GitHub token Supabase uses to start the Discord news job
    (70_news_dispatch_from_supabase.sql) in Supabase Vault.

.DESCRIPTION
    The token is read from GITHUB_DISPATCH_TOKEN in the repository's root .env
    file, which is gitignored, and is never printed. Run it again after
    making a new token: it replaces the stored one.

        .\database\scripts\set_github_dispatch_token.ps1

    The token should be fine-grained, limited to this one repository, with
    only "Actions: Read and write".
#>
$ErrorActionPreference = 'Stop'
$env:PGOPTIONS = '--client-min-messages=warning'

$token = $null
if (Test-Path '.env') {
    foreach ($line in Get-Content '.env') {
        if ($line -match '^\s*GITHUB_DISPATCH_TOKEN\s*=\s*(.+?)\s*$') { $token = $Matches[1].Trim('"', "'") }
    }
}
if (-not $token -or $token -notmatch '^(github_pat_|ghp_)') {
    throw "Put GITHUB_DISPATCH_TOKEN=github_pat_... in the repository's .env file first."
}

$cfg = @{}
foreach ($line in Get-Content 'database/connection.txt') {
    if ($line -match '^\s*#') { continue }
    if ($line -match '^\s*([A-Z_]+)\s*=\s*(.+?)\s*$') { $cfg[$Matches[1]] = $Matches[2] }
}
$p = if ($cfg['DB_PORT']) { $cfg['DB_PORT'] } else { '5432' }
$d = if ($cfg['DB_NAME']) { $cfg['DB_NAME'] } else { 'postgres' }
$conn = "postgresql://$($cfg['DB_USER'])@$($cfg['DB_HOST']):$p/$d`?sslmode=require"

$psql = (Get-Command psql -ErrorAction SilentlyContinue).Source
if (-not $psql) {
    $psql = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
            Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
. (Join-Path $PSScriptRoot 'echo_credentials.ps1')
Use-EchoCredentials

# The token goes in as a psql variable on stdin, so it is on no command line.
$sql = @"
\set ON_ERROR_STOP on
\set tok '$($token -replace "'", "''")'
select case
         when exists (select 1 from vault.secrets where name = 'github_dispatch_token')
         then (select vault.update_secret(id, :'tok') from vault.secrets where name = 'github_dispatch_token')::text
         else vault.create_secret(:'tok', 'github_dispatch_token', 'GitHub token that starts the Discord news workflow')::text
       end is not null as stored;
select public.echo_dispatch_news();
"@
$sql | & $psql $conn -X -q -At | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Storing the token failed.' }
Write-Host 'Token stored in Vault as github_dispatch_token, and the news job was started once to test it.' -ForegroundColor Green
Write-Host 'Check GitHub -> Actions -> News from Discord: a run started by "workflow_dispatch" should appear within a minute.'
