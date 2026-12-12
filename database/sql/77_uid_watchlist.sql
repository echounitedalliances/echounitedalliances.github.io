-- =====================================================================
--  77  Watchlist of game accounts, checked by every daily update
-- ---------------------------------------------------------------------
--  Player uids (the game's permanent account id, which survives renames)
--  that admins want to know about -- e.g. an account that impersonated
--  an Echo division.
--
--  Every daily update ends (database/weekly/4_finish.sql) by calling
--  public.echo_watchlist_check(), which runs that day's roster -- every
--  published airline the scrape just merged -- against the list. Any
--  match posts one Discord message, listing every hit, through the same
--  webhook as airline claims (Vault 'claim_airline_webhook', see 54).
--  It alerts on every run while a match stays, by design: once a day.
--
--  Admin-only: RLS on with no policies and no grants, so neither the
--  site nor the public API can read who is on it. Entries are added
--  live, never in this file -- the repository is public. Add one:
--
--    insert into public.uid_watchlist (uid, reason) values
--      ('<uid>', '<why>');
-- =====================================================================

begin;

create table if not exists public.uid_watchlist (
    uid             uuid primary key,
    reason          text not null,
    added_at        timestamptz not null default now(),
    last_alerted_at timestamptz
);

alter table public.uid_watchlist enable row level security;
revoke all on public.uid_watchlist from public, anon, authenticated;

comment on table public.uid_watchlist is
    'Game player uids admins watch for; every daily update checks its roster against them and alerts on Discord (77).';

-- The first version fired from triggers on airlines; the daily check
-- replaces them (the merge also touches departing airlines, which a
-- trigger cannot tell from members).
drop trigger if exists airlines_watchlist_insert on public.airlines;
drop trigger if exists airlines_watchlist_update on public.airlines;
drop function if exists public.echo_watchlist_alert();


-- Returns how many watchlisted accounts are in Echo now. Sends the alert
-- itself when p_notify (the daily run); call it with false to just look.
create or replace function public.echo_watchlist_check(p_notify boolean default true)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_url   text;
    v_lines text;
    v_n     int;
begin
    select count(*),
           string_agg(format('**%s** in %s — `%s`%s%s',
                             coalesce(a.airline_name, 'unnamed airline'),
                             coalesce(nullif(a.division_code, ''), 'no division'),
                             a.uid, E'\n', w.reason), E'\n\n' order by a.airline_name)
      into v_n, v_lines
      from public.uid_watchlist w
      join public.airlines a on a.uid = w.uid and a.is_published;

    if v_n = 0 or not p_notify then
        return v_n;
    end if;

    update public.uid_watchlist w set last_alerted_at = now()
      from public.airlines a
     where a.uid = w.uid and a.is_published;

    begin
        select s.decrypted_secret into v_url
          from vault.decrypted_secrets s where s.name = 'claim_airline_webhook';
        if coalesce(v_url, '') <> '' then
            perform net.http_post(
                url     := v_url,
                body    := jsonb_build_object('embeds', jsonb_build_array(jsonb_build_object(
                               'title', format('Watchlisted account%s found in Echo',
                                               case when v_n > 1 then 's' else '' end),
                               'description', left(v_lines, 4000),
                               'color', 15548997,
                               'timestamp', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                           ))),
                headers := '{"Content-Type": "application/json"}'::jsonb
            );
        end if;
    exception when others then
        -- An alert is never worth failing the daily update over.
        raise warning 'watchlist alert not sent: %', sqlerrm;
    end;
    return v_n;
end;
$$;

revoke all on function public.echo_watchlist_check(boolean) from public, anon, authenticated;

commit;
