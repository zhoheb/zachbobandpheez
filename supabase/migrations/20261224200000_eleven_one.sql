-- 11:01, a card game.
-- Run once in the SQL editor, after 20261222230000_journal_dates_love.sql.
--
-- Cards are numbers 0 to 51, as in gin rummy: suit * 13 + rank, rank 0 for the
-- ace. So a rank of 1 is a two, 8 is a nine and 10 is a jack.
--
-- public_state: players, phase (draw | discard), stock (how many are left),
--   top (the discard on show), took, locked (turns left without the discards),
--   event (the last thing that happened), result (both hands, at the end)
-- game_hands:   cards, vault (your two), known (what you have seen in the other
--   Vault, by position), drew

alter table public.games drop constraint games_type_check;
alter table public.games add constraint games_type_check
  check (type in ('connect_four', 'gin_rummy', 'monopoly_deal', 'mastermind', 'eleven_one'));

-- Three of a kind, or three in a row of one suit with the ace low or high.
create function private.eleven_is_set(a int, b int, c int)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (a % 13 = b % 13 and b % 13 = c % 13)
    or (
      a / 13 = b / 13 and b / 13 = c / 13
      and (
        greatest(a, b, c) - least(a, b, c) = 2
        or (least(a, b, c) % 13 = 0 and a % 13 + b % 13 + c % 13 = 23)
      )
    );
$$;

