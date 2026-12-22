-- Connect Four, who's online, and song search.
-- Run once in the SQL editor, after 20261222000000_foundation.sql.

-- ----------------------------------------------------------- who's online
-- The two of you share one private channel, named "couple".

create policy "Both of you can see who is here" on realtime.messages
  for select to authenticated
  using (
    extension = 'presence'
    and (select realtime.topic()) = 'couple'
    and (select private.is_member())
  );
create policy "Both of you can say you are here" on realtime.messages
  for insert to authenticated
  with check (
    extension = 'presence'
    and (select realtime.topic()) = 'couple'
    and (select private.is_member())
  );

-- ------------------------------------------------------------ song search
-- Apple sends iPhone browsers to its Music app instead of answering, so the
-- database asks on their behalf. Only this one address can be called.

create extension if not exists http with schema extensions;

create function public.search_songs(term text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted text := left(btrim(term), 100);
  reply  extensions.http_response;
begin
  if not private.is_member() then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  if coalesce(wanted, '') = '' then
    return '[]'::jsonb;
  end if;

  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '6000');
    reply := extensions.http_get(
      'https://itunes.apple.com/search?media=music&entity=song&limit=8&term='
      || extensions.urlencode(wanted)
    );
  exception when others then
    raise exception 'search_unavailable';
  end;
  if reply.status <> 200 then
    raise exception 'search_unavailable';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'track_id',    song -> 'trackId',
      'title',       song -> 'trackName',
      'artist',      song -> 'artistName',
      'album',       song -> 'collectionName',
      'artwork_url', song -> 'artworkUrl100',
      'track_url',   song -> 'trackViewUrl'
    )), '[]'::jsonb)
    from jsonb_array_elements(reply.content::jsonb -> 'results') as song
    where song ? 'trackId' and song ? 'artworkUrl100' and song ? 'trackViewUrl'
  );
end;
$$;

-- ----------------------------------------------------------- connect four
-- public_state looks like:
--   players  [first player's id, second player's id]
--   board    42 numbers, top row first: 0 empty, 1 or 2 for whose disc
--   moves    every column played, in order (0 to 6)
--   line     the four winning squares, once somebody wins
--   gave_up  true when the game ended early
--
-- These functions are the only way to change a game. Each one locks the
-- game's row, so two taps at the same moment are handled one after the other.

-- One unfinished game of each kind at a time.
create unique index games_one_open_per_type on public.games (type) where status <> 'finished';

create function private.new_connect_four(first_player uuid, second_player uuid)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'players', jsonb_build_array(first_player, second_player),
    'board', to_jsonb(array_fill(0, array[42])),
    'moves', '[]'::jsonb
  );
$$;

