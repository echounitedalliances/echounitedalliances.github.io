-- =====================================================================
--  Echo United Alliances -- the owner of a claimed airline proposes its website
--
--  Member websites are the "Visit ..." button on a carrier's page, with the
--  notice a visitor reads before leaving (24_member_sites.sql), and until now
--  only an admin could add one (32_member_site_admin.sql). Now the member who
--  claimed the airline (54_airline_claims.sql) can propose it:
--
--    1. submit_airline_site() files the address, the site's name, what kind
--       of site it is and a line about it. Every one waits for an admin: an
--       address can lead anywhere, and the word filter (66) cannot read a
--       page. The filter's hits on the name and the line (not the address,
--       which its spam rule matches by design) are stored for the
--       admin to see, not used to refuse.
--    2. admin_decide_site_request() publishes it through the same functions
--       an admin's own edit uses -- so the grade ("We could not check it"
--       unless the admin checked) and the notice visitors read are the
--       admin's, written at approval. A website that already covered only
--       this airline is updated in place; otherwise a new one is made and
--       the airline moved onto it (a group site keeps its other carriers).
--    3. remove_airline_site() lets the owner take the button down again.
--
--  Nothing here writes member_sites or member_site_airlines except through
--  32's functions or the owner's removal, and the website_url mirror follows
--  as it does there.
-- =====================================================================

begin;

create table if not exists public.airline_site_requests (
    request_id     bigserial primary key,
    airline_uid    uuid not null references public.airlines (uid) on delete cascade,
    resonant_id    uuid not null,
    url            text not null check (length(url) <= 500),
    site_name      text not null check (length(site_name) between 1 and 80),
    kind           text not null check (kind in ('booking', 'brochure', 'aggregator', 'account')),
    about          text check (about is null or length(about) <= 500),
    flags          text[] not null default '{}',
    status         text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected', 'superseded', 'withdrawn')),
    submitted_at   timestamptz not null default now(),
    decided_at     timestamptz,
    decided_by_id  uuid,
    decision_note  text,
    site_slug      text      -- the member website an approval wrote
);

create unique index if not exists airline_site_requests_one_pending
    on public.airline_site_requests (airline_uid) where status = 'pending';
create index if not exists airline_site_requests_queue
    on public.airline_site_requests (status, submitted_at desc);

comment on table public.airline_site_requests is
    'Websites proposed by the members who claimed an airline, waiting for an admin (73_airline_site_requests.sql). Nobody reads or writes it except through the functions there.';

alter table public.airline_site_requests enable row level security;
revoke all on public.airline_site_requests from anon, authenticated;
revoke all on sequence public.airline_site_requests_request_id_seq from anon, authenticated;

-- ---------------------------------------------------------------------
-- Owner side
-- ---------------------------------------------------------------------
create or replace function public.submit_airline_site(
    p_airline_uid uuid,
    p_url         text,
    p_site_name   text,
    p_kind        text,
    p_about       text default null)
returns bigint
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
    v_url   text := nullif(btrim(coalesce(p_url, '')), '');
    v_name  text := nullif(btrim(coalesce(p_site_name, '')), '');
    v_kind  text := lower(nullif(btrim(coalesce(p_kind, '')), ''));
    v_about text := nullif(btrim(coalesce(p_about, '')), '');
    v_id    bigint;
