<#
.SYNOPSIS
    The weekly scrape: every Echo division, merged into the live database
    without touching an account, a booking or a member-site button.

.DESCRIPTION
    Run from the repository root. With the scraper's own game sign-in
    (python divisions/game_session.py login, once) the token renews itself;
    without it, put a fresh token from the app into divisions/.token first --
    it lasts about an hour. The whole run takes about fifteen minutes, most of
    it the database.

    What it does, and why each step is there -- every one of these was a real
    failure on 16 September 2026:

      1. Moves last week's airline folders aside, into divisions/.previous/.
         build_database.py loads EVERY folder it finds, so an airline that
         left or renamed itself would otherwise be loaded again as a member.

      2. Scrapes every division from the live rosters, with --force so
         existing airlines' new flights are fetched rather than kept.

      3. Retries, without --force, whatever the game's server refused. It
         answered 503 to 7 of 583 airlines under load; a second, gentler pass
         filled every one.

      4. Proves the scrape complete (divisions/check_scrape.py) and STOPS if it
         is not. Nothing below runs on a partial scrape.

      5. Builds the CSVs. Carrier codes are sticky: an airline keeps its code
         unless the player changed their in-game one.

      6. Resolves any new airport against the cached open datasets
         (backfill_airports.py --rebuild), so nothing already loaded moves.

      7. Stages, merges and refreshes (database/weekly/1..3). The merge is one
         transaction and refuses a scrape that looks partial; the refresh
         follows immediately, because until it has run the site is reading
         last week's views over this week's tables.

      7b. Writes the departure boards, timetables and airport carrier lists
         to Supabase Storage (export_schedule.py; the S3 keys are in .env),
         then empties the 209 MB of legs they came from (4_finish.sql). Since
         21 November 2026 the free plan only holds the legs, and
         flight_assignments, while this script runs.

      8. Writes the new carrier count into web/index.html, the one place the
         figure cannot be read live: it is what a link preview shows.

      9. Verifies everything the site reads.

    It never runs database/sql/02_load_from_csv.sql. That truncates with
    CASCADE and would empty every account and booking.

.EXAMPLE
    .\database\scripts\weekly.ps1

.EXAMPLE
    # the scrape finished but the load failed: load what is on disk again
    .\database\scripts\weekly.ps1 -SkipScrape
#>
[CmdletBinding()]
param(
    [string]$ConnectionString,
    [switch]$SkipScrape
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path 'database/sql/01_schema.sql')) {
    throw "Run this from the repository root."
}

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

$python = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $python) { throw "python not found." }

$env:PGCLIENTENCODING = 'UTF8'
$env:PYTHONIOENCODING = 'utf-8'

# Echo's password is in its own credential file, not psql's shared one, which
# another project's tool can overwrite -- see echo_credentials.ps1. Checked
# before the scrape, so a missing password stops the run before an hour-long
# token is spent on a scrape that could never be loaded.
. (Join-Path $PSScriptRoot 'echo_credentials.ps1')
Use-EchoCredentials

# Eos opened 2 October 2026. A new division also needs a migration of its own
# (36_division_eos.sql was the first), or the merge refuses the scrape.
$divisions = @('aegis', 'aura', 'elion', 'elysium', 'eos', 'kyra', 'proxima', 'rhea', 'uzuri', 'vilis')

# Windows PowerShell turns anything a native program writes to stderr into a
# terminating error under ErrorActionPreference Stop -- and the scraper writes
# its progress there, and psql its notices. So native calls run with Continue
# in scope and are judged on their exit code, which is what actually says
# whether they worked.
function Invoke-Native([string]$Label, [scriptblock]$Command) {
    Write-Host ""
    Write-Host "==> $Label" -ForegroundColor Cyan
    $started = Get-Date
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $Command 2>&1 | ForEach-Object { Write-Host "    $_" }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    $secs = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
    if ($code -ne 0) {
        Write-Host "    FAILED (exit $code, ${secs}s)" -ForegroundColor Red
    } else {
        Write-Host "    ok (${secs}s)" -ForegroundColor Green
    }
    return $code
}

function Invoke-Sql([string]$Label, [string]$File) {
    $code = Invoke-Native $Label { & $psql $ConnectionString -X -q -v ON_ERROR_STOP=1 -f $File }
    if ($code -ne 0) { throw "$File failed. See above." }
}

# The game token. Since 9 December 2026 the scraper can hold its own sign-in
# (divisions/game_session.py, set up once with "login"): with divisions/.session
# present, a fresh token is fetched before every division, so a long run never
# outlives one. Without it, divisions/.token must hold a token captured by hand.
function Update-GameToken {
    if (-not (Test-Path 'divisions/.session')) { return }
    if ((Invoke-Native 'renewing the game token' { & $python divisions/game_session.py }) -ne 0) {
        throw ("The game sign-in could not be renewed. Run: python divisions/game_session.py login-paste " +
               "(sign in to livery.airline-simulator.com in a browser first; that script says how), " +
               "or capture a token by hand into divisions/.token and delete divisions/.session.")
    }
}

