-- =====================================================================
--  Echo United Alliances -- keeping the Discord news small
--
--  Two limits the news job (database/scripts/discord_news.mjs) keeps, so the
--  news can never crowd out the weekly rescrape or the rest of Storage:
--
--    pictures   news-images stops growing at 950 MB. The job asks
--               news_images_bytes() before copying and, past the budget,
--               publishes stories without copying their pictures.
--               Storage (1 GB on the free plan) is separate from the
--               database's 500 MB, so pictures never touch the database.
--    messages   raw Discord messages are only needed while a post is being
--               put together. news_trim_messages() runs every pass: after
--               14 days a published message keeps only its ids (so a late
--               reply can still find the story it answers) and loses its
--               text and picture links; one that was never published is
--               deleted. Stories keep their own copy of the text.
-- =====================================================================

begin;

create or replace function public.news_images_bytes()
returns bigint
language sql stable security definer set search_path = public, storage, pg_temp as $$
    select coalesce(sum((metadata->>'size')::bigint), 0)
      from storage.objects
     where bucket_id = 'news-images';
$$;

revoke all on function public.news_images_bytes() from public, anon, authenticated;
grant execute on function public.news_images_bytes() to service_role;

create or replace function public.news_trim_messages(p_days int default 14)
returns table (blanked int, deleted int)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_cut timestamptz := now() - make_interval(days => greatest(p_days, 1));
    v_blanked int;
    v_deleted int;
begin
    update public.news_messages
       set content = '', attachments = '[]'::jsonb, author_name = null
     where story_id is not null and posted_at < v_cut
       and (content <> '' or attachments <> '[]'::jsonb or author_name is not null);
    get diagnostics v_blanked = row_count;

    delete from public.news_messages
     where story_id is null and outcome is not null and posted_at < v_cut;
    get diagnostics v_deleted = row_count;

    return query select v_blanked, v_deleted;
end;
$$;

revoke all on function public.news_trim_messages(int) from public, anon, authenticated;
grant execute on function public.news_trim_messages(int) to service_role;

commit;
