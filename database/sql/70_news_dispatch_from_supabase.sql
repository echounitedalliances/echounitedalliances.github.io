-- =====================================================================
--  Echo United Alliances -- Supabase starts the Discord news job
--
--  The news job (69_discord_news.sql) runs as a GitHub Actions workflow, and
--  GitHub's own schedule cannot be relied on: on 8 December 2026 the
--  ten-minute cron never fired once in its first hours, so posts in
--  #airlines-news waited until somebody started the job by hand.
--
--  So the database keeps the clock. Every ten minutes pg_cron asks GitHub,
--  through its API, to start the workflow (workflow_dispatch). The job itself
--  does not move: it still runs on GitHub with its own secrets.
--
--  The request needs a GitHub token that can do only that: a fine-grained
--  token on this one repository with "Actions: Read and write". It lives in
--  Supabase Vault as 'github_dispatch_token', set by
--  database/scripts/set_github_dispatch_token.ps1 -- never in this file.
--  With no token stored, the task does nothing.
--
--  GitHub's own schedule stays as a backup. Two starts close together are
--  harmless: the workflow runs one at a time and a pass publishes each post
--  once.
-- =====================================================================

begin;

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.echo_dispatch_news()
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
    v_token text;
begin
    select s.decrypted_secret into v_token
      from vault.decrypted_secrets s
     where s.name = 'github_dispatch_token';
    if v_token is null or v_token = '' then
        return;
    end if;

    perform net.http_post(
        url     := 'https://api.github.com/repos/echounitedalliances/echounitedalliances.github.io/actions/workflows/discord-news.yml/dispatches',
        body    := '{"ref":"main"}'::jsonb,
        headers := jsonb_build_object(
            'Authorization', 'Bearer ' || v_token,
            'Accept', 'application/vnd.github+json',
            'X-GitHub-Api-Version', '2022-11-28',
            'User-Agent', 'echo-united-alliances-news',
            'Content-Type', 'application/json'
        )
    );
end;
$$;

revoke all on function public.echo_dispatch_news() from public, anon, authenticated;

-- Replace any earlier copy of the task, then schedule it.
select cron.unschedule(jobid) from cron.job where jobname = 'discord-news';
select cron.schedule('discord-news', '*/10 * * * *', 'select public.echo_dispatch_news()');

commit;