-- The four squares through the last disc that make a win, or null.
create function private.connect_four_line(board int[], col int, row_ int, disc int)
returns int[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  step  int[];
  cells int[];
  c     int;
  r     int;
begin
  foreach step slice 1 in array array[[1, 0], [0, 1], [1, 1], [1, -1]] loop
    -- Walk back to the start of the run, then forward along it.
    c := col;
    r := row_;
    while c - step[1] between 0 and 6 and r - step[2] between 0 and 5
      and board[(r - step[2]) * 7 + (c - step[1]) + 1] = disc
    loop
      c := c - step[1];
      r := r - step[2];
    end loop;
    cells := '{}';
    while c between 0 and 6 and r between 0 and 5 and board[r * 7 + c + 1] = disc loop
      cells := cells || (r * 7 + c);
      c := c + step[1];
      r := r + step[2];
    end loop;
    if cardinality(cells) >= 4 then
      return cells;
    end if;
  end loop;
  return null;
end;
$$;

-- Starts a game, or returns the unfinished one if there already is one.
create function public.create_connect_four()
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  game public.games;
begin
  if not private.is_member() then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  insert into public.games (type, status, created_by)
  values ('connect_four', 'waiting', me)
  on conflict (type) where status <> 'finished' do nothing
  returning * into game;
  if game.id is null then
    select * into game from public.games where type = 'connect_four' and status <> 'finished';
  end if;
  return game;
end;
$$;

-- The person who joins goes first, so joining always gives them a move.
create function public.join_connect_four(game_id uuid)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  game public.games;
begin
  if not private.is_member() then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  select * into game from public.games g where g.id = join_connect_four.game_id for update;
  if game.id is null or game.type <> 'connect_four' then
    raise exception 'game_not_found';
  end if;
  if game.status <> 'waiting' or game.created_by = me then
    return game;
  end if;
  update public.games g
  set status = 'active',
      current_turn = me,
      public_state = private.new_connect_four(me, game.created_by),
      version = g.version + 1
  where g.id = game.id
  returning * into game;
  return game;
end;
$$;

create function public.play_connect_four(game_id uuid, col int, expected_version int)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  me      uuid := auth.uid();
  game    public.games;
  board   int[];
  disc    int;
  row_    int;
  winning int[];
  moves   jsonb;
  full_   boolean;
begin
  if not private.is_member() then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  select * into game from public.games g where g.id = play_connect_four.game_id for update;
  if game.id is null or game.type <> 'connect_four' then
    raise exception 'game_not_found';
  end if;
  if game.version is distinct from expected_version then
    raise exception 'out_of_date';
  end if;
  if game.status <> 'active' then
    raise exception 'game_not_active';
  end if;
  if game.current_turn is distinct from me then
    raise exception 'not_your_turn';
  end if;
  if col is null or col not between 0 and 6 then
    raise exception 'bad_column';
  end if;

  board := array(select v::int from jsonb_array_elements_text(game.public_state -> 'board') with ordinality as b(v, n) order by n);
  disc := case when game.public_state -> 'players' ->> 0 = me::text then 1 else 2 end;
  select max(r) into row_ from generate_series(0, 5) as r where board[r * 7 + col + 1] = 0;
  if row_ is null then
    raise exception 'column_full';
  end if;

  board[row_ * 7 + col + 1] := disc;
  moves := (game.public_state -> 'moves') || to_jsonb(col);
  winning := private.connect_four_line(board, col, row_, disc);
  full_ := jsonb_array_length(moves) = 42;

  update public.games g
  set public_state = g.public_state
        || jsonb_build_object('board', to_jsonb(board), 'moves', moves)
        || case when winning is null then '{}'::jsonb else jsonb_build_object('line', to_jsonb(winning)) end,
      version = g.version + 1,
      status = case when winning is not null or full_ then 'finished' else 'active' end,
      winner_id = case when winning is not null then me end,
      current_turn = case
        when winning is not null or full_ then null
        else (g.public_state -> 'players' ->> (2 - disc))::uuid
      end
  where g.id = game.id
  returning * into game;
  return game;
end;
$$;

-- Straight into a new game, with the other person going first this time.
-- If you both tap it, you both land in the same new game.
create function public.rematch_connect_four(game_id uuid)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_game public.games;
  game     public.games;
  first_   uuid;
  second_  uuid;
begin
  if not private.is_member() then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  select * into old_game from public.games g where g.id = rematch_connect_four.game_id;
  if old_game.id is null or old_game.type <> 'connect_four' then
    raise exception 'game_not_found';
  end if;
  if old_game.status <> 'finished' then
    return old_game;
  end if;
  first_ := (old_game.public_state -> 'players' ->> 1)::uuid;
  second_ := (old_game.public_state -> 'players' ->> 0)::uuid;

  insert into public.games (type, status, created_by, current_turn, public_state, version)
  values ('connect_four', 'active', auth.uid(), first_, private.new_connect_four(first_, second_), 1)
  on conflict (type) where status <> 'finished' do nothing
  returning * into game;
  if game.id is null then
    select * into game from public.games where type = 'connect_four' and status <> 'finished';
  end if;
  return game;
end;
$$;

-- Takes back an invitation nobody has joined, or gives up a game in progress.
create function public.leave_connect_four(game_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  game public.games;
begin
  if not private.is_member() then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  select * into game from public.games g where g.id = leave_connect_four.game_id for update;
  if game.id is null or game.type <> 'connect_four' then
    return;
  end if;
  if game.status = 'waiting' and game.created_by = me then
    delete from public.games g where g.id = game.id;
  elsif game.status = 'active' then
    update public.games g
    set status = 'finished',
        current_turn = null,
        version = g.version + 1,
        winner_id = (select p.id from public.profiles p where p.id <> me),
        public_state = g.public_state || '{"gave_up": true}'::jsonb
    where g.id = game.id;
  end if;
end;
$$;

-- Signed-in people only, and only the functions meant for the website.
revoke all on function
  public.search_songs(text),
  public.create_connect_four(),
  public.join_connect_four(uuid),
  public.play_connect_four(uuid, int, int),
  public.rematch_connect_four(uuid),
  public.leave_connect_four(uuid),
  private.new_connect_four(uuid, uuid),
  private.connect_four_line(int[], int, int, int)
from public, anon, authenticated;

grant execute on function
  public.search_songs(text),
  public.create_connect_four(),
  public.join_connect_four(uuid),
  public.play_connect_four(uuid, int, int),
  public.rematch_connect_four(uuid),
  public.leave_connect_four(uuid)
to authenticated;