begin
    if not public.echo_holds_airline(p_airline_uid) then
        raise exception 'You have not claimed this airline.' using errcode = 'insufficient_privilege';
    end if;
    if v_url is null or length(v_url) > 500 or not public.echo_is_site_address(v_url) then
        raise exception 'The address has to be a full https:// link, like https://example.com/.'
            using errcode = 'check_violation';
    end if;
    if v_name is null then
        raise exception 'Give the website a name.' using errcode = 'check_violation';
    end if;
    if length(v_name) > 80 then
        raise exception 'A website name is at most 80 characters.' using errcode = 'check_violation';
    end if;
    if v_kind is null or v_kind not in ('booking', 'brochure', 'aggregator', 'account') then
        raise exception 'Say what kind of website it is.' using errcode = 'check_violation';
    end if;
    if v_about is not null and length(v_about) > 500 then
        raise exception 'Keep the description to 500 characters.' using errcode = 'check_violation';
    end if;

    update public.airline_site_requests
       set status = 'superseded', decided_at = now()
     where airline_uid = p_airline_uid and status = 'pending';

    insert into public.airline_site_requests (airline_uid, resonant_id, url, site_name, kind, about, flags)
    values (p_airline_uid, public.echo_current_resonant(), v_url, v_name, v_kind, v_about,
            public.echo_moderation_hits(v_name || ' ' || coalesce(v_about, '')))
    returning request_id into v_id;
    return v_id;
end;
$$;

revoke all on function public.submit_airline_site(uuid, text, text, text, text) from public, anon;
grant execute on function public.submit_airline_site(uuid, text, text, text, text) to authenticated;

-- What the owner sees: the latest request per airline they hold.
create or replace function public.my_site_requests()
returns table (airline_uid uuid, url text, site_name text, kind text, about text, status text,
               submitted_at timestamptz, decided_at timestamptz, decision_note text)
language sql stable security definer set search_path = public, pg_temp as $$
    select distinct on (q.airline_uid)
           q.airline_uid, q.url, q.site_name, q.kind, q.about, q.status,
           q.submitted_at, q.decided_at, q.decision_note
      from public.airline_site_requests q
     where q.resonant_id = public.echo_current_resonant()
       and q.status in ('pending', 'rejected', 'approved')
     order by q.airline_uid, q.submitted_at desc;
$$;

revoke all on function public.my_site_requests() from public, anon;
grant execute on function public.my_site_requests() to authenticated;

-- Withdraw a waiting request and take the airline off its website, back to
-- "Contact airline for booking". A website left covering nobody is deleted;
-- a group site keeps its other carriers.
create or replace function public.remove_airline_site(p_airline_uid uuid)
returns void
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
    v_slug text;
    v_url  text;
begin
    if not public.echo_holds_airline(p_airline_uid) then
        raise exception 'You have not claimed this airline.' using errcode = 'insufficient_privilege';
    end if;
    update public.airline_site_requests set status = 'withdrawn', decided_at = now()
     where airline_uid = p_airline_uid and status = 'pending';

    select m.site_slug, s.url into v_slug, v_url
      from public.member_site_airlines m
      join public.member_sites s on s.site_slug = m.site_slug
     where m.airline_uid = p_airline_uid;
    if v_slug is null then
        return;
    end if;
    delete from public.member_site_airlines where airline_uid = p_airline_uid;
    update public.airlines set website_url = null
     where uid = p_airline_uid and website_url = v_url;
    delete from public.member_sites s
     where s.site_slug = v_slug
       and not exists (select 1 from public.member_site_airlines m where m.site_slug = v_slug);
end;
$$;

