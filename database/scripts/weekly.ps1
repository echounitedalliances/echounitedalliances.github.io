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

     10. With -Publish, builds every prerendered page and pushes it, so an
         unattended run cannot leave the database ahead of the site.

    Two things it does for itself, because a daily unattended run has nobody
    watching: it waits for WAL to drop below 800 MB before the merge and before
    the refresh (disk, not the 500 MB dashboard figure, is what runs out), and
    it keeps only the newest divisions/.previous archive.

    It never runs database/sql/02_load_from_csv.sql. That truncates with
    CASCADE and would empty every account and booking.

.EXAMPLE
    .\database\scripts\weekly.ps1

.EXAMPLE
    # the scrape finished but the load failed: load what is on disk again
    .\database\scripts\weekly.ps1 -SkipScrape

.EXAMPLE
    # unattended: load and put the pages live in one go
    .\database\scripts\weekly.ps1 -Publish

.EXAMPLE
    # what the scheduled runner does: load, then publish separately with a
    # push token minted just for that step
    .\database\scripts\weekly.ps1
    .\database\scripts\weekly.ps1 -PublishOnly
#>
[CmdletBinding()]
param(
    [string]$ConnectionString,
    [switch]$SkipScrape,
    # Publish and push the site at the end, so an unattended run does not leave
    # the database ahead of the pages. Off by default: a person running this by
    # hand usually wants to look at the figures before the world does.
    [switch]$Publish,
    # Only publish and push: no scrape, no load, no verify. For a runner, which
    # loads first and then publishes in a second step with a FRESH push token --
    # the token it starts with expires after an hour, and a run with two WAL
    # waits can take longer than that.
    [switch]$PublishOnly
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

# ------------------------------------------------------------- WAL headroom
# On the free plan the binding limit is DISK -- database plus WAL, about
# 1.55 GB in practice -- not the 500 MB the dashboard shows. A big merge
# leaves WAL parked near max_wal_size, and WAL is only trimmed at a
# checkpoint, which an idle database skips: it does NOT come back down on its
# own between runs. On 8 December 2026 that ran the disk out mid-refresh
# ("No space left" from a pgsql_tmp spill) and the boards had nothing to read.
#
# Until 10 December 2026 the fix was a person watching the number and waiting.
# That cannot survive a daily unattended run, so the wait lives here now:
# before each heavy step, measure WAL and, while it is too high, provoke
# checkpoints and keep checking until there is room to write.
# Database PLUS WAL, in MB: the two together are what fills the disk. On 14
# Dec 2026 the guard looked at WAL alone (under 800 MB, so "room"), with the
# database at 478 MB after a merge; the refresh then ran the disk out twice.
function Get-WalMb {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $raw = (& $psql $ConnectionString -X -t -A -q -c `
        "select (coalesce((select sum(size) from pg_ls_waldir()),0) + pg_database_size(current_database()))/1048576" 2>$null | Select-Object -Last 1)
    $ErrorActionPreference = $previous
    if ("$raw".Trim() -match '^[0-9]+') { return [int][double]("$raw".Trim()) }
    return -1
}

function Wait-ForWal {
    param([int]$LimitMb = 1000, [int]$MaxMinutes = 45)

    $wal = Get-WalMb
    if ($wal -lt 0) {
        Write-Host "    (WAL size unreadable; going on)" -ForegroundColor Yellow
        return
    }
    if ($wal -le $LimitMb) { return }

    Write-Host ""
    Write-Host "==> waiting for database + WAL to fall below $LimitMb MB (now $wal MB)" -ForegroundColor Cyan
    $deadline = (Get-Date).AddMinutes($MaxMinutes)
    while ((Get-Date) -lt $deadline) {
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        # CHECKPOINT if this role may -- on Supabase it may not (no
        # pg_checkpoint; checked 10 December 2026), so in practice the tiny
        # write is what works: it gives the timed checkpoint (every 5 min,
        # checkpoint_timeout) something to do, and that recycles segments.
        # The first runner run waited 8.5 min here at 816 MB, then went on.
        & $psql $ConnectionString -X -q -c "checkpoint" *>$null
        & $psql $ConnectionString -X -q -c "analyze public.cabin_classes" *>$null
        $ErrorActionPreference = $previous
        Start-Sleep -Seconds 20
        $wal = Get-WalMb
        Write-Host "    database + WAL $wal MB" -ForegroundColor DarkGray
        if ($wal -ge 0 -and $wal -le $LimitMb) {
            Write-Host "    ok, there is room: going on" -ForegroundColor Green
            return
        }
    }
    throw ("Database + WAL is still $wal MB after $MaxMinutes min, over the $LimitMb MB limit. Loading now " +
           "risks running the disk out mid-refresh, which empties every departure board. Nothing " +
           "has been loaded, so the site is untouched: run again later, or move off the free plan.")
}

# Last week's folders are the only copy of what was on disk before this run,
# so one archive is kept as a way back. Everything older goes: a daily run
# would otherwise add about 574 MB a day for ever.
function Remove-OldPrevious {
    param([int]$Keep = 1)

    if (-not (Test-Path 'divisions/.previous')) { return }
    $all = @(Get-ChildItem 'divisions/.previous' -Directory | Sort-Object Name -Descending)
    if ($all.Count -le $Keep) { return }
    Write-Host ""
    Write-Host "==> pruning divisions/.previous (keeping the newest $Keep)" -ForegroundColor Cyan
    foreach ($old in ($all | Select-Object -Skip $Keep)) {
        Remove-Item $old.FullName -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "    removed $($old.Name)"
    }
}

# The game token. Since 9 December 2026 the scraper can hold its own sign-in
# (divisions/game_session.py, set up once with "login"): with divisions/.session
# present, a fresh token is fetched before every division, so a long run never
# outlives one. Without it, divisions/.token must hold a token captured by hand.
function Update-GameToken {
    if (-not (Test-Path 'divisions/.session')) { return }
    if ((Invoke-Native 'renewing the game token' { & $python divisions/game_session.py }) -ne 0) {
        throw ("The game sign-in could not be renewed. How to sign in again is in the script itself: " +
               "python divisions/game_session.py help")
    }
}

# --------------------------------------------------------------------- scrape
if (-not $SkipScrape -and -not $PublishOnly) {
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
    Remove-OldPrevious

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

if (-not $PublishOnly) {
    if ((Invoke-Native 'checking the scrape is complete' { & $python divisions/check_scrape.py }) -ne 0) {
        throw ("The scrape is incomplete, so nothing has been loaded. If the token expired, capture a " +
               "fresh one into divisions/.token and run again with -SkipScrape after re-scraping the " +
               "divisions named above, or run the whole thing again.")
    }

    # ------------------------------------------------------------------- build
    if ((Invoke-Native 'building the CSVs' { & $python database/scripts/build_database.py }) -ne 0) {
        throw "build_database.py failed."
    }
    if ((Invoke-Native 'resolving new airports' { & $python database/scripts/backfill_airports.py --rebuild }) -ne 0) {
        throw "backfill_airports.py failed."
    }

    # -------------------------------------------------------------------- load
    # A failure in any of these three now cleans up after itself (15 Dec 2026):
    # left behind, their working copies held the database at its 500 MB cap
    # until somebody emptied them by hand.
    try {
        Invoke-Sql 'staging the scrape (nothing live changes)' 'database/weekly/1_stage.sql'
        Wait-ForWal
        Invoke-Sql 'merging into the live tables'              'database/weekly/2_merge.sql'
        # 3_refresh builds mv_legs, the step that ran the disk out on 8 December 2026.
        Wait-ForWal
        Invoke-Sql 'rebuilding what the site reads'            'database/weekly/3_refresh.sql'
    } catch {
        $failure = $_
        Write-Host "The load failed; emptying its working copies so the database is not left full." -ForegroundColor Yellow
        $null = Invoke-Native 'cleaning up after the failed load' { & $psql $ConnectionString -X -q -v ON_ERROR_STOP=1 -f 'database/weekly/cleanup_after_failure.sql' }
        throw $failure
    }

    # The departure boards, timetables and airport carrier lists go to Storage
    # as files, and only once they are there is mv_legs emptied: until then it
    # is what they are written from (51_schedule_summaries.sql). A failed upload
    # leaves the site on last week's files and the database 209 MB fuller than
    # usual, never with a board that has nothing to read.
    #
    # Two processes, deliberately. Uploading in the same process that ran the
    # queries has crashed every single time it has been tried -- five runs on 8
    # and 10 December 2026, always an access violation the moment the upload
    # began, always after every file was built. Uploading from a fresh process
    # has never failed in those same five runs. Until 10 December the first was
    # the normal path and the second its retry, so every run crashed once on
    # its way through. Now the run only ever takes the half that works.
    if ((Invoke-Native 'reading the schedule out of the database' { & $python database/scripts/export_schedule.py --build-only }) -ne 0 -or
        (Invoke-Native 'uploading the boards and timetables to Storage' { & $python database/scripts/export_schedule.py --reuse }) -ne 0) {
        throw ("The upload failed, so mv_legs was left populated. Fix it (the keys are in .env), then run: " +
               "python database/scripts/export_schedule.py --reuse ; and then database/weekly/4_finish.sql")
    }
    Invoke-Sql 'emptying the legs'                         'database/weekly/4_finish.sql'
}

# ------------------------------------------------------------ link preview
$previous = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$count   = (& $psql $ConnectionString -X -t -A -q -c "select count(*) from public.mv_airline_directory" 2>$null | Select-Object -Last 1)
$divs    = (& $psql $ConnectionString -X -t -A -q -c "select count(*) from public.divisions" 2>$null | Select-Object -Last 1)
# Carried into the commit message, so `git log` reads as a record of the data.
$flights = (& $psql $ConnectionString -X -t -A -q -c "select count(*) from public.flights" 2>$null | Select-Object -Last 1)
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
# -PublishOnly follows a load that has already been verified, so not again.
if (-not $PublishOnly) {
    Write-Host ""
    Write-Host "==> verifying everything the site reads" -ForegroundColor Cyan
    & "$PSScriptRoot/verify.ps1" -ConnectionString $ConnectionString
    if ($LASTEXITCODE -ne 0) { throw "The data is loaded but verification failed -- see above." }
}

# --------------------------------------------------------------------- publish
# Without this the database moves ahead of the pages and the site quietly shows
# yesterday's figures, because every division, airline and airport page is
# prerendered. Only reached once verify.ps1 has passed.
if ($Publish -or $PublishOnly) {
    if ((Invoke-Native 'publishing the site' { & npm --prefix web run publish }) -ne 0) {
        throw "The publish failed. The data is loaded and verified, so just run the publish again."
    }
    # The diff is thousands of generated pages that nobody reads, so the
    # message carries the figures instead: `git log --oneline` then reads as a
    # record of how the alliance grew. No co-author line -- nobody wrote these.
    $subject = "Weekly data: {0} airlines, {1} flights, {2} divisions" -f `
        "$count".Trim(), ("{0:N0}" -f [int64]"$flights".Trim()), "$divs".Trim()
    # Where it ran, so a bad figure in the log leads to its run. The run
    # number only: the full URL names the repository the runner lives in, and
    # this message is public. Not the machine name either, for the same reason.
    $where = if ($env:GITHUB_RUN_ID) { "on GitHub Actions, run $env:GITHUB_RUN_ID" } else { "locally" }
    $what = if ($PublishOnly) {
        "Published by database/scripts/weekly.ps1 -PublishOnly, from data a separate run of it scraped, loaded and verified,"
    } else {
        "Scraped, loaded, verified and published by database/scripts/weekly.ps1"
    }
    $body = "{0} {1} at {2}. Unattended: no one reviewed these figures before they went live." -f `
        $what, $where, ([DateTimeOffset]::Now.ToString('yyyy-MM-dd HH:mm zzz'))
    $pushed = Invoke-Native 'committing and pushing the pages' {
        # New pages first: these are untracked, so only an explicit add finds
        # them. The list is what the publish just wrote.
        git add --pathspec-from-file=published-pages.txt
        # The build's own files, new ones included. The bundle's file names
        # carry a hash of their contents, so any change to the site's code
        # makes NEW files under assets/ -- which -u below (tracked files only)
        # never stages, while it does stage the OLD ones' deletion. index.html
        # would then load a file that is not in the repository, and the site
        # would be a blank page. Weekly runs alone never showed it -- the same
        # code builds the same file names -- until a code change did, on 10
        # December 2026, caught before it was pushed.
        git add -A -- assets brand index.html 404.html .nojekyll favicon.ico sitemap.xml robots.txt published-pages.txt
        # Then every tracked change, deletions included. -u is deliberate:
        # naming paths by hand missed the language prefixes (vi/ zh/ ko/ ...),
        # so when an airline left, its translated pages were deleted on disk but
        # never staged -- and that left the tree dirty, which makes the next
        # run's `git pull --rebase` refuse to start. That is how an unattended
        # job stops silently. -u also picks up web/index.html, the sticky
        # carrier codes, the airport reference, the reports and the rosters.
        # It assumes a checkout used only by this job: it would commit any
        # unrelated tracked edit sitting in the tree.
        git add -u
        # Whatever the staging above becomes, never commit an index.html whose
        # bundle is not in the commit: that is a blank site, published
        # unattended. Every asset it loads must be in the index (":path").
        $refs = [regex]::Matches([IO.File]::ReadAllText((Resolve-Path 'index.html')),
                                 'assets/[A-Za-z0-9._-]+\.(?:js|css)') |
                ForEach-Object { $_.Value } | Sort-Object -Unique
        foreach ($r in $refs) {
            git cat-file -e ":$r" 2>$null
            if ($LASTEXITCODE -ne 0) {
                Write-Output "index.html loads $r, which is not staged: refusing to publish a blank site"
                $global:LASTEXITCODE = 1
                return
            }
        }
        # --quiet says "no difference" through the exit code and prints nothing,
        # so it has to be read from $LASTEXITCODE, not from the output.
        git diff --cached --quiet
        if ($LASTEXITCODE -eq 0) {
            Write-Output "nothing to commit: the pages already match the data"
        } else {
            # Each step checked before the next: run back to back, a failed
            # commit or rebase would be followed by a push anyway, and only the
            # LAST exit code would be seen. `return` leaves the failing step's
            # code in $LASTEXITCODE, which is what Invoke-Native reports.
            git commit -q -m $subject -m $body
            if ($LASTEXITCODE -ne 0) { return }
            # Someone else pushes to this repo too, so rebase onto whatever is
            # there before pushing. This is safe only because the tree is clean
            # by now (git add -u above), which is what a rebase requires.
            git pull --rebase origin main
            if ($LASTEXITCODE -ne 0) { return }
            # HEAD, not a branch name: this laptop works on master, a runner's
            # checkout is on main, and both publish to main.
            git push origin HEAD:main
        }
    }
    if ($pushed -ne 0) {
        throw ("The pages are built but not pushed. Check `git status` (if a rebase stopped " +
               "half way, `git rebase --abort` first), then: git push origin HEAD:main")
    }
} else {
    Write-Host ""
    Write-Host "Done. To publish the site with this week's figures:" -ForegroundColor Green
    Write-Host "    npm --prefix web run publish"
}
# Publishing also rewrites the page for every division, airline and airport
# (web/scripts/prerender.mjs): -A on d/ and airports/ stages the pages of
# carriers and airports that have left, and the list adds the new ones.
Write-Host "    git add -A index.html 404.html assets brand sitemap.xml robots.txt published-pages.txt d airports"
Write-Host "    git add --pathspec-from-file=published-pages.txt"
Write-Host "    git add web/index.html database/reference/carrier_codes.json"
Write-Host "    git commit -m 'Weekly scrape'   and push"
