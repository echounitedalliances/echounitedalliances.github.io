-- =====================================================================
--  77  Watchlist of game accounts: alert the admins when one turns up
-- ---------------------------------------------------------------------
--  Player uids (the game's permanent account id, which survives renames)
--  that admins want to know about -- e.g. an account that impersonated
--  an Echo division. Whenever the weekly writes one of them into
--  public.airlines (new to Echo, or still here), the database posts a
--  Discord alert through the same webhook as airline claims
--  (Vault 'claim_airline_webhook', see 54).
--
--  One message per weekly run, listing every hit, and an account is
--  re-announced at most once every six days while it stays.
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
    'Game player uids admins watch for; a Discord alert fires when one appears in public.airlines (77).';



create or replace function public.echo_watchlist_alert()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    v_url   text;
    v_lines text;
    v_n     int;
begin
    with hits as (
        select distinct on (w.uid) w.uid, w.reason, n.airline_name, n.division_code
          from changed n
          join public.uid_watchlist w on w.uid = n.uid
         where w.last_alerted_at is null or w.last_alerted_at < now() - interval '6 days'
    ), marked as (
        update public.uid_watchlist w set last_alerted_at = now()
          from hits h where w.uid = h.uid
        returning w.uid
    )
    select count(*),
           string_agg(format('**%s** in %s — `%s`%s%s',
                             coalesce(h.airline_name, 'unnamed airline'),
                             coalesce(nullif(h.division_code, ''), 'no division'),
                             h.uid, E'\n', h.reason), E'\n\n')
      into v_n, v_lines
      from hits h join marked m on m.uid = h.uid;

    if coalesce(v_n, 0) = 0 then
        return null;
    end if;

    select s.decrypted_secret into v_url
      from vault.decrypted_secrets s where s.name = 'claim_airline_webhook';
    if v_url is null or v_url = '' then
        return null;
    end if;

    perform net.http_post(
        url     := v_url,
        body    := jsonb_build_object('embeds', jsonb_build_array(jsonb_build_object(
                       'title', format('Watchlisted account%s found in Echo', case when v_n > 1 then 's' else '' end),
                       'description', left(v_lines, 4000),
                       'color', 15548997,
                       'timestamp', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                   ))),
        headers := '{"Content-Type": "application/json"}'::jsonb
    );
    return null;
exception when others then
    -- An alert is never worth failing the weekly over.
    return null;
end;
$$;

revoke all on function public.echo_watchlist_alert() from public, anon, authenticated;

-- Statement-level, so a weekly that writes 700 airlines sends one message.
-- Postgres allows a transition table on one event per trigger, hence two.
drop trigger if exists airlines_watchlist_insert on public.airlines;
create trigger airlines_watchlist_insert
    after insert on public.airlines
    referencing new table as changed
    for each statement execute function public.echo_watchlist_alert();

drop trigger if exists airlines_watchlist_update on public.airlines;
create trigger airlines_watchlist_update
    after update on public.airlines
    referencing new table as changed
    for each statement execute function public.echo_watchlist_alert();

commit;
