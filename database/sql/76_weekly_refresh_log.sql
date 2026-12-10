-- =====================================================================
--  Echo United Alliances -- the weekly refresh: a log, and a button for admins
--
--  The weekly refresh runs by itself every evening. Since 10 December 2026
--  admins can also start one from the dashboard. A refresh is not free: it
--  uses about 35 minutes of a monthly compute allowance, rebuilds every
--  division's data, and loads this database -- which is on the free plan --
--  harder than anything else does. So the dashboard says when the last one
--  finished, and asks for confirmation inside four hours of it.
--
--  echo_weekly_log has one row when a refresh is asked for and one when it
--  finishes (database/weekly/4_finish.sql writes that one). Nobody reads or
--  writes it directly: only through the two admin functions below.
--
--  The request itself goes through public.echo_dispatch_weekly(source, by),
--  which is defined outside this repository because it holds the address of
--  the job it starts. Where it does not exist, the button says so rather
--  than failing obscurely.
-- =====================================================================

begin;

create table if not exists public.echo_weekly_log (
    event_id  bigint generated always as identity primary key,
    at        timestamptz not null default now(),
    kind      text not null check (kind in ('requested', 'finished')),
    -- For 'requested': 'admin' (the dashboard) or 'schedule' (the evening run).
    source    text,
    by_id     uuid references public.resonants(resonant_id) on delete set null
);
create index if not exists echo_weekly_log_kind_at_idx on public.echo_weekly_log (kind, at desc);

alter table public.echo_weekly_log enable row level security;
revoke all on public.echo_weekly_log from anon, authenticated;

-- The log begins today. The refresh that finished just before it existed is
-- written in, so the four-hour notice is right from the first click.
insert into public.echo_weekly_log (at, kind, source)
select timestamptz '2026-12-10 12:56:48+00', 'finished', 'history'
 where not exists (select 1 from public.echo_weekly_log where kind = 'finished');


-- What the dashboard shows. "running" is a best guess, since the job reports
-- back only when it finishes: a request with no finish after it, under 75
-- minutes old, that the job would not have skipped. The evening run skips
-- itself inside four hours of a finished refresh; one asked for from the
-- dashboard never does.
create or replace function public.admin_weekly_status()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
    v_finish  timestamptz;
    v_req     public.echo_weekly_log;
    v_by      text;
    v_running boolean := false;
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;

    select max(l.at) into v_finish from public.echo_weekly_log l where l.kind = 'finished';
    select * into v_req from public.echo_weekly_log l
     where l.kind = 'requested' order by l.at desc limit 1;

    if v_req.event_id is not null then
        select coalesce(nullif(trim(r.display_name), ''),
                        nullif(trim(concat_ws(' ', r.given_name, r.family_name)), ''))
          into v_by
          from public.resonants r where r.resonant_id = v_req.by_id;
        v_running := v_req.at > coalesce(v_finish, '-infinity'::timestamptz)
                 and v_req.at > now() - interval '75 minutes'
                 and (v_req.source = 'admin'
                      or v_finish is null
                      or v_finish < v_req.at - interval '4 hours');
    end if;

    return jsonb_build_object(
        'now',               now(),
        'last_finished_at',  v_finish,
        'finished_last_24h', (select count(*) from public.echo_weekly_log l
                               where l.kind = 'finished' and l.at > now() - interval '24 hours'),
        'last_request',      case when v_req.event_id is null then null else
                               jsonb_build_object('at', v_req.at, 'source', v_req.source, 'by', v_by) end,
        'running',           v_running,
        'can_start',         to_regprocedure('public.echo_dispatch_weekly(text,uuid)') is not null
    );
end;
$$;

revoke all on function public.admin_weekly_status() from public, anon;
grant execute on function public.admin_weekly_status() to authenticated;


-- Start one. p_confirm_recent must be true inside four hours of the last
-- finished refresh: the dashboard asks first, and this holds the line for any
-- other caller. Two admins clicking at once, or one clicking twice, would
-- queue a second full refresh behind the first, so a refresh still running
-- refuses another outright.
create or replace function public.admin_start_weekly(p_confirm_recent boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
    v_status jsonb;
    v_finish timestamptz;
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;
    if to_regprocedure('public.echo_dispatch_weekly(text,uuid)') is null then
        raise exception 'Starting a refresh from the dashboard is not set up on this database.'
            using errcode = 'feature_not_supported';
    end if;

    -- One decision at a time, so two clicks cannot both see "not running".
    perform pg_advisory_xact_lock(hashtext('public.admin_start_weekly'));

    v_status := public.admin_weekly_status();
    if (v_status->>'running')::boolean then
        raise exception 'A refresh was asked for at % UTC and is probably still running. Give it until it finishes.',
            to_char(((v_status->'last_request'->>'at')::timestamptz) at time zone 'UTC', 'HH24:MI')
            using errcode = 'lock_not_available';
    end if;

    v_finish := (v_status->>'last_finished_at')::timestamptz;
    if v_finish > now() - interval '4 hours' and not coalesce(p_confirm_recent, false) then
        raise exception 'The last refresh finished at % UTC, under four hours ago. Confirm to start another anyway.',
            to_char(v_finish at time zone 'UTC', 'HH24:MI')
            using errcode = 'check_violation';
    end if;

    perform public.echo_dispatch_weekly('admin', public.echo_current_resonant());
    return jsonb_build_object('requested_at', now());
end;
$$;

revoke all on function public.admin_start_weekly(boolean) from public, anon;
grant execute on function public.admin_start_weekly(boolean) to authenticated;

commit;
