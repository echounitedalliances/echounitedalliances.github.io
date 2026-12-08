-- =====================================================================
--  Echo United Alliances -- who did what to each airline logo, and when
--
--  Every uploaded logo waits for an admin (68_airline_logos.sql). Until now
--  the only record of a decision was logo_reviews.decided_by: the deciding
--  admin's display name at the time -- which anyone can change, which two
--  people can share, and which the admin list did not even show.
--
--  Now:
--    logo_audit   an append-only log, one row per thing that happened to a
--                 logo: submitted, approved, rejected, superseded (a newer
--                 upload replaced a waiting one), withdrawn, removed. Each
--                 row names the account that did it, by id, with the name
--                 and email it had at that moment, so renaming later does
--                 not rewrite history. Written only by triggers; nobody,
--                 admins included, can edit or delete a row.
--    logo_reviews.decided_by_id   the deciding account, not just a name.
--    admin_logo_log()             the log, for every admin to read.
--    admin_logo_reviews_list()    now also says who decided each one.
-- =====================================================================

begin;

alter table public.logo_reviews add column if not exists decided_by_id uuid;

create table if not exists public.logo_audit (
    audit_id      bigserial primary key,
    at            timestamptz not null default now(),
    airline_uid   uuid,
    airline_name  text,
    review_id     bigint,
    event         text not null
                  check (event in ('submitted', 'approved', 'rejected', 'superseded', 'withdrawn', 'removed')),
    actor_id      uuid,          -- resonants.resonant_id; null when no one was signed in
    actor_name    text,          -- as it was at that moment
    actor_email   text,
    path          text,
    note          text
);

create index if not exists logo_audit_recent on public.logo_audit (at desc);

alter table public.logo_audit enable row level security;
revoke all on public.logo_audit from anon, authenticated;
revoke all on sequence public.logo_audit_audit_id_seq from anon, authenticated;

-- Whoever is signed in, as the log names them.
create or replace function public.echo_logo_actor(out actor_id uuid, out actor_name text, out actor_email text)
language sql stable security definer set search_path = public, pg_temp as $$
    select r.resonant_id, coalesce(nullif(r.display_name, ''), 'unnamed account'), r.email
      from public.resonants r
     where r.user_id = public.echo_current_user_id();
$$;
revoke all on function public.echo_logo_actor() from public, anon, authenticated;