# --------------------------------------------------------------------- scrape
if (-not $SkipScrape) {
    Update-GameToken
    $stamp = Get-Date -Format 'yyyyMMdd-HHmm'
    Write-Host ""
    Write-Host "==> moving last week's airline folders to divisions/.previous/$stamp" -ForegroundColor Cyan
    foreach ($d in $divisions) {
        $members = "divisions/$d/members"
        if (-not (Test-Path $members)) { continue }
        $dest = "divisions/.previous/$stamp/$d"
        New-Item -ItemType Directory -Force $dest | Out-Null
        # Folders only: Proxima's members/ also holds a tracked file.
        Get-ChildItem $members -Directory | Move-Item -Destination $dest
        Copy-Item "divisions/$d/members.json" "divisions/.previous/$stamp/$d/members.json" -ErrorAction SilentlyContinue
    }
    Write-Host "    ok" -ForegroundColor Green

    foreach ($d in $divisions) {
        Update-GameToken
        [void](Invoke-Native "scraping $d" { & $python divisions/scrape_members.py --division $d --force --workers 4 })
    }
    # Whatever the server refused the first time. Without --force this keeps
    # everything already fetched and only fills the gaps.
    foreach ($d in $divisions) {
        Update-GameToken
        [void](Invoke-Native "filling gaps in $d" { & $python divisions/scrape_members.py --division $d --workers 2 })
    }
}

if ((Invoke-Native 'checking the scrape is complete' { & $python divisions/check_scrape.py }) -ne 0) {
    throw ("The scrape is incomplete, so nothing has been loaded. If the token expired, capture a " +
           "fresh one into divisions/.token and run again with -SkipScrape after re-scraping the " +
           "divisions named above, or run the whole thing again.")
}

# ----------------------------------------------------------------------- build
if ((Invoke-Native 'building the CSVs' { & $python database/scripts/build_database.py }) -ne 0) {
    throw "build_database.py failed."
}
if ((Invoke-Native 'resolving new airports' { & $python database/scripts/backfill_airports.py --rebuild }) -ne 0) {
    throw "backfill_airports.py failed."
}

# ------------------------------------------------------------------------ load
Invoke-Sql 'staging the scrape (nothing live changes)' 'database/weekly/1_stage.sql'
Invoke-Sql 'merging into the live tables'              'database/weekly/2_merge.sql'
Invoke-Sql 'rebuilding what the site reads'            'database/weekly/3_refresh.sql'

# The departure boards, timetables and airport carrier lists go to Storage as
# files, and only once they are there is mv_legs emptied: until then it is
# what they are written from (51_schedule_summaries.sql). A failed upload
# leaves the site on last week's files and the database 209 MB fuller than
# usual, never with a board that has nothing to read.
#
# On 8 December 2026 the full run crashed twice in Python itself (exit 127,
# then -1073741819, an access violation) just as the upload began, both times
# after every CSV was written; a second process uploading those same CSVs
# (--reuse) went through at once. So one retry from the CSVs comes first.
if ((Invoke-Native 'writing the boards and timetables to Storage' { & $python database/scripts/export_schedule.py }) -ne 0 -and
    (Invoke-Native 'uploading again from the CSVs just written' { & $python database/scripts/export_schedule.py --reuse }) -ne 0) {
    throw ("The upload failed, so mv_legs was left populated. Fix it (the keys are in .env), then run: " +
           "python database/scripts/export_schedule.py --reuse ; and then database/weekly/4_finish.sql")
}
Invoke-Sql 'emptying the legs'                         'database/weekly/4_finish.sql'

# ------------------------------------------------------------ link preview
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$count = (& $psql $ConnectionString -X -t -A -q -c "select count(*) from public.mv_airline_directory" 2>$null | Select-Object -Last 1)
$divs  = (& $psql $ConnectionString -X -t -A -q -c "select count(*) from public.divisions" 2>$null | Select-Object -Last 1)
$ErrorActionPreference = $previous
# The division count is spelled out, as the page's own headline is.
$words = @('Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve')
if ("$count".Trim() -match '^\d+$' -and "$divs".Trim() -match '^\d+$') {
    $n = [int]"$divs".Trim()
    $divWord = if ($n -lt $words.Count) { $words[$n] } else { "$n" }
    $html = [IO.File]::ReadAllText((Resolve-Path 'web/index.html'))
    $updated = [regex]::Replace($html, '\w+ divisions\. \d+ airlines\. One network\.', "$divWord divisions. $("$count".Trim()) airlines. One network.")
    if ($updated -ne $html) {
        [IO.File]::WriteAllText((Resolve-Path 'web/index.html'), $updated, (New-Object System.Text.UTF8Encoding $false))
        Write-Host ""
        Write-Host "==> web/index.html now says $("$count".Trim()) airlines" -ForegroundColor Cyan
    }
}

# ---------------------------------------------------------------------- verify
Write-Host ""
Write-Host "==> verifying everything the site reads" -ForegroundColor Cyan
& "$PSScriptRoot/verify.ps1" -ConnectionString $ConnectionString
if ($LASTEXITCODE -ne 0) { throw "The data is loaded but verification failed -- see above." }

Write-Host ""
Write-Host "Done. To publish the site with this week's figures:" -ForegroundColor Green
Write-Host "    npm --prefix web run publish"
# Publishing also rewrites the page for every division, airline and airport
# (web/scripts/prerender.mjs): -A on d/ and airports/ stages the pages of
# carriers and airports that have left, and the list adds the new ones.
Write-Host "    git add -A index.html 404.html assets brand sitemap.xml robots.txt published-pages.txt d airports"
Write-Host "    git add --pathspec-from-file=published-pages.txt"
Write-Host "    git add web/index.html database/reference/carrier_codes.json"
Write-Host "    git commit -m 'Weekly scrape'   and push"
