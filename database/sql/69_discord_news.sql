-- =====================================================================
--  Echo United Alliances -- news from #airlines-news on the EUA Discord
--
--  Players roleplay their airlines in #airlines-news: announcements, new
--  cabins, alliance moves, the occasional accident. From 8 December 2026 the
--  News page carries those posts too, beside VAFeed's.
--
--  A scheduled job (.github/workflows/discord-news.yml, running
--  database/scripts/discord_news.mjs) reads the channel every ten minutes:
--
--    news_messages   every message it has seen, so a post that arrives in
--                    three sends can be put back together. Never readable
--                    by the site: authors are stored, not published.
--    news_stories    one row per published story: the author's own words,
--                    lightly cleaned, with a headline, a category, the
--                    airline it is about when that airline is on our roster,
--                    and the pictures copied into Storage (Discord's own
--                    picture links expire after a day).
--
--  The job writes with a secret API key, as the service role, so neither
--  table grants a single write to the site's roles. The site reads stories
--  that are not hidden; an admin hides one with admin_set_news_hidden().
-- =====================================================================

begin;

create table if not exists public.news_messages (
    message_id     text primary key,          -- Discord snowflake
    channel_id     text not null,
    author_id      text not null,
    author_name    text,
    posted_at      timestamptz not null,
    edited_at      timestamptz,
    content        text not null default '',
    -- [{id, url, proxy_url, content_type, filename, width, height}]
    attachments    jsonb not null default '[]'::jsonb,
    reply_to       text,                      -- the message this one replies to
    story_id       uuid,                      -- set once grouped into a story
    -- 'story' (published), 'short', 'chatter', 'opted-out'
    outcome        text,
    seen_at        timestamptz not null default now()
);

create index if not exists news_messages_open
    on public.news_messages (author_id, posted_at) where outcome is null;

create table if not exists public.news_stories (
    story_id       uuid primary key default gen_random_uuid(),
    first_message  text not null unique,
    message_ids    text[] not null,
    posted_at      timestamptz not null,
    updated_at     timestamptz not null default now(),
    -- Kept for a byline the owner may want later; not granted to the site.
    author_id      text not null,
    author_name    text,
    headline       text not null,
    -- 'post' when the author wrote it, 'model' or 'rule' when it was added
    headline_from  text not null default 'post',
    -- Discord markdown, lightly cleaned; the page renders it safely.
    body           text not null,
    summary        text not null default '',
    category       text not null default 'Announcement',
    -- The airline the story is about, as the post names it, and our match.
    airline_named  text,
    airline_uid    uuid,
    images         text[] not null default '{}',
    follow_up_of   uuid references public.news_stories (story_id) on delete set null,
    is_incident    boolean not null default false,
    -- One line for the homepage notice. Never casualty figures.
    incident_note  text,
    hidden         boolean not null default false,
    hidden_by      text,
    hidden_at      timestamptz
);

create index if not exists news_stories_recent
    on public.news_stories (posted_at desc) where not hidden;

-- Where the job keeps its own state: when it started reading.
create table if not exists public.news_state (
    key    text primary key,
    value  text not null
);

alter table public.news_messages enable row level security;
alter table public.news_stories  enable row level security;
alter table public.news_state    enable row level security;

revoke all on public.news_messages from anon, authenticated;
revoke all on public.news_stories  from anon, authenticated;
revoke all on public.news_state    from anon, authenticated;

-- The site reads every column except who wrote it.
grant select (story_id, posted_at, updated_at, headline, body, summary, category,
              airline_named, airline_uid, images, follow_up_of, is_incident,
              incident_note, hidden)
   on public.news_stories to anon, authenticated;

drop policy if exists "news stories: visible ones" on public.news_stories;
create policy "news stories: visible ones"
    on public.news_stories for select to anon, authenticated
    using (not hidden or public.echo_is_admin());

-- Hide a story from the site, or bring it back. Admins only.
create or replace function public.admin_set_news_hidden(p_story uuid, p_hidden boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
    if not public.echo_is_admin() then
        raise exception 'Only an admin can hide or restore a story.' using errcode = '42501';
    end if;
    update public.news_stories
       set hidden = p_hidden,
           hidden_by = case when p_hidden then (select email from public.resonants
                                                 where user_id = public.echo_current_user_id())
                            end,
           hidden_at = case when p_hidden then now() end,
           updated_at = now()
     where story_id = p_story;
end;
$$;

revoke all on function public.admin_set_news_hidden(uuid, boolean) from public, anon;
grant execute on function public.admin_set_news_hidden(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Pictures: a public bucket only the job writes to
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('news-images', 'news-images', true, 3145728,
        array['image/webp', 'image/png', 'image/jpeg', 'image/gif'])
on conflict (id) do update
   set public = true,
       file_size_limit = excluded.file_size_limit,
       allowed_mime_types = excluded.allowed_mime_types;

commit;
