-- =====================================================================
--  Echo United Alliances -- airline logos, uploaded by whoever claimed the airline
--
--  The game has logos, but not ones anybody can fetch: what it stores is one
--  player account's pile of uploads, and a livery's logo id does not map to
--  any file in it (divisions/API.md, query G, tested 11 September 2026). So
--  the site has drawn every carrier as two letters on its colour.
--
--  Now the member who claimed an airline (54_airline_claims.sql) can upload
--  its logo:
--
--    1. The browser shrinks the picture to at most 512 px as WebP and puts it
--       in the public Storage bucket airline-logos, at <airline uid>/<random>.webp.
--       Only an approved claimant of that airline may write under its folder,
--       and only PNG, WebP or JPEG up to 512 kB. No SVG: it can carry script.
--    2. submit_airline_logo() files it for review. A picture cannot be run
--       through the word filter (66), so EVERY logo waits for an admin --
--       the same Discord ping as held descriptions.
--    3. admin_decide_logo_review() publishes it into airline_logos, which the
--       site reads, or turns it down with a note the owner sees.
--
--  Files live in Storage (1 GB on the free plan, apart from the database's
--  500 MB); the database holds one short path per airline. A carrier that
--  leaves the group takes its logo row with it.
--
--  A pending upload sits at an unguessable address until it is decided; a
--  turned-down one is deleted from the bucket by the admin's browser.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- The bucket
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('airline-logos', 'airline-logos', true, 524288,
        array['image/png', 'image/webp', 'image/jpeg'])
on conflict (id) do update
   set public = true,
       file_size_limit = excluded.file_size_limit,
       allowed_mime_types = excluded.allowed_mime_types;