revoke all on function public.remove_airline_site(uuid) from public, anon;
grant execute on function public.remove_airline_site(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Admin side
-- ---------------------------------------------------------------------
create or replace function public.admin_site_requests_list(p_status text default 'pending')
returns table (request_id bigint, airline_uid uuid, airline_name text, carrier_code text,
               division_code text, airline_slug text, submitted_by text, url text,
               site_name text, kind text, about text, flags text[], status text,
               submitted_at timestamptz, decided_at timestamptz, decision_note text,
               decided_by text, current_site text, current_url text, current_shared boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;
    return query
    select q.request_id, q.airline_uid, a.airline_name, a.carrier_code, a.division_code,
           a.airline_slug, r.display_name, q.url, q.site_name, q.kind, q.about, q.flags,
           q.status, q.submitted_at, q.decided_at, q.decision_note,
           case when d.resonant_id is not null
                then coalesce(nullif(d.display_name, ''), 'unnamed account') || coalesce(' · ' || d.email, '')
           end,
           s.site_name, s.url,
           exists (select 1 from public.member_site_airlines m2
                    where m2.site_slug = s.site_slug and m2.airline_uid <> q.airline_uid)
      from public.airline_site_requests q
      left join public.airlines a on a.uid = q.airline_uid
      left join public.resonants r on r.resonant_id = q.resonant_id
      left join public.resonants d on d.resonant_id = q.decided_by_id
      left join public.member_site_airlines m on m.airline_uid = q.airline_uid
      left join public.member_sites s on s.site_slug = m.site_slug
     where p_status = 'all' or q.status = p_status
     order by q.submitted_at desc
     limit 200;
end;
$$;

revoke all on function public.admin_site_requests_list(text) from public, anon;
grant execute on function public.admin_site_requests_list(text) to authenticated;

-- Approving needs the two things only an admin can say: how far the site's
-- data can be trusted, and the notice a visitor reads before leaving for it.
create or replace function public.admin_decide_site_request(
    p_request_id bigint,
    p_approve    boolean,
    p_note       text default null,      -- to the owner, on a refusal
    p_data_grade text default 'unverified',
    p_data_note  text default null)      -- the notice visitors read
returns text
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
    v_row  public.airline_site_requests;
    v_slug text;
    v_alt  text;
    v_altl text;
begin
    if not public.echo_is_admin() then
        raise exception 'Admins only.' using errcode = 'insufficient_privilege';
    end if;
    select * into v_row from public.airline_site_requests where request_id = p_request_id for update;
    if v_row.request_id is null or v_row.status <> 'pending' then
        raise exception 'That website is no longer waiting.' using errcode = 'no_data_found';
    end if;

    if p_approve then
        -- The website this airline is on, if it covers nobody else: edit it
        -- rather than leave an orphan behind.
        select s.site_slug, s.alt_url, s.alt_label into v_slug, v_alt, v_altl
          from public.member_site_airlines m
          join public.member_sites s on s.site_slug = m.site_slug
         where m.airline_uid = v_row.airline_uid
           and not exists (select 1 from public.member_site_airlines m2
                            where m2.site_slug = m.site_slug and m2.airline_uid <> v_row.airline_uid);

        -- 32's own checks: name, address, kind, grade, a notice.
        v_slug := public.admin_save_member_site(
            v_slug, v_row.site_name, v_row.url, v_row.kind, p_data_grade, p_data_note,
            v_alt, v_altl, current_date);
        perform public.admin_set_airline_site(v_row.airline_uid, v_slug);
    end if;

    update public.airline_site_requests
       set status = case when p_approve then 'approved' else 'rejected' end,
           decided_at = now(),
           decided_by_id = public.echo_current_resonant(),
           decision_note = case when p_approve then null else nullif(btrim(coalesce(p_note, '')), '') end,
           site_slug = v_slug
     where request_id = p_request_id;
    return v_slug;
end;
$$;

revoke all on function public.admin_decide_site_request(bigint, boolean, text, text, text) from public, anon;
grant execute on function public.admin_decide_site_request(bigint, boolean, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Telling the admins: the claim webhook (54), as logos do (68)
-- ---------------------------------------------------------------------
create or replace function public.echo_notify_site_request()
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
                       'title', 'New website to review: ' || coalesce(v_airline, 'unknown carrier')
                                 || coalesce(' (' || v_code || ')', ''),
                       'description', 'Check the site, then publish it or turn it down in the admin dashboard.',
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

revoke all on function public.echo_notify_site_request() from public, anon, authenticated;

drop trigger if exists airline_site_requests_notify on public.airline_site_requests;
create trigger airline_site_requests_notify
    after insert on public.airline_site_requests
    for each row execute function public.echo_notify_site_request();

commit;
