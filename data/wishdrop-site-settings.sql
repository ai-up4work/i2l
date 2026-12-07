-- data/wishdrop-site-settings.sql
--
-- Small key/value settings saved from the admin (Super Admin -> Store lookup):
--   'scrape-limits' : ScraperAPI / lookup time limits
--   'link-stores'   : the "stores you can shop from" list shown to shoppers
--                     (names, links, logos, show/hide, disclaimer text)
--
-- Until a row is saved the app uses its built-in defaults, so running this
-- changes nothing by itself. Read and written only by the server with the
-- service role; RLS is on with no policies, so the browser cannot touch it.
--
-- Safe to run more than once.

create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by_name text
);

alter table public.site_settings enable row level security;

notify pgrst, 'reload schema';
