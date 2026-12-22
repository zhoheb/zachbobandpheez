-- Foundation: tables, access rules, photo storage and live updates.
--
-- How access works
--   * A person has access only if they have a row in public.profiles.
--   * There are two slots in profiles, so a third person cannot be added.
--   * Browsers can never write to profiles. The two rows are added by hand
--     in the Supabase SQL editor (see SETUP.md).
--   * Signing in without a profile row shows nothing.

-- ---------------------------------------------------------------- helpers

-- Lives outside the public schema, so the web API does not expose it.
create schema private;

create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  slot         smallint not null unique check (slot in (1, 2)),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40)
);

-- True when the signed-in person is one of the two of you.
-- "security definer" lets it read profiles without tripping that table's rules.
create function private.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()));
$$;

-- The shared "today" for song of the day. To use another time zone, run
-- this statement again with a different name, such as 'America/Chicago'.
create function public.song_day()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/New_York')::date;
$$;

create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ----------------------------------------------------------------- tables
-- Content points at profiles with "restrict", so deleting an account by
-- accident is refused instead of erasing that person's photos and notes.

create table public.photos (
  id           uuid primary key default gen_random_uuid(),
  uploader_id  uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  storage_path text not null unique,
  caption      text check (char_length(caption) <= 500),
  taken_on     date,
  created_at   timestamptz not null default now(),
  -- Files live in a folder named after the person who uploaded them.
  constraint photos_path_in_own_folder
    check (split_part(storage_path, '/', 1) = uploader_id::text)
);
create index photos_newest on public.photos (created_at desc);
create index photos_uploader on public.photos (uploader_id);