-- Does the signed-in account hold an approved claim on this airline?
create or replace function public.echo_holds_airline(p_airline_uid uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
    select exists (
        select 1
          from public.airline_claims c
          join public.resonants r on r.resonant_id = c.resonant_id
         where r.user_id = public.echo_current_user_id()
           and c.airline_uid = p_airline_uid
           and c.status = 'approved'
    );
$$;

revoke all on function public.echo_holds_airline(uuid) from public, anon;
grant execute on function public.echo_holds_airline(uuid) to authenticated;

-- A folder name that is not a uuid must fail the check, not the statement.
create or replace function public.echo_uuid_or_null(p text)
returns uuid
language plpgsql immutable as $$
begin
    return p::uuid;
exception when others then
    return null;
end;
$$;

drop policy if exists "airline logos: claimant uploads" on storage.objects;
create policy "airline logos: claimant uploads"
    on storage.objects for insert to authenticated
    with check (
        bucket_id = 'airline-logos'
        and public.echo_holds_airline(public.echo_uuid_or_null((storage.foldername(name))[1]))
    );

-- The owner may take back an upload of their own; an admin may delete any
-- (turning one down removes the file).
drop policy if exists "airline logos: claimant or admin deletes" on storage.objects;
create policy "airline logos: claimant or admin deletes"
    on storage.objects for delete to authenticated
    using (
        bucket_id = 'airline-logos'
        and (public.echo_is_admin()
             or public.echo_holds_airline(public.echo_uuid_or_null((storage.foldername(name))[1])))
    );

-- Listing is not needed by anyone (the paths are in the tables below), and a
-- public bucket serves files without a select policy.

-- ---------------------------------------------------------------------
-- The live logos, and the queue in front of them
-- ---------------------------------------------------------------------
create table if not exists public.airline_logos (
    airline_uid  uuid primary key references public.airlines (uid) on delete cascade,
    path         text not null check (path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$'),
    approved_at  timestamptz not null default now(),
    approved_by  text
);

comment on table public.airline_logos is
    'The logo each airline shows, a path in Storage bucket airline-logos. Written only by admin_decide_logo_review() and remove_airline_logo() (68_airline_logos.sql).';

alter table public.airline_logos enable row level security;
revoke all on public.airline_logos from anon, authenticated;
grant select (airline_uid, path) on public.airline_logos to anon, authenticated;
drop policy if exists "airline logos are public" on public.airline_logos;
create policy "airline logos are public" on public.airline_logos for select using (true);

create table if not exists public.logo_reviews (
    review_id      bigserial primary key,
    airline_uid    uuid not null references public.airlines (uid) on delete cascade,
    resonant_id    uuid not null,
    path           text not null,
    status         text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected', 'superseded', 'withdrawn')),
    submitted_at   timestamptz not null default now(),
    decided_at     timestamptz,
    decided_by     text,
    decision_note  text
);

create unique index if not exists logo_reviews_one_pending
    on public.logo_reviews (airline_uid) where status = 'pending';
create index if not exists logo_reviews_queue
    on public.logo_reviews (status, submitted_at desc);

alter table public.logo_reviews enable row level security;
revoke all on public.logo_reviews from anon, authenticated;

-- ---------------------------------------------------------------------
-- Owner side
-- ---------------------------------------------------------------------
create or replace function public.submit_airline_logo(p_airline_uid uuid, p_path text)
returns bigint
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
    v_resonant_id uuid;
    v_id bigint;
begin
    select resonant_id into v_resonant_id from public.resonants
     where user_id = public.echo_current_user_id();

    if not public.echo_holds_airline(p_airline_uid) then
        raise exception 'You have not claimed this airline.' using errcode = 'insufficient_privilege';
    end if;
    if p_path is null or split_part(p_path, '/', 1) <> p_airline_uid::text
       or p_path !~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$' then
        raise exception 'That is not an upload for this airline.' using errcode = 'check_violation';
    end if;
    if not exists (select 1 from storage.objects o
                    where o.bucket_id = 'airline-logos' and o.name = p_path) then
        raise exception 'The upload did not arrive. Try again.' using errcode = 'no_data_found';
    end if;

    update public.logo_reviews
       set status = 'superseded', decided_at = now()
     where airline_uid = p_airline_uid and status = 'pending';

    insert into public.logo_reviews (airline_uid, resonant_id, path)
    values (p_airline_uid, v_resonant_id, p_path)
    returning review_id into v_id;
    return v_id;
end;
$$;

revoke all on function public.submit_airline_logo(uuid, text) from public, anon;
grant execute on function public.submit_airline_logo(uuid, text) to authenticated;

-- What the owner sees: the latest review per airline they hold.
create or replace function public.my_logo_reviews()
returns table (airline_uid uuid, path text, status text, submitted_at timestamptz,
               decided_at timestamptz, decision_note text)
language sql stable security definer set search_path = public, pg_temp as $$
    select distinct on (l.airline_uid)
           l.airline_uid, l.path, l.status, l.submitted_at, l.decided_at, l.decision_note
      from public.logo_reviews l
      join public.resonants r on r.resonant_id = l.resonant_id
     where r.user_id = public.echo_current_user_id()
       and l.status in ('pending', 'rejected', 'approved')
     order by l.airline_uid, l.submitted_at desc;
$$;

revoke all on function public.my_logo_reviews() from public, anon;
grant execute on function public.my_logo_reviews() to authenticated;

-- Take the logo down (back to two letters). Returns the path, so the browser
-- can delete the file.
create or replace function public.remove_airline_logo(p_airline_uid uuid)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
    v_path text;
begin
    if not public.echo_holds_airline(p_airline_uid) and not public.echo_is_admin() then
        raise exception 'You have not claimed this airline.' using errcode = 'insufficient_privilege';
    end if;
    update public.logo_reviews set status = 'withdrawn', decided_at = now()
     where airline_uid = p_airline_uid and status = 'pending';
    delete from public.airline_logos where airline_uid = p_airline_uid returning path into v_path;
    return v_path;
end;
$$;

revoke all on function public.remove_airline_logo(uuid) from public, anon;
grant execute on function public.remove_airline_logo(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Admin side
-- ---------------------------------------------------------------------
create or replace function public.admin_logo_reviews_list(p_status text default 'pending')
returns table (review_id bigint, airline_uid uuid, airline_name text, carrier_code text,
               division_code text, airline_slug text, submitted_by text, path text,
               current_path text, status text, submitted_at timestamptz,
               decided_at timestamptz, decision_note text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;
    return query
    select l.review_id, l.airline_uid, a.airline_name, a.carrier_code, a.division_code,
           a.airline_slug, r.display_name, l.path, al.path, l.status, l.submitted_at,
           l.decided_at, l.decision_note
      from public.logo_reviews l
      left join public.airlines a on a.uid = l.airline_uid
      left join public.resonants r on r.resonant_id = l.resonant_id
      left join public.airline_logos al on al.airline_uid = l.airline_uid
     where p_status = 'all' or l.status = p_status
     order by l.submitted_at desc
     limit 200;
end;
$$;

revoke all on function public.admin_logo_reviews_list(text) from public, anon;
grant execute on function public.admin_logo_reviews_list(text) to authenticated;

-- Returns the path the browser should delete from the bucket, if any: the
-- turned-down upload, or the logo an approval replaced.
create or replace function public.admin_decide_logo_review(
    p_review_id bigint, p_approve boolean, p_note text default null)
returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
    v_row   public.logo_reviews;
    v_admin text;
    v_old   text;
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;
    select * into v_row from public.logo_reviews where review_id = p_review_id for update;
    if v_row.review_id is null or v_row.status <> 'pending' then
        raise exception 'That logo is no longer waiting.' using errcode = 'no_data_found';
    end if;
    select coalesce(display_name, 'admin') into v_admin from public.resonants
     where user_id = public.echo_current_user_id();

    update public.logo_reviews
       set status = case when p_approve then 'approved' else 'rejected' end,
           decided_at = now(), decided_by = v_admin,
           decision_note = nullif(btrim(coalesce(p_note, '')), '')
     where review_id = p_review_id;

    if not p_approve then
        return v_row.path;
    end if;

    select path into v_old from public.airline_logos where airline_uid = v_row.airline_uid;
    insert into public.airline_logos (airline_uid, path, approved_at, approved_by)
    values (v_row.airline_uid, v_row.path, now(), v_admin)
    on conflict (airline_uid) do update
       set path = excluded.path, approved_at = excluded.approved_at, approved_by = excluded.approved_by;
    return case when v_old is distinct from v_row.path then v_old end;
end;
$$;

revoke all on function public.admin_decide_logo_review(bigint, boolean, text) from public, anon;
grant execute on function public.admin_decide_logo_review(bigint, boolean, text) to authenticated;

-- ---------------------------------------------------------------------
-- Telling the admins: the claim webhook (54), as held descriptions do (66)
-- ---------------------------------------------------------------------
create or replace function public.echo_notify_logo_review()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_url     text;
    v_airline text;
    v_code    text;
begin
    select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'claim_airline_webhook';
    if v_url is null or v_url = '' then
        return new;
    end if;
    select a.airline_name, a.carrier_code into v_airline, v_code
      from public.airlines a where a.uid = new.airline_uid;
    perform net.http_post(
        url     := v_url,
        body    := jsonb_build_object('embeds', jsonb_build_array(jsonb_build_object(
                       'title', 'New logo to review: ' || coalesce(v_airline, 'unknown carrier')
                                 || coalesce(' (' || v_code || ')', ''),
                       'description', 'Publish it or turn it down in the admin dashboard.',
                       'color', 3447003,
                       'timestamp', to_char(new.submitted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                   ))),
        headers := '{"Content-Type": "application/json"}'::jsonb
    );
    return new;
exception when others then
    return new;
end;
$$;

revoke all on function public.echo_notify_logo_review() from public, anon, authenticated;

drop trigger if exists logo_reviews_notify on public.logo_reviews;
create trigger logo_reviews_notify
    after insert on public.logo_reviews
    for each row execute function public.echo_notify_logo_review();

commit;
