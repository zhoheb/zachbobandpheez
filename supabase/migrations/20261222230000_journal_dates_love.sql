-- The daily journal, date ideas, and the "I love you more" counter.
-- Run once in the SQL editor, after 20261222210000_more_games.sql.

-- ---------------------------------------------------------------- journal
-- One prompt a day, written by one of you. You both answer it, and neither
-- can read the other's answer until they have written their own.

create table public.journal_prompts (
  day        date primary key default public.song_day(),
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  prompt     text not null check (char_length(btrim(prompt)) between 1 and 300),
  -- Who has answered so far. Kept up to date by a trigger, never by a browser.
  written    uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index journal_prompts_author on public.journal_prompts (author_id);

create table public.journal_entries (
  id         uuid primary key default gen_random_uuid(),
  day        date not null references public.journal_prompts (day) on delete cascade,
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  body       text not null check (char_length(btrim(body)) between 1 and 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (day, author_id)
);
create index journal_entries_author on public.journal_entries (author_id);

create trigger journal_prompts_touch before update on public.journal_prompts
  for each row execute function private.touch_updated_at();
create trigger journal_entries_touch before update on public.journal_entries
  for each row execute function private.touch_updated_at();

-- Marks the prompt as answered. This is also what tells the other person's
-- screen that something changed, without sending them the hidden answer.
create function private.journal_entry_saved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.journal_prompts p
  set written = case when new.author_id = any (p.written) then p.written else p.written || new.author_id end
  where p.day = new.day;
  return null;
end;
$$;
create trigger journal_entries_saved after insert or update on public.journal_entries
  for each row execute function private.journal_entry_saved();

-- ------------------------------------------------------------- date ideas
-- One shared list. Either of you can edit an idea or mark it done.

create table public.date_ideas (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  title      text not null check (char_length(btrim(title)) between 1 and 200),
  details    text check (char_length(details) <= 1000),
  place      text not null default 'together' check (place in ('together', 'apart')),
  done_on    date,
  created_at timestamptz not null default now()
);
create index date_ideas_newest on public.date_ideas (created_at desc);
create index date_ideas_author on public.date_ideas (author_id);

-- -------------------------------------------------------- "I love you more"
-- A row for each day somebody visits, with how often they pressed the button.

create table public.love_days (
  person_id uuid not null references public.profiles (id) on delete cascade,
  day       date not null,
  taps      smallint not null default 0 check (taps between 0 and 10),
  primary key (person_id, day)
);

create function public.record_visit()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_member();
  insert into public.love_days (person_id, day) values (auth.uid(), public.song_day())
  on conflict do nothing;
end;
$$;

-- Counts up to 10 presses a day. Returns how many you have used today.
create function public.love_you_more()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  used int;
begin
  perform private.require_member();
  insert into public.love_days as d (person_id, day, taps) values (auth.uid(), public.song_day(), 1)
  on conflict (person_id, day) do update set taps = least(d.taps + 1, 10)
  returning d.taps into used;
  return used;
end;
$$;

-- One point for everything either of you does here. Photos count up to 5 a
-- day, so one big upload doesn't settle the matter.
create function public.love_score()
returns table (person_id uuid, kind text, points int, this_week int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  zone constant text := 'America/New_York';
begin
  perform private.require_member();
  return query
    with things as (
      select author_id as who, 'notes' as kind, (created_at at time zone zone)::date as day, 1 as points
        from public.notes
      union all
      select uploader_id, 'photos', (created_at at time zone zone)::date, least(count(*), 5)::int
        from public.photos group by 1, 3
      union all
      select picker_id, 'songs', song_date, 1 from public.songs
      union all
      select author_id, 'journal', day, 1 from public.journal_prompts
      union all
      select author_id, 'journal', day, 1 from public.journal_entries
      union all
      select author_id, 'dates', (created_at at time zone zone)::date, 1 from public.date_ideas
      union all
      select p.id, 'games', (g.updated_at at time zone zone)::date, 1
        from public.games g join public.profiles p on g.public_state -> 'players' ? p.id::text
        where g.status = 'finished'
      union all
      select person_id, 'visits', day, 1 from public.love_days
      union all
      select person_id, 'taps', day, taps from public.love_days where taps > 0
    )
    select t.who, t.kind, sum(t.points)::int,
      coalesce(sum(t.points) filter (where t.day > public.song_day() - 7), 0)::int
    from things t group by t.who, t.kind;
end;
$$;

-- ------------------------------------------------------------ permissions

alter table public.journal_prompts enable row level security;
alter table public.journal_entries enable row level security;
alter table public.date_ideas      enable row level security;
alter table public.love_days       enable row level security;

revoke all on public.journal_prompts, public.journal_entries, public.date_ideas, public.love_days
from public, anon, authenticated;
grant all on public.journal_prompts, public.journal_entries, public.date_ideas, public.love_days
to service_role;

grant select on public.journal_prompts, public.journal_entries, public.date_ideas, public.love_days
to authenticated;
grant insert (prompt), update (prompt) on public.journal_prompts to authenticated;
grant insert (day, body), update (body) on public.journal_entries to authenticated;
grant insert (title, details, place), update (title, details, place, done_on), delete
  on public.date_ideas to authenticated;

create policy "Both of you can see prompts" on public.journal_prompts
  for select to authenticated using ((select private.is_member()));
create policy "Write the prompt for today" on public.journal_prompts
  for insert to authenticated
  with check (
    (select private.is_member())
    and author_id = (select auth.uid())
    and day = (select public.song_day())
  );
-- Once somebody has answered, the question stays as it was asked.
create policy "Change your prompt until someone answers" on public.journal_prompts
  for update to authenticated
  using ((select private.is_member()) and author_id = (select auth.uid()) and written = '{}')
  with check ((select private.is_member()) and author_id = (select auth.uid()));

-- You have until the end of the next day to answer. After that, both answers open.
create policy "Read answers once you have written yours" on public.journal_entries
  for select to authenticated
  using (
    (select private.is_member())
    and (
      author_id = (select auth.uid())
      or day < (select public.song_day()) - 1
      or exists (
        select 1 from public.journal_prompts p
        where p.day = journal_entries.day and (select auth.uid()) = any (p.written)
      )
    )
  );
create policy "Write your own answer" on public.journal_entries
  for insert to authenticated
  with check (
    (select private.is_member())
    and author_id = (select auth.uid())
    and day >= (select public.song_day()) - 1
  );
create policy "Edit your own answer" on public.journal_entries
  for update to authenticated
  using ((select private.is_member()) and author_id = (select auth.uid()))
  with check ((select private.is_member()) and author_id = (select auth.uid()));

create policy "Both of you can see date ideas" on public.date_ideas
  for select to authenticated using ((select private.is_member()));
create policy "Add date ideas" on public.date_ideas
  for insert to authenticated
  with check ((select private.is_member()) and author_id = (select auth.uid()));
create policy "Either of you can edit date ideas" on public.date_ideas
  for update to authenticated
  using ((select private.is_member())) with check ((select private.is_member()));
create policy "Delete your own date ideas" on public.date_ideas
  for delete to authenticated
  using ((select private.is_member()) and author_id = (select auth.uid()));

create policy "Both of you can see the love counter" on public.love_days
  for select to authenticated using ((select private.is_member()));

revoke all on function private.journal_entry_saved() from public, anon, authenticated;
revoke all on function public.record_visit(), public.love_you_more(), public.love_score()
from public, anon, authenticated;
grant execute on function public.record_visit(), public.love_you_more(), public.love_score() to authenticated;

-- Answers are left out on purpose. The prompt's own row changes instead.
alter publication supabase_realtime
  add table public.journal_prompts, public.date_ideas, public.love_days;