create table public.notes (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  body       text not null check (char_length(btrim(body)) between 1 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index notes_newest on public.notes (created_at desc);
create index notes_author on public.notes (author_id);

create trigger notes_touch before update on public.notes
  for each row execute function private.touch_updated_at();

create table public.songs (
  id          uuid primary key default gen_random_uuid(),
  picker_id   uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  song_date   date not null default public.song_day(),
  track_id    bigint not null,
  title       text not null check (char_length(title) between 1 and 500),
  artist      text not null check (char_length(artist) between 1 and 500),
  album       text check (char_length(album) <= 500),
  artwork_url text not null check (artwork_url like 'https://%'),
  track_url   text not null check (track_url like 'https://%'),
  message     text check (char_length(message) <= 300),
  created_at  timestamptz not null default now(),
  unique (picker_id, song_date)
);
create index songs_newest on public.songs (song_date desc);

create table public.games (
  id           uuid primary key default gen_random_uuid(),
  type         text not null check (type in ('connect_four', 'gin_rummy')),
  status       text not null default 'waiting' check (status in ('waiting', 'active', 'finished')),
  created_by   uuid not null references public.profiles (id) on delete restrict,
  current_turn uuid references public.profiles (id) on delete restrict,
  public_state jsonb not null default '{}'::jsonb,
  version      integer not null default 0 check (version >= 0),
  winner_id    uuid references public.profiles (id) on delete restrict,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index games_recent on public.games (updated_at desc);

create trigger games_touch before update on public.games
  for each row execute function private.touch_updated_at();

create table public.game_hands (
  game_id   uuid not null references public.games (id) on delete cascade,
  player_id uuid not null references public.profiles (id) on delete restrict,
  cards     jsonb not null default '[]'::jsonb,
  primary key (game_id, player_id)
);

create table public.game_secrets (
  game_id uuid primary key references public.games (id) on delete cascade,
  stock   jsonb not null default '[]'::jsonb
);

-- ------------------------------------------------- who may touch what
-- Two locks. Grants say which actions exist at all for a browser, and
-- row-level security says which rows they apply to.

alter table public.profiles     enable row level security;
alter table public.photos       enable row level security;
alter table public.notes        enable row level security;
alter table public.songs        enable row level security;
alter table public.games        enable row level security;
alter table public.game_hands   enable row level security;
alter table public.game_secrets enable row level security;

-- Start from nothing, whatever this project's defaults were.
revoke all on
  public.profiles, public.photos, public.notes, public.songs,
  public.games, public.game_hands, public.game_secrets
from public, anon, authenticated;

revoke all on function public.song_day() from public, anon, authenticated;
revoke all on function private.is_member() from public, anon, authenticated;
revoke all on function private.touch_updated_at() from public, anon, authenticated;

grant usage on schema private to authenticated, service_role;
grant execute on function private.is_member() to authenticated, service_role;
grant execute on function public.song_day() to authenticated, service_role;

-- Trusted server code only. The secret key never goes in the website.
grant all on
  public.profiles, public.photos, public.notes, public.songs,
  public.games, public.game_hands, public.game_secrets
to service_role;

-- Browsers, once signed in. Listing columns stops anyone changing authors,
-- dates or ids. game_secrets is absent on purpose, and so is every kind of
-- write to games and game_hands.
grant select on
  public.profiles, public.photos, public.notes, public.songs,
  public.games, public.game_hands
to authenticated;

grant insert (storage_path, caption, taken_on), update (caption, taken_on), delete
  on public.photos to authenticated;
grant insert (body), update (body), delete
  on public.notes to authenticated;
grant insert (track_id, title, artist, album, artwork_url, track_url, message),
      update (track_id, title, artist, album, artwork_url, track_url, message), delete
  on public.songs to authenticated;

-- ----------------------------------------------------------- row rules

create policy "Both of you can see profiles" on public.profiles
  for select to authenticated using ((select private.is_member()));

create policy "Both of you can see photos" on public.photos
  for select to authenticated using ((select private.is_member()));
create policy "Add your own photos" on public.photos
  for insert to authenticated
  with check ((select private.is_member()) and uploader_id = (select auth.uid()));
create policy "Edit your own photos" on public.photos
  for update to authenticated
  using ((select private.is_member()) and uploader_id = (select auth.uid()))
  with check ((select private.is_member()) and uploader_id = (select auth.uid()));
create policy "Delete your own photos" on public.photos
  for delete to authenticated
  using ((select private.is_member()) and uploader_id = (select auth.uid()));

create policy "Both of you can see notes" on public.notes
  for select to authenticated using ((select private.is_member()));
create policy "Write your own notes" on public.notes
  for insert to authenticated
  with check ((select private.is_member()) and author_id = (select auth.uid()));
create policy "Edit your own notes" on public.notes
  for update to authenticated
  using ((select private.is_member()) and author_id = (select auth.uid()))
  with check ((select private.is_member()) and author_id = (select auth.uid()));
create policy "Delete your own notes" on public.notes
  for delete to authenticated
  using ((select private.is_member()) and author_id = (select auth.uid()));

-- A pick can be changed or removed until the day is over, then it is kept.
create policy "Both of you can see songs" on public.songs
  for select to authenticated using ((select private.is_member()));
create policy "Pick your song for today" on public.songs
  for insert to authenticated
  with check (
    (select private.is_member())
    and picker_id = (select auth.uid())
    and song_date = (select public.song_day())
  );
create policy "Change your song for today" on public.songs
  for update to authenticated
  using (
    (select private.is_member())
    and picker_id = (select auth.uid())
    and song_date = (select public.song_day())
  )
  with check (
    (select private.is_member())
    and picker_id = (select auth.uid())
    and song_date = (select public.song_day())
  );
create policy "Remove your song for today" on public.songs
  for delete to authenticated
  using (
    (select private.is_member())
    and picker_id = (select auth.uid())
    and song_date = (select public.song_day())
  );

create policy "Both of you can see games" on public.games
  for select to authenticated using ((select private.is_member()));

create policy "See only your own hand" on public.game_hands
  for select to authenticated
  using ((select private.is_member()) and player_id = (select auth.uid()));

-- game_secrets has no policy, so no browser can read it.

-- ------------------------------------------------------- photo storage
-- Private bucket, images only, 5 MB ceiling (the app aims for 400 KB).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create policy "Both of you can view photo files" on storage.objects
  for select to authenticated
  using (bucket_id = 'photos' and (select private.is_member()));
create policy "Upload to your own photo folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'photos'
    and (select private.is_member())
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Delete from your own photo folder" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'photos'
    and (select private.is_member())
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- -------------------------------------------------------- live updates
-- Row rules still apply to live messages. Hands and secrets are left out.

alter publication supabase_realtime
  add table public.photos, public.notes, public.songs, public.games;