-- Splits six cards into two sets of three, or returns null.
create function private.eleven_sets(cards jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  h int[] := array(select v::int from jsonb_array_elements_text(cards) as v order by v::int);
  r int[];
begin
  if cardinality(h) <> 6 then
    return null;
  end if;
  -- The first card is in one of the sets. Try every pair that could join it.
  for i in 2..5 loop
    for j in i + 1..6 loop
      r := array(select h[k] from generate_series(2, 6) as k where k not in (i, j) order by k);
      if private.eleven_is_set(h[1], h[i], h[j]) and private.eleven_is_set(r[1], r[2], r[3]) then
        return jsonb_build_array(jsonb_build_array(h[1], h[i], h[j]), to_jsonb(r));
      end if;
    end loop;
  end loop;
  return null;
end;
$$;

-- Two sets of three in the hand, plus a jack and an ace in the hand or Vault.
create function private.eleven_wins(hand jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.eleven_sets(hand -> 'cards') is not null
    and exists (select 1 from jsonb_array_elements_text((hand -> 'cards') || (hand -> 'vault')) as c where c::int % 13 = 10)
    and exists (select 1 from jsonb_array_elements_text((hand -> 'cards') || (hand -> 'vault')) as c where c::int % 13 = 0);
$$;

create function private.eleven_deal(game public.games, first_ uuid)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  second_ uuid := private.other_player(first_);
  deck    jsonb := private.shuffle((select jsonb_agg(c) from generate_series(0, 51) as c));
begin
  perform private.set_hand(game.id, first_, jsonb_build_object('cards', jsonb_path_query_array(deck, '$[0 to 5]'),
    'vault', jsonb_path_query_array(deck, '$[12 to 13]'), 'known', '[null, null]'::jsonb));
  perform private.set_hand(game.id, second_, jsonb_build_object('cards', jsonb_path_query_array(deck, '$[6 to 11]'),
    'vault', jsonb_path_query_array(deck, '$[14 to 15]'), 'known', '[null, null]'::jsonb));
  perform private.set_secret(game.id, jsonb_build_object(
    'discards', jsonb_path_query_array(deck, '$[16]'), 'stock', jsonb_path_query_array(deck, '$[17 to last]')));
  game.public_state := jsonb_build_object('players', jsonb_build_array(first_, second_),
    'phase', 'draw', 'stock', 35, 'top', deck -> 16, 'locked', 0);
  game.current_turn := first_;
  return game;
end;
$$;

create function private.play_eleven_one(game public.games, me uuid, action jsonb)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  s      jsonb := game.public_state;
  d      jsonb;
  them   uuid := private.other_player(me);
  phase  text := game.public_state ->> 'phase';
  what   text := action ->> 'do';
  mine   jsonb := private.get_hand(game.id, me);
  theirs jsonb := private.get_hand(game.id, them);
  card   jsonb;
  give   text := action ->> 'give';
  take   text := action ->> 'take';
  given  jsonb;
  taken  jsonb;
  winner uuid;
begin
  select stock into d from public.game_secrets where game_id = game.id;

  if what = 'draw' and phase = 'draw' then
    if action ->> 'from' = 'discard' and (s ->> 'locked')::int = 0 and jsonb_array_length(d -> 'discards') > 0 then
      card := d -> 'discards' -> -1;
      d := jsonb_set(d, '{discards}', (d -> 'discards') - -1);
      s := s || jsonb_build_object('took', card, 'top', d -> 'discards' -> -1,
        'event', jsonb_build_object('by', me, 'did', 'take', 'card', card));
    elsif action ->> 'from' = 'stock' then
      card := d -> 'stock' -> 0;
      d := jsonb_set(d, '{stock}', (d -> 'stock') - 0);
      -- When the pile runs out, everything under the top discard is shuffled back in.
      if jsonb_array_length(d -> 'stock') = 0 then
        d := jsonb_build_object('stock', private.shuffle((d -> 'discards') - -1),
          'discards', jsonb_build_array(d -> 'discards' -> -1));
      end if;
      s := s || jsonb_build_object('stock', jsonb_array_length(d -> 'stock'),
        'event', jsonb_build_object('by', me, 'did', 'draw'));
    else
      raise exception 'not_allowed';
    end if;
    mine := mine || jsonb_build_object('cards', (mine -> 'cards') || card, 'drew', card);
    game.public_state := jsonb_set(s, '{phase}', '"discard"');
    perform private.set_hand(game.id, me, mine);
    perform private.set_secret(game.id, d);
    return game;

  elsif what = 'discard' and phase = 'discard' then
    card := action -> 'card';
    if jsonb_typeof(card) is distinct from 'number' or not (mine -> 'cards') @> jsonb_build_array(card) or card = s -> 'took' then
      raise exception 'not_allowed';
    end if;
    mine := (mine - 'drew') || jsonb_build_object('cards',
      (select jsonb_agg(c) from jsonb_array_elements(mine -> 'cards') as c where c <> card));
    d := jsonb_set(d, '{discards}', (d -> 'discards') || card);
    s := (s - 'took') || jsonb_build_object('top', card, 'event', jsonb_build_object('by', me, 'did', 'discard', 'card', card));
    -- A nine shows you the other Vault.
    if card::int % 13 = 8 then
      mine := jsonb_set(mine, '{known}', theirs -> 'vault');
    end if;

  elsif what = 'cambio' and phase = 'draw' and give in ('0', '1') and take in ('0', '1') then
    given := mine -> 'vault' -> give::int;
    taken := theirs -> 'vault' -> take::int;
    -- Each of you knows the card you just lost, and where it is now.
    mine := jsonb_set(jsonb_set(mine, array['vault', give], taken), array['known', take], given);
    theirs := jsonb_set(jsonb_set(theirs, array['vault', take], given), array['known', give], taken);
    perform private.set_hand(game.id, them, theirs);
    s := s || jsonb_build_object('event', jsonb_build_object(
      'by', me, 'did', 'cambio', 'give', give::int, 'take', take::int));

  else
    raise exception 'not_allowed';
  end if;

  -- The turn is over. A two locks the discards for the next two turns.
  s := s || jsonb_build_object('phase', 'draw', 'locked', case
    when what = 'discard' and card::int % 13 = 1 then 2
    else greatest((s ->> 'locked')::int - 1, 0) end);
  game.current_turn := them;

  -- A swap can complete either of you. Whoever's turn it was comes first.
  winner := case when private.eleven_wins(mine) then me when private.eleven_wins(theirs) then them end;
  if winner is not null then
    game.status := 'finished';
    game.current_turn := null;
    game.winner_id := winner;
    s := s || jsonb_build_object('result', jsonb_build_object(
      me::text, jsonb_build_object('cards', mine -> 'cards', 'vault', mine -> 'vault'),
      them::text, jsonb_build_object('cards', theirs -> 'cards', 'vault', theirs -> 'vault')));
  end if;

  perform private.set_hand(game.id, me, mine);
  perform private.set_secret(game.id, d);
  game.public_state := s;
  return game;
end;
$$;

-- ------------------------------------------- adding it to the shared functions
-- The same as before, with 11:01 as one more choice in each.

create or replace function private.begin_game(game public.games, first_ uuid)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  second_ uuid := private.other_player(first_);
  s       jsonb := jsonb_build_object('players', jsonb_build_array(first_, second_));
  deck    jsonb;
begin
  game.status := 'active';
  if game.type = 'mastermind' then
    game.public_state := s || '{"phase": "setup", "ready": [], "guesses": []}'::jsonb;
    game.current_turn := null;

  elsif game.type = 'gin_rummy' then
    game.public_state := s || '{"scores": [0, 0]}'::jsonb;
    game := private.gin_deal(game, 1);

  elsif game.type = 'monopoly_deal' then
    deck := private.shuffle(private.deal_deck());
    perform private.set_hand(game.id, first_, jsonb_build_object('cards', jsonb_path_query_array(deck, '$[0 to 4]')));
    perform private.set_hand(game.id, second_, jsonb_build_object('cards', jsonb_path_query_array(deck, '$[5 to 9]')));
    perform private.set_secret(game.id, jsonb_build_object('deck', jsonb_path_query_array(deck, '$[10 to last]'), 'discards', '[]'::jsonb));
    s := s || jsonb_build_object(
      'log', '[]'::jsonb, 'log_count', 0,
      'bank', jsonb_build_object(first_::text, '[]'::jsonb, second_::text, '[]'::jsonb),
      'props', jsonb_build_object(first_::text, '{}'::jsonb, second_::text, '{}'::jsonb));
    game.public_state := private.deal_counts(game.id, private.deal_start_turn(game.id, s, first_));
    game.current_turn := first_;

  elsif game.type = 'eleven_one' then
    game := private.eleven_deal(game, first_);

  else
    raise exception 'not_allowed';
  end if;
  return game;
end;
$$;

create or replace function public.start_game(game_type text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_member();
begin
  if game_type is null or game_type not in ('gin_rummy', 'monopoly_deal', 'mastermind', 'eleven_one') then
    raise exception 'not_allowed';
  end if;
  insert into public.games (type, status, created_by) values (game_type, 'waiting', me)
  on conflict (type) where status <> 'finished' do nothing;
  return public.get_game(game_type);
end;
$$;

create or replace function public.play_game(game_id uuid, expected_version int, action jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := private.require_member();
  game public.games;
begin
  select * into game from public.games g where g.id = play_game.game_id for update;
  if game.id is null then
    raise exception 'game_not_found';
  end if;
  if game.version is distinct from expected_version then
    raise exception 'out_of_date';
  end if;
  if game.status <> 'active' then
    raise exception 'game_not_active';
  end if;
  -- No turn set means either of you may act.
  if game.current_turn <> me then
    raise exception 'not_your_turn';
  end if;
  game := case game.type
    when 'mastermind' then private.play_mastermind(game, me, action)
    when 'gin_rummy' then private.play_gin_rummy(game, me, action)
    when 'monopoly_deal' then private.play_monopoly_deal(game, me, action)
    when 'eleven_one' then private.play_eleven_one(game, me, action)
  end;
  if game.id is null then
    raise exception 'not_allowed';
  end if;
  perform private.save_game(game);
  return public.get_game(game.type);
end;
$$;

-- ------------------------------------------------------------ permissions

revoke all on function
  private.eleven_is_set(int, int, int), private.eleven_sets(jsonb), private.eleven_wins(jsonb),
  private.eleven_deal(public.games, uuid), private.play_eleven_one(public.games, uuid, jsonb)
from public, anon, authenticated;