create or replace function public.echo_logo_audit_write(
    p_airline uuid, p_review bigint, p_event text, p_path text, p_note text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    a record;
begin
    select * into a from public.echo_logo_actor();
    insert into public.logo_audit (airline_uid, airline_name, review_id, event,
                                   actor_id, actor_name, actor_email, path, note)
    values (p_airline, (select airline_name from public.airlines where uid = p_airline),
            p_review, p_event, a.actor_id, coalesce(a.actor_name, 'system'), a.actor_email, p_path, p_note);
end;
$$;
revoke all on function public.echo_logo_audit_write(uuid, bigint, text, text, text) from public, anon, authenticated;

-- A decision records the deciding account, whoever's code path made it.
create or replace function public.echo_logo_review_stamp()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
        new.decided_by_id := (select actor_id from public.echo_logo_actor());
    end if;
    return new;
end;
$$;

drop trigger if exists logo_review_stamp on public.logo_reviews;
create trigger logo_review_stamp before update of status on public.logo_reviews
    for each row execute function public.echo_logo_review_stamp();

create or replace function public.echo_logo_review_log()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if tg_op = 'INSERT' then
        perform public.echo_logo_audit_write(new.airline_uid, new.review_id, 'submitted', new.path, null);
    elsif new.status is distinct from old.status and new.status <> 'pending' then
        perform public.echo_logo_audit_write(new.airline_uid, new.review_id, new.status, new.path, new.decision_note);
    end if;
    return null;
end;
$$;

drop trigger if exists logo_review_log on public.logo_reviews;
create trigger logo_review_log after insert or update of status on public.logo_reviews
    for each row execute function public.echo_logo_review_log();

-- A published logo taken down: by its owner, or by an admin.
create or replace function public.echo_logo_removed_log()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    perform public.echo_logo_audit_write(old.airline_uid, null, 'removed', old.path, null);
    return null;
end;
$$;

drop trigger if exists airline_logo_removed_log on public.airline_logos;
create trigger airline_logo_removed_log after delete on public.airline_logos
    for each row execute function public.echo_logo_removed_log();

-- ---------------------------------------------------------------------
-- What happened before this file: rebuilt from logo_reviews, once.
-- Names are what decided_by held; the account behind them is unknown.
-- ---------------------------------------------------------------------
insert into public.logo_audit (at, airline_uid, airline_name, review_id, event, actor_id, actor_name, actor_email, path, note)
select l.submitted_at, l.airline_uid, a.airline_name, l.review_id, 'submitted',
       l.resonant_id, coalesce(nullif(r.display_name, ''), 'unnamed account'), r.email, l.path, null
  from public.logo_reviews l
  left join public.airlines a on a.uid = l.airline_uid
  left join public.resonants r on r.resonant_id = l.resonant_id
 where not exists (select 1 from public.logo_audit x where x.review_id = l.review_id and x.event = 'submitted');

insert into public.logo_audit (at, airline_uid, airline_name, review_id, event, actor_id, actor_name, actor_email, path, note)
select l.decided_at, l.airline_uid, a.airline_name, l.review_id, l.status,
       null, coalesce(l.decided_by, case when l.status in ('superseded', 'withdrawn') then 'owner' end),
       null, l.path, l.decision_note
  from public.logo_reviews l
  left join public.airlines a on a.uid = l.airline_uid
 where l.status <> 'pending' and l.decided_at is not null
   and not exists (select 1 from public.logo_audit x where x.review_id = l.review_id and x.event = l.status);

-- ---------------------------------------------------------------------
-- For admins
-- ---------------------------------------------------------------------
create or replace function public.admin_logo_log(p_limit int default 200)
returns table (at timestamptz, event text, airline_uid uuid, airline_name text, carrier_code text,
               division_code text, airline_slug text, review_id bigint, actor_name text,
               actor_email text, path text, note text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;
    return query
    select x.at, x.event, x.airline_uid, coalesce(a.airline_name, x.airline_name), a.carrier_code,
           a.division_code, a.airline_slug, x.review_id, x.actor_name, x.actor_email, x.path, x.note
      from public.logo_audit x
      left join public.airlines a on a.uid = x.airline_uid
     order by x.at desc, x.audit_id desc
     limit greatest(1, least(coalesce(p_limit, 200), 1000));
end;
$$;

revoke all on function public.admin_logo_log(int) from public, anon;
grant execute on function public.admin_logo_log(int) to authenticated;

-- The review list, now with who decided.
drop function if exists public.admin_logo_reviews_list(text);
create function public.admin_logo_reviews_list(p_status text default 'pending')
returns table (review_id bigint, airline_uid uuid, airline_name text, carrier_code text,
               division_code text, airline_slug text, submitted_by text, path text,
               current_path text, status text, submitted_at timestamptz,
               decided_at timestamptz, decision_note text, decided_by text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;
    return query
    select l.review_id, l.airline_uid, a.airline_name, a.carrier_code, a.division_code,
           a.airline_slug, r.display_name, l.path, al.path, l.status, l.submitted_at,
           l.decided_at, l.decision_note,
           case when d.resonant_id is not null
                then coalesce(nullif(d.display_name, ''), 'unnamed account') || coalesce(' · ' || d.email, '')
                else l.decided_by end
      from public.logo_reviews l
      left join public.airlines a on a.uid = l.airline_uid
      left join public.resonants r on r.resonant_id = l.resonant_id
      left join public.resonants d on d.resonant_id = l.decided_by_id
      left join public.airline_logos al on al.airline_uid = l.airline_uid
     where p_status = 'all' or l.status = p_status
     order by l.submitted_at desc
     limit 200;
end;
$$;

revoke all on function public.admin_logo_reviews_list(text) from public, anon;
grant execute on function public.admin_logo_reviews_list(text) to authenticated;

commit;
