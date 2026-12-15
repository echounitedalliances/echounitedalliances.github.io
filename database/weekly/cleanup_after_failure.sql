-- Run by weekly.ps1 when staging, the merge or the refresh fails.
--
-- A failed load used to leave its working copies behind: echo_stage (a full
-- second copy of the scrape, ~110 MB), a flight_assignments table that a
-- rolled-back copy had bloated (60 MB with no rows), and sometimes a filled
-- mv_legs. On 15 December 2026 that left the database at 500 MB of the free
-- plan's 500 overnight. Between runs all three are meant to be empty, and
-- every run rebuilds them from the start, so emptying them here loses
-- nothing: the live tables are either untouched (the merge is one
-- transaction) or already hold the new data.
drop schema if exists echo_stage cascade;
truncate public.flight_assignments;
refresh materialized view public.mv_legs with no data;
select pg_database_size(current_database()) / 1048576 as database_mb_after_cleanup;
