-- Mastermind, gin rummy, Monopoly Deal, and win stats for every game.
-- Run once in the SQL editor, after 20261222120000_games_and_song_search.sql.
--
-- How a game is stored
--   games.public_state   what both of you can see
--   game_hands.cards     what only you can see: your cards or your secret code
--   game_secrets.stock   what nobody can see: the draw pile
--
-- The website sends every move to play_game, which checks it is your turn
-- and passes it to that game's rules below.

alter table public.games drop constraint games_type_check;
alter table public.games add constraint games_type_check
  check (type in ('connect_four', 'gin_rummy', 'monopoly_deal', 'mastermind'));

-- ---------------------------------------------------------------- helpers

create function private.require_member()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.is_member() then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

create function private.other_player(who uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.profiles where id <> who;
$$;

-- gen_random_uuid is cryptographically random, so the order can't be guessed.
create function private.shuffle(cards jsonb)
returns jsonb
language sql
volatile
set search_path = ''
as $$
  select coalesce(jsonb_agg(c order by gen_random_uuid()), '[]'::jsonb) from jsonb_array_elements(cards) as c;
$$;

create function private.set_hand(game uuid, who uuid, hand jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.game_hands (game_id, player_id, cards) values (game, who, hand)
  on conflict (game_id, player_id) do update set cards = excluded.cards;
$$;

create function private.get_hand(game uuid, who uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select cards from public.game_hands where game_id = game and player_id = who;
$$;

create function private.set_secret(game uuid, secret jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.game_secrets (game_id, stock) values (game, secret)
  on conflict (game_id) do update set stock = excluded.stock;
$$;

-- ============================================================= mastermind
-- You each hide a code of four pegs, then take turns guessing. First to crack
-- the other's code wins. Whoever goes second always gets an equal number of
-- guesses. Ten guesses each.
--
-- public_state: players, phase (setup | play), ready, guesses, codes (at the end)

create function private.mastermind_code(raw jsonb)
returns int[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  code int[];
begin
  if jsonb_typeof(raw) is distinct from 'array' or jsonb_array_length(raw) <> 4 then
    raise exception 'not_allowed';
  end if;
  code := array(select v::int from jsonb_array_elements_text(raw) with ordinality as t(v, n) order by n);
  if exists (select 1 from unnest(code) as peg where peg is null or peg not between 0 and 5) then
    raise exception 'not_allowed';
  end if;
  return code;
end;
$$;

create function private.play_mastermind(game public.games, me uuid, action jsonb)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  s        jsonb := game.public_state;
  them     uuid := private.other_player(me);
  code     int[] := private.mastermind_code(action -> 'code');
  secret   int[];
  exact    int;
  shared   int;
  first_   uuid := (s -> 'players' ->> 0)::uuid;
  rounds   int;
  cracked1 boolean;
  cracked2 boolean;
begin
  if action ->> 'do' = 'hide' and s ->> 'phase' = 'setup' and not s -> 'ready' ? me::text then
    perform private.set_hand(game.id, me, jsonb_build_object('code', code));
    s := jsonb_set(s, '{ready}', (s -> 'ready') || to_jsonb(me::text));
    if s -> 'ready' ? them::text then
      s := jsonb_set(s, '{phase}', '"play"');
      game.current_turn := first_;
    else
      game.current_turn := them;
    end if;

  elsif action ->> 'do' = 'guess' and s ->> 'phase' = 'play' then
    secret := private.mastermind_code(private.get_hand(game.id, them) -> 'code');
    select count(*) into exact from generate_series(1, 4) as i where code[i] = secret[i];
    select sum(least(
      (select count(*) from unnest(code) as c where c = peg),
      (select count(*) from unnest(secret) as c where c = peg)
    )) into shared from generate_series(0, 5) as peg;
    s := jsonb_set(s, '{guesses}', (s -> 'guesses') || jsonb_build_object(
      'by', me, 'code', code, 'exact', exact, 'near', shared - exact));
    game.current_turn := them;

    -- Only judge once both have had the same number of guesses.
    if me <> first_ then
      rounds := jsonb_array_length(s -> 'guesses') / 2;
      cracked1 := (s -> 'guesses' -> -2 ->> 'exact')::int = 4;
      cracked2 := exact = 4;
      if cracked1 or cracked2 or rounds >= 10 then
        game.status := 'finished';
        game.current_turn := null;
        game.winner_id := case when cracked1 and not cracked2 then first_ when cracked2 and not cracked1 then me end;
        s := s || jsonb_build_object('codes', jsonb_build_object(
          me::text, private.get_hand(game.id, me) -> 'code', them::text, to_jsonb(secret)));
      end if;
    end if;

  else
    raise exception 'not_allowed';
  end if;

  game.public_state := s;
  return game;
end;
$$;

-- ============================================================== gin rummy
-- Cards are numbers 0 to 51: suit * 13 + rank, suits in the order spades,
-- hearts, diamonds, clubs, and rank 0 for the ace. Groups of cards are held as
-- 52-bit masks, which makes "do these overlap" a single step.
--
-- public_state: players, scores, dealer, phase, stock (how many are left),
--   top (the discard on show), took, event (the last thing that happened),
--   result (how the last hand ended)
-- phase: first   the opening discard is offered to each of you
--        draw    take a card
--        discard throw one away, or knock
--        over    the hand has been scored

create function private.gin_mask(cards jsonb)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select coalesce(bit_or(1::bigint << c::int), 0) from jsonb_array_elements_text(cards) as c;
$$;

create function private.gin_cards(mask bigint)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(c order by c), '[]'::jsonb) from generate_series(0, 51) as c where mask & (1::bigint << c) <> 0;
$$;

create function private.gin_points(mask bigint)
returns int
language sql
immutable
set search_path = ''
as $$
  select coalesce(sum(least(c % 13 + 1, 10)), 0)::int from generate_series(0, 51) as c where mask & (1::bigint << c) <> 0;
$$;

-- All four cards of a rank. (Postgres reads << and | left to right, hence the brackets.)
create function private.gin_four_of(rank int)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select (1::bigint << rank) | (1::bigint << (13 + rank)) | (1::bigint << (26 + rank)) | (1::bigint << (39 + rank));
$$;

-- Every set and run that can be made from a hand.
create function private.gin_melds(hand bigint)
returns setof bigint
language sql
immutable
set search_path = ''
as $$
  select m from (
    select ((1::bigint << len) - 1) << (suit * 13 + low) as m
    from generate_series(0, 3) as suit, generate_series(0, 10) as low, generate_series(3, 11) as len
    where low + len <= 13
    union all
    -- All four of a rank, then each way of leaving one out.
    select four & (~ coalesce(1::bigint << (skip * 13 + rank), 0))
    from generate_series(0, 12) as rank,
      lateral (select private.gin_four_of(rank) as four) as f,
      (values (null), (0), (1), (2), (3)) as leave(skip)
  ) as possible
  where m & hand = m;
$$;

-- What is left of some cards after adding all that fit to the knocker's melds.
create function private.gin_lay_off(cards bigint, melds bigint[])
returns bigint
language plpgsql
immutable
set search_path = ''
as $$
declare
  meld   bigint;
  held   jsonb;
  low    int;
  high   int;
  fourth bigint;
begin
  -- Runs first: one card added to a run can make room for the next.
  foreach meld in array melds loop
    held := private.gin_cards(meld);
    low := (held ->> 0)::int;
    high := (held ->> -1)::int;
    continue when low / 13 <> high / 13;
    while low % 13 > 0 and cards & (1::bigint << (low - 1)) <> 0 loop
      low := low - 1;
      cards := cards & (~ (1::bigint << low));
    end loop;
    while high % 13 < 12 and cards & (1::bigint << (high + 1)) <> 0 loop
      high := high + 1;
      cards := cards & (~ (1::bigint << high));
    end loop;
  end loop;
  foreach meld in array melds loop
    held := private.gin_cards(meld);
    low := (held ->> 0)::int;
    continue when low / 13 = (held ->> -1)::int / 13;
    fourth := private.gin_four_of(low % 13) & (~ meld);
    cards := cards & (~ fourth);
  end loop;
  return cards;
end;
$$;

-- The arrangement with the least deadwood. When the other player has knocked,
-- "onto" holds their melds, and cards that fit there don't count.
create function private.gin_best(hand bigint, onto bigint[] default '{}')
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  option    record;
  spare     bigint;
  points    int;
  best      int;
  best_used bigint[];
  best_rest bigint;
  best_off  bigint;
begin
  for option in
    with recursive
      meld as (select m, row_number() over () as n from private.gin_melds(hand) as m),
      pick as (
        select 0::bigint as mask, 0::bigint as n, '{}'::bigint[] as used
        union all
        select pick.mask | meld.m, meld.n, pick.used || meld.m
        from pick join meld on meld.n > pick.n and meld.m & pick.mask = 0
      )
    select mask, used from pick
  loop
    spare := hand & (~ option.mask);
    if cardinality(onto) > 0 then
      spare := private.gin_lay_off(spare, onto);
    end if;
    points := private.gin_points(spare);
    if best is null or points < best then
      best := points;
      best_used := option.used;
      best_rest := spare;
      best_off := hand & (~ option.mask) & (~ spare);
    end if;
  end loop;
  return jsonb_build_object(
    'melds', (select coalesce(jsonb_agg(private.gin_cards(m)), '[]'::jsonb) from unnest(best_used) as m),
    'rest', private.gin_cards(best_rest),
    'laid_off', private.gin_cards(best_off),
    'deadwood', best
  );
end;
$$;

-- Shuffles and deals a hand. dealer is 0 or 1, a position in players.
create function private.gin_deal(game public.games, dealer int)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  s      jsonb := game.public_state;
  deck   jsonb := private.shuffle((select jsonb_agg(c) from generate_series(0, 51) as c));
  first_ uuid := (s -> 'players' ->> (1 - dealer))::uuid;
begin
  perform private.set_hand(game.id, first_, jsonb_build_object('cards', jsonb_path_query_array(deck, '$[0 to 9]')));
  perform private.set_hand(game.id, private.other_player(first_), jsonb_build_object('cards', jsonb_path_query_array(deck, '$[10 to 19]')));
  perform private.set_secret(game.id, jsonb_build_object(
    'stock', jsonb_path_query_array(deck, '$[21 to 51]'),
    'discards', jsonb_build_array(deck -> 20)
  ));
  game.public_state := (s - 'took' - 'event') || jsonb_build_object(
    'dealer', dealer, 'phase', 'first', 'passes', 0, 'stock', 31, 'top', deck -> 20);
  game.current_turn := first_;
  return game;
end;
$$;

create function private.play_gin_rummy(game public.games, me uuid, action jsonb)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  s        jsonb := game.public_state;
  d        jsonb;
  them     uuid := private.other_player(me);
  me_at    int := case when game.public_state -> 'players' ->> 0 = me::text then 0 else 1 end;
  phase    text := game.public_state ->> 'phase';
  what     text := action ->> 'do';
  hand     jsonb := private.get_hand(game.id, me);
  cards    jsonb := hand -> 'cards';
  card     jsonb;
  mine     jsonb;
  theirs   jsonb;
  melds    bigint[];
  kind     text;
  points   int;
  won_at   int;
  total    int;
begin
  select stock into d from public.game_secrets where game_id = game.id;

  if what = 'next' and phase = 'over' then
    return private.gin_deal(game, (s ->> 'next_dealer')::int);

  elsif what = 'pass' and phase = 'first' then
    s := s || jsonb_build_object('passes', (s ->> 'passes')::int + 1, 'event', jsonb_build_object('by', me, 'did', 'pass'));
    if (s ->> 'passes')::int = 2 then
      s := s || '{"phase": "draw", "stock_only": true}'::jsonb;
    end if;
    game.current_turn := them;

  elsif what = 'draw' and action ->> 'from' = 'discard' and phase in ('first', 'draw') and not s ? 'stock_only' then
    card := d -> 'discards' -> -1;
    d := jsonb_set(d, '{discards}', (d -> 'discards') - -1);
    perform private.set_hand(game.id, me, jsonb_build_object('cards', cards || card, 'drew', card));
    s := s || jsonb_build_object('phase', 'discard', 'took', card, 'top', d -> 'discards' -> -1,
      'event', jsonb_build_object('by', me, 'did', 'take', 'card', card));

  elsif what = 'draw' and action ->> 'from' = 'stock' and phase = 'draw' then
    card := d -> 'stock' -> 0;
    d := jsonb_set(d, '{stock}', (d -> 'stock') - 0);
    perform private.set_hand(game.id, me, jsonb_build_object('cards', cards || card, 'drew', card));
    s := (s - 'took' - 'stock_only') || jsonb_build_object('phase', 'discard', 'stock', jsonb_array_length(d -> 'stock'),
      'event', jsonb_build_object('by', me, 'did', 'draw'));

  elsif what = 'discard' and phase = 'discard' then
    card := action -> 'card';
    if jsonb_typeof(card) is distinct from 'number' or not cards @> jsonb_build_array(card) or card = s -> 'took' then
      raise exception 'not_allowed';
    end if;
    cards := (select jsonb_agg(c) from jsonb_array_elements(cards) as c where c <> card);
    perform private.set_hand(game.id, me, jsonb_build_object('cards', cards));
    d := jsonb_set(d, '{discards}', (d -> 'discards') || card);
    s := (s - 'took') || jsonb_build_object('top', card, 'event', jsonb_build_object('by', me, 'did', 'discard', 'card', card));

    if coalesce((action ->> 'knock')::boolean, false) then
      mine := private.gin_best(private.gin_mask(cards));
      if (mine ->> 'deadwood')::int > 10 then
        raise exception 'too_much_deadwood';
      end if;
      melds := array(select private.gin_mask(m) from jsonb_array_elements(mine -> 'melds') as m);
      if (mine ->> 'deadwood')::int = 0 then
        kind := 'gin';
        theirs := private.gin_best(private.gin_mask(private.get_hand(game.id, them) -> 'cards'));
        points := 25 + (theirs ->> 'deadwood')::int;
      else
        theirs := private.gin_best(private.gin_mask(private.get_hand(game.id, them) -> 'cards'), melds);
        points := (theirs ->> 'deadwood')::int - (mine ->> 'deadwood')::int;
        kind := 'knock';
        if points <= 0 then
          kind := 'undercut';
          points := 25 - points;
        end if;
      end if;
      won_at := case when kind = 'undercut' then 1 - me_at else me_at end;
      total := (s -> 'scores' ->> won_at)::int + points;
      s := jsonb_set(s, array['scores', won_at::text], to_jsonb(total));
      s := s || jsonb_build_object('phase', 'over', 'next_dealer', won_at, 'result', jsonb_build_object(
        'kind', kind, 'by', me, 'winner', s -> 'players' -> won_at, 'points', points,
        'hands', jsonb_build_object(me::text, mine, them::text, theirs)));
      game.current_turn := null;
      if total >= 100 then
        game.status := 'finished';
        game.winner_id := (s -> 'players' ->> won_at)::uuid;
      end if;
    elsif jsonb_array_length(d -> 'stock') <= 2 then
      -- Nobody knocked in time. No score, and the same person deals again.
      s := s || jsonb_build_object('phase', 'over', 'next_dealer', s -> 'dealer', 'result', '{"kind": "void"}'::jsonb);
      game.current_turn := null;
    else
      s := jsonb_set(s, '{phase}', '"draw"');
      game.current_turn := them;
    end if;

  else
    raise exception 'not_allowed';
  end if;

  perform private.set_secret(game.id, d);
  game.public_state := s;
  return game;
end;
$$;

-- ========================================================== monopoly deal
-- Cards are short names, each used once:
--   m-5-1             money, 5M
--   p-orange-2        a property
--   w-pink.orange-1   a property that can be either color (w-any: all ten)
--   r-pink.orange-1   rent for either color (r-any: all ten)
--   a-sly-1           an action
--
-- public_state: players, turn, plays, phase (play | respond | discard),
--   hands (how many cards each holds), deck (how many are left), bank, props,
--   pending (an action waiting for an answer), log
-- props is player > color > { cards, buildings }. Cards past a full set in
-- one color are spares.

create function private.deal_deck()
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_agg(kind || '-' || n)
  from (values
    ('m-1', 6), ('m-2', 5), ('m-3', 3), ('m-4', 3), ('m-5', 2), ('m-10', 1),
    ('p-brown', 2), ('p-sky', 3), ('p-pink', 3), ('p-orange', 3), ('p-red', 3), ('p-yellow', 3),
    ('p-green', 3), ('p-blue', 2), ('p-rail', 4), ('p-utility', 2),
    ('w-blue.green', 1), ('w-green.rail', 1), ('w-utility.rail', 1), ('w-sky.rail', 1), ('w-sky.brown', 1),
    ('w-pink.orange', 2), ('w-red.yellow', 2), ('w-any', 2),
    ('r-blue.green', 2), ('r-red.yellow', 2), ('r-pink.orange', 2), ('r-sky.brown', 2), ('r-rail.utility', 2), ('r-any', 3),
    ('a-breaker', 2), ('a-no', 3), ('a-sly', 3), ('a-forced', 3), ('a-debt', 3), ('a-birthday', 3),
    ('a-double', 2), ('a-house', 3), ('a-hotel', 2), ('a-go', 10)
  ) as t(kind, copies), generate_series(1, copies) as n;
$$;

-- Rent for one card, two cards, and so on. Its length is the size of a full set.
create function private.deal_rents(color text)
returns int[]
language sql
immutable
set search_path = ''
as $$
  select case color
    when 'brown' then array[1, 2]
    when 'sky' then array[1, 2, 3]
    when 'pink' then array[1, 2, 4]
    when 'orange' then array[1, 3, 5]
    when 'red' then array[2, 3, 6]
    when 'yellow' then array[2, 4, 6]
    when 'green' then array[2, 4, 7]
    when 'blue' then array[3, 8]
    when 'rail' then array[1, 2, 3, 4]
    when 'utility' then array[1, 2]
  end;
$$;

create function private.deal_value(card text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case split_part(card, '-', 1)
    when 'm' then split_part(card, '-', 2)::int
    when 'r' then case when card like 'r-any-%' then 3 else 1 end
    when 'a' then case split_part(card, '-', 2)
      when 'breaker' then 5 when 'no' then 4 when 'hotel' then 4 when 'sly' then 3 when 'forced' then 3
      when 'debt' then 3 when 'house' then 3 when 'birthday' then 2 else 1 end
    when 'p' then case split_part(card, '-', 2)
      when 'brown' then 1 when 'sky' then 1 when 'red' then 3 when 'yellow' then 3 when 'green' then 4 when 'blue' then 4 else 2 end
    when 'w' then case split_part(card, '-', 2)
      when 'any' then 0 when 'sky.brown' then 1 when 'red.yellow' then 3 when 'blue.green' then 4
      when 'green.rail' then 4 when 'sky.rail' then 4 else 2 end
  end;
$$;

create function private.deal_fits(card text, color text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select private.deal_rents(color) is not null
    and (split_part(card, '-', 2) = 'any' or color = any (string_to_array(split_part(card, '-', 2), '.')));
$$;

-- A full set needs enough cards, and at least one that isn't the any-color wild.
create function private.deal_full(pile jsonb, color text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_array_length(pile -> 'cards') >= cardinality(private.deal_rents(color))
    and exists (select 1 from jsonb_array_elements_text(pile -> 'cards') as c where c not like 'w-any-%'),
    false);
$$;

create function private.deal_sets(s jsonb, who uuid)
returns int
language sql
immutable
set search_path = ''
as $$
  select count(*)::int from jsonb_each(s -> 'props' -> who::text) as p(color, pile) where private.deal_full(pile, color);
$$;

create function private.deal_log(s jsonb, entry jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select s || jsonb_build_object(
    'log_count', (s ->> 'log_count')::int + 1,
    'log', jsonb_path_query_array((s -> 'log') || (entry || jsonb_build_object('n', s -> 'log_count')), '$[last - 11 to last]'));
$$;

-- Puts a card down in front of someone: properties in their color, buildings
-- on their color if one is given, and anything else in the bank.
create function private.deal_put(s jsonb, who uuid, card text, color text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  pile jsonb;
begin
  if color is null then
    return jsonb_set(s, array['bank', who::text], (s #> array['bank', who::text]) || to_jsonb(card));
  end if;
  pile := coalesce(s #> array['props', who::text, color], '{"cards": [], "buildings": []}'::jsonb);
  if card like 'a-%' then
    pile := jsonb_set(pile, '{buildings}', (pile -> 'buildings') || to_jsonb(card));
  else
    -- Real properties first and any-color wilds last, so spares are the wilds.
    pile := jsonb_set(pile, '{cards}', (
      select jsonb_agg(c order by c not like 'p-%', c like 'w-any-%', c)
      from jsonb_array_elements_text((pile -> 'cards') || to_jsonb(card)) as c));
  end if;
  return jsonb_set(s, array['props', who::text, color], pile);
end;
$$;

-- Which color a card is being used as in front of someone. Null for the bank.
create function private.deal_color_of(s jsonb, who uuid, card text)
returns text
language sql
immutable
set search_path = ''
as $$
  select color from jsonb_each(s -> 'props' -> who::text) as p(color, pile)
  where pile -> 'cards' ? card or pile -> 'buildings' ? card;
$$;

-- Picks up a card from in front of someone.
create function private.deal_take(s jsonb, who uuid, card text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  color    text := private.deal_color_of(s, who, card);
  pile     jsonb;
  building text;
begin
  if color is null then
    if not coalesce(s #> array['bank', who::text] ? card, false) then
      raise exception 'not_allowed';
    end if;
    return jsonb_set(s, array['bank', who::text], (s #> array['bank', who::text]) - card);
  end if;
  pile := s #> array['props', who::text, color];
  pile := jsonb_build_object('cards', (pile -> 'cards') - card, 'buildings', (pile -> 'buildings') - card);
  if jsonb_array_length(pile -> 'cards') > 0 then
    return jsonb_set(s, array['props', who::text, color], pile);
  end if;
  -- The last property left, so any building goes to the bank.
  s := s #- array['props', who::text, color];
  for building in select jsonb_array_elements_text(pile -> 'buildings') loop
    s := private.deal_put(s, who, building, null);
  end loop;
  return s;
end;
$$;

-- Sly Deal and Forced Deal can take any property that isn't part of a full set.
create function private.deal_can_steal(s jsonb, who uuid, card text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce((
    select not private.deal_full(pile, color) or n > cardinality(private.deal_rents(color))
    from jsonb_each(s -> 'props' -> who::text) as p(color, pile),
      jsonb_array_elements_text(pile -> 'cards') with ordinality as c(name, n)
    where name = card
  ), false);
$$;

create function private.deal_draw(game uuid, who uuid, wanted int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d    jsonb;
  hand jsonb := private.get_hand(game, who);
begin
  select stock into d from public.game_secrets where game_id = game;
  if jsonb_array_length(d -> 'deck') < wanted then
    d := jsonb_build_object('deck', (d -> 'deck') || private.shuffle(d -> 'discards'), 'discards', '[]'::jsonb);
  end if;
  -- Take from the front of the deck.
  hand := jsonb_build_object('cards', (hand -> 'cards') || coalesce((
    select jsonb_agg(c order by n) from jsonb_array_elements(d -> 'deck') with ordinality as t(c, n) where n <= wanted), '[]'::jsonb));
  d := jsonb_set(d, '{deck}', coalesce((
    select jsonb_agg(c order by n) from jsonb_array_elements(d -> 'deck') with ordinality as t(c, n) where n > wanted), '[]'::jsonb));
  perform private.set_hand(game, who, hand);
  perform private.set_secret(game, d);
end;
$$;

-- Takes a card out of someone's hand, or refuses if they don't hold it.
create function private.deal_from_hand(game uuid, who uuid, card text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  hand jsonb := private.get_hand(game, who);
begin
  if card is null or not hand -> 'cards' ? card then
    raise exception 'not_allowed';
  end if;
  perform private.set_hand(game, who, jsonb_build_object('cards', (hand -> 'cards') - card));
end;
$$;

create function private.deal_to_discards(game uuid, card text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.game_secrets set stock = jsonb_set(stock, '{discards}', (stock -> 'discards') || to_jsonb(card))
  where game_id = game;
$$;

create function private.deal_start_turn(game uuid, s jsonb, who uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted int := case when jsonb_array_length(private.get_hand(game, who) -> 'cards') = 0 then 5 else 2 end;
begin
  perform private.deal_draw(game, who, wanted);
  s := s || jsonb_build_object('turn', who, 'plays', 0, 'phase', 'play');
  return private.deal_log(s, jsonb_build_object('by', who, 'did', 'draw', 'count', wanted));
end;
$$;

-- Fills in the counts that both players can see.
create function private.deal_counts(game uuid, s jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select s || jsonb_build_object(
    'hands', (select jsonb_object_agg(player_id, jsonb_array_length(cards -> 'cards')) from public.game_hands where game_id = game),
    'deck', (select jsonb_array_length(stock -> 'deck') from public.game_secrets where game_id = game));
$$;

-- Carries out an action that wasn't refused. Payments are handled in play_monopoly_deal.
create function private.deal_carry_out(s jsonb, p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  from_ uuid := (p ->> 'from')::uuid;
  to_   uuid := (p ->> 'to')::uuid;
  color text;
  pile  jsonb;
  card  text;
begin
  if p ->> 'kind' in ('sly', 'forced') then
    color := private.deal_color_of(s, to_, p ->> 'take');
    s := private.deal_put(private.deal_take(s, to_, p ->> 'take'), from_, p ->> 'take', color);
    if p ? 'give' then
      -- Look the color up first, in case the two cards share one.
      color := private.deal_color_of(private.deal_take(s, from_, p ->> 'take'), from_, p ->> 'give');
      s := private.deal_put(private.deal_take(s, from_, p ->> 'give'), to_, p ->> 'give', color);
    end if;
  elsif p ->> 'kind' = 'breaker' then
    color := p ->> 'color';
    pile := s #> array['props', to_::text, color];
    -- Buildings first: they would fall into the bank with the last property.
    for card in select jsonb_array_elements_text(pile -> 'buildings') loop
      s := private.deal_take(s, to_, card);
      s := private.deal_put(s, from_, card, case
        when coalesce(s #> array['props', from_::text, color, 'buildings'], '[]'::jsonb)::text not like '%' || split_part(card, '-', 2) || '%'
        then color end);
    end loop;
    for card in
      select c from jsonb_array_elements_text(pile -> 'cards') with ordinality as t(c, n)
      where n <= cardinality(private.deal_rents(color))
    loop
      s := private.deal_put(private.deal_take(s, to_, card), from_, card, color);
    end loop;
  end if;
  return s;
end;
$$;

create function private.play_monopoly_deal(game public.games, me uuid, action jsonb)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  s       jsonb := game.public_state;
  p       jsonb := game.public_state -> 'pending';
  them    uuid := private.other_player(me);
  phase   text := game.public_state ->> 'phase';
  what    text := action ->> 'do';
  card    text := action ->> 'card';
  name    text := split_part(action ->> 'card', '-', 2);
  color   text := action ->> 'color';
  pile    jsonb;
  extra   text;
  amount  int;
  paid    int;
  owned   int;
  used    int := 1;
  held    int;
begin
  -- ------------------------------------------------ answering an action
  if phase = 'respond' then
    if what = 'no' and card like 'a-no-%' then
      perform private.deal_from_hand(game.id, me, card);
      perform private.deal_to_discards(game.id, card);
      s := jsonb_set(s, '{pending,refusals}', to_jsonb((p ->> 'refusals')::int + 1));
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'no', 'card', card));
      game.current_turn := them;
      game.public_state := private.deal_counts(game.id, s);
      return game;

    elsif what = 'accept' and (p ->> 'refusals')::int % 2 = 1 then
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'blocked', 'kind', p -> 'kind'));

    elsif what = 'accept' and not p ? 'amount' then
      s := private.deal_carry_out(s, p);
      s := private.deal_log(s, jsonb_build_object('by', p -> 'from', 'did', 'got', 'kind', p -> 'kind',
        'take', p -> 'take', 'give', p -> 'give', 'color', p -> 'color'));

    elsif what = 'pay' and p ? 'amount' and (p ->> 'refusals')::int % 2 = 0 and jsonb_typeof(action -> 'cards') = 'array' then
      amount := (p ->> 'amount')::int;
      select coalesce(sum(private.deal_value(c)), 0) into owned from (
        select jsonb_array_elements_text(s #> array['bank', me::text]) as c
        union all
        select jsonb_array_elements_text((pile_ -> 'cards') || (pile_ -> 'buildings'))
        from jsonb_each(s #> array['props', me::text]) as e(color_, pile_)
      ) as everything;
      paid := 0;
      for extra in select distinct jsonb_array_elements_text(action -> 'cards') loop
        if private.deal_value(extra) = 0 then
          raise exception 'not_allowed';
        end if;
        paid := paid + private.deal_value(extra);
        color := case when extra like 'p-%' or extra like 'w-%' then private.deal_color_of(s, me, extra) end;
        s := private.deal_put(private.deal_take(s, me, extra), them, extra, color);
      end loop;
      if paid < least(amount, owned) then
        raise exception 'not_enough';
      end if;
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'pay', 'cards', action -> 'cards', 'amount', paid));

    else
      raise exception 'not_allowed';
    end if;
    s := (s - 'pending') || '{"phase": "play"}'::jsonb;
    game.current_turn := (s ->> 'turn')::uuid;

  -- ------------------------------------------------- too many cards held
  elsif phase = 'discard' then
    held := jsonb_array_length(private.get_hand(game.id, me) -> 'cards');
    if what is distinct from 'discard' or jsonb_typeof(action -> 'cards') is distinct from 'array'
      or (select count(distinct c) from jsonb_array_elements_text(action -> 'cards') as c) <> held - 7
    then
      raise exception 'not_allowed';
    end if;
    for extra in select distinct jsonb_array_elements_text(action -> 'cards') loop
      perform private.deal_from_hand(game.id, me, extra);
      -- Extras go to the bottom of the draw pile.
      update public.game_secrets set stock = jsonb_set(stock, '{deck}', (stock -> 'deck') || to_jsonb(extra)) where game_id = game.id;
    end loop;
    s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'discard', 'count', held - 7));
    s := private.deal_start_turn(game.id, s, them);
    game.current_turn := them;

  -- ------------------------------------------------------ your own turn
  elsif what = 'end' then
    if jsonb_array_length(private.get_hand(game.id, me) -> 'cards') > 7 then
      s := jsonb_set(s, '{phase}', '"discard"');
    else
      s := private.deal_start_turn(game.id, s, them);
      game.current_turn := them;
    end if;

  elsif what = 'move' then
    -- Changing what a wild card counts as is free.
    if card not like 'w-%' or not coalesce(private.deal_fits(card, color), false)
      or coalesce(private.deal_color_of(s, me, card), color) = color
    then
      raise exception 'not_allowed';
    end if;
    s := private.deal_put(private.deal_take(s, me, card), me, card, color);
    s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'move', 'card', card, 'color', color));

  else
    if what = 'rent' and jsonb_typeof(action -> 'doubles') = 'array' then
      used := 1 + (select count(distinct c)::int from jsonb_array_elements_text(action -> 'doubles') as c);
    end if;
    if (s ->> 'plays')::int + used > 3 then
      raise exception 'no_plays_left';
    end if;
    perform private.deal_from_hand(game.id, me, card);
    s := jsonb_set(s, '{plays}', to_jsonb((s ->> 'plays')::int + used));

    if what = 'bank' and (card like 'm-%' or card like 'a-%' or card like 'r-%') then
      s := private.deal_put(s, me, card, null);
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'bank', 'card', card));

    elsif what = 'property' and (card like 'p-%' or card like 'w-%') and private.deal_fits(card, color) then
      s := private.deal_put(s, me, card, color);
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'property', 'card', card, 'color', color));

    elsif what = 'build' and card like 'a-%' and name in ('house', 'hotel') then
      pile := s #> array['props', me::text, color];
      if color in ('rail', 'utility') or not private.deal_full(pile, color)
        or pile ->> 'buildings' like '%' || name || '%'
        or (name = 'hotel' and pile ->> 'buildings' not like '%house%')
      then
        raise exception 'not_allowed';
      end if;
      s := private.deal_put(s, me, card, color);
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'build', 'card', card, 'color', color));

    elsif what = 'go' and card like 'a-go-%' then
      perform private.deal_to_discards(game.id, card);
      perform private.deal_draw(game.id, me, 2);
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'go', 'card', card));

    else
      -- Everything left is aimed at the other player, who gets to answer.
      perform private.deal_to_discards(game.id, card);
      p := jsonb_build_object('kind', what, 'card', card, 'from', me, 'to', them, 'refusals', 0);

      if what = 'rent' and card like 'r-%' and private.deal_fits(card, color) then
        pile := s #> array['props', me::text, color];
        if not coalesce((select bool_or(c not like 'w-any-%') from jsonb_array_elements_text(pile -> 'cards') as c), false) then
          raise exception 'not_allowed';
        end if;
        amount := (private.deal_rents(color))[least(jsonb_array_length(pile -> 'cards'), cardinality(private.deal_rents(color)))];
        if private.deal_full(pile, color) then
          amount := amount
            + case when pile ->> 'buildings' like '%house%' then 3 else 0 end
            + case when pile ->> 'buildings' like '%house%' and pile ->> 'buildings' like '%hotel%' then 4 else 0 end;
        end if;
        for extra in select distinct jsonb_array_elements_text(coalesce(action -> 'doubles', '[]'::jsonb)) loop
          if extra not like 'a-double-%' then
            raise exception 'not_allowed';
          end if;
          perform private.deal_from_hand(game.id, me, extra);
          perform private.deal_to_discards(game.id, extra);
          amount := amount * 2;
        end loop;
        p := p || jsonb_build_object('amount', amount, 'color', color, 'doubled', used - 1);

      elsif what = 'debt' and name = 'debt' then
        p := p || '{"amount": 5}'::jsonb;

      elsif what = 'birthday' and name = 'birthday' then
        p := p || '{"amount": 2}'::jsonb;

      elsif what = 'sly' and name = 'sly' and private.deal_can_steal(s, them, action ->> 'take') then
        p := p || jsonb_build_object('take', action -> 'take');

      elsif what = 'forced' and name = 'forced' and private.deal_can_steal(s, them, action ->> 'take')
        and private.deal_can_steal(s, me, action ->> 'give')
      then
        p := p || jsonb_build_object('take', action -> 'take', 'give', action -> 'give');

      elsif what = 'breaker' and name = 'breaker'
        and private.deal_full(s #> array['props', them::text, color], color)
      then
        p := p || jsonb_build_object('color', color);

      else
        raise exception 'not_allowed';
      end if;
      s := private.deal_log(s, jsonb_build_object('by', me, 'did', 'ask') || (p - 'from' - 'to' - 'refusals'));
      s := s || jsonb_build_object('phase', 'respond', 'pending', p);
      game.current_turn := them;
    end if;
  end if;

  -- Three full colors wins, but only on your own turn.
  if not s ? 'pending' and private.deal_sets(s, (s ->> 'turn')::uuid) >= 3 then
    game.status := 'finished';
    game.winner_id := (s ->> 'turn')::uuid;
    game.current_turn := null;
  end if;
  game.public_state := private.deal_counts(game.id, s);
  return game;
end;
$$;

-- ======================================================= starting a game

create function private.begin_game(game public.games, first_ uuid)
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

  else
    raise exception 'not_allowed';
  end if;
  return game;
end;
$$;

create function private.save_game(game public.games)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.games g
  set status = game.status, current_turn = game.current_turn, winner_id = game.winner_id,
      public_state = game.public_state, version = g.version + 1
  where g.id = game.id;
$$;

-- ================================================ what the website can call

-- The latest game of a kind, with your own hand and nobody else's.
create function public.get_game(game_type text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_member();
begin
  return (
    select jsonb_build_object('game', to_jsonb(g), 'hand', h.cards)
    from public.games g
    left join public.game_hands h on h.game_id = g.id and h.player_id = me
    where g.type = game_type
    order by g.created_at desc
    limit 1
  );
end;
$$;

create function public.start_game(game_type text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_member();
begin
  if game_type is null or game_type not in ('gin_rummy', 'monopoly_deal', 'mastermind') then
    raise exception 'not_allowed';
  end if;
  insert into public.games (type, status, created_by) values (game_type, 'waiting', me)
  on conflict (type) where status <> 'finished' do nothing;
  return public.get_game(game_type);
end;
$$;

-- The person who joins goes first.
create function public.join_game(game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := private.require_member();
  game public.games;
begin
  select * into game from public.games g where g.id = join_game.game_id for update;
  if game.id is null or game.type = 'connect_four' then
    raise exception 'game_not_found';
  end if;
  if game.status = 'waiting' and game.created_by <> me then
    perform private.save_game(private.begin_game(game, me));
  end if;
  return public.get_game(game.type);
end;
$$;

create function public.play_game(game_id uuid, expected_version int, action jsonb)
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
  end;
  if game.id is null then
    raise exception 'not_allowed';
  end if;
  perform private.save_game(game);
  return public.get_game(game.type);
end;
$$;

-- A new game straight away, with the other person going first this time.
create function public.rematch_game(game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me       uuid := private.require_member();
  old_game public.games;
  game     public.games;
begin
  select * into old_game from public.games g where g.id = rematch_game.game_id;
  if old_game.id is null or old_game.type = 'connect_four' then
    raise exception 'game_not_found';
  end if;
  if old_game.status = 'finished' then
    insert into public.games (type, status, created_by) values (old_game.type, 'waiting', me)
    on conflict (type) where status <> 'finished' do nothing
    returning * into game;
    if game.id is not null then
      perform private.save_game(private.begin_game(game, (old_game.public_state -> 'players' ->> 1)::uuid));
    end if;
  end if;
  return public.get_game(old_game.type);
end;
$$;

-- Takes back an invitation nobody has joined, or gives up a game in progress.
create function public.leave_game(game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := private.require_member();
  game public.games;
begin
  select * into game from public.games g where g.id = leave_game.game_id for update;
  if game.id is null then
    raise exception 'game_not_found';
  end if;
  if game.status = 'waiting' and game.created_by = me then
    delete from public.games g where g.id = game.id;
  elsif game.status = 'active' then
    game.status := 'finished';
    game.current_turn := null;
    game.winner_id := private.other_player(me);
    game.public_state := game.public_state || '{"gave_up": true}'::jsonb;
    perform private.save_game(game);
  end if;
  return public.get_game(game.type);
end;
$$;

-- Wins and streaks for every game, one row per game and player.
-- A draw ends a streak.
create function public.game_stats()
returns table (type text, player_id uuid, played int, draws int, wins int, streak int, best_streak int)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_member();
  return query
    with finished as (
      select g.type, g.winner_id, g.created_at,
        row_number() over (partition by g.type order by g.created_at) as n,
        row_number() over (partition by g.type, g.winner_id order by g.created_at) as nth_win
      from public.games g where g.status = 'finished'
    ),
    totals as (
      select f.type, count(*)::int as played, (count(*) filter (where f.winner_id is null))::int as draws
      from finished f group by f.type
    ),
    -- Games in a row with the same winner share the same n - nth_win.
    runs as (
      select f.type, f.winner_id, count(*)::int as length, max(f.n) as last_n
      from finished f where f.winner_id is not null
      group by f.type, f.winner_id, f.n - f.nth_win
    )
    select t.type, p.id, t.played, t.draws,
      coalesce(sum(r.length), 0)::int,
      coalesce(max(r.length) filter (where r.last_n = t.played), 0)::int,
      coalesce(max(r.length), 0)::int
    from totals t
    cross join public.profiles p
    left join runs r on r.type = t.type and r.winner_id = p.id
    group by t.type, p.id, t.played, t.draws;
end;
$$;

-- ------------------------------------------------------------ permissions
-- Close everything, then open only the functions the website calls.

revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_member() to authenticated, service_role;

revoke all on function
  public.get_game(text), public.start_game(text), public.join_game(uuid), public.play_game(uuid, int, jsonb),
  public.rematch_game(uuid), public.leave_game(uuid), public.game_stats()
from public, anon, authenticated;
grant execute on function
  public.get_game(text), public.start_game(text), public.join_game(uuid), public.play_game(uuid, int, jsonb),
  public.rematch_game(uuid), public.leave_game(uuid), public.game_stats()
to authenticated;
