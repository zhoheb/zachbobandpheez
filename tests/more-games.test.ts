import { beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { dealMove, ginMove, move, rpc, value, type Turn } from './bots'
import { addProfiles, admin, person, reset, visitor, type Person } from './local'

let zach: Person, sam: Person, stranger: Person

beforeAll(async () => {
  await reset()
  ;[zach, sam, stranger] = await Promise.all([person('zach'), person('sam'), person('stranger')])
  await addProfiles(zach, sam)
})
beforeEach(async () => {
  await admin.from('games').delete().not('id', 'is', null)
})

const other = (p: Person) => (p === zach ? sam : zach)
const who = (id: string) => (id === zach.id ? zach : sam)

/** Zach invites and Sam joins, so Sam goes first. */
async function start(type: string): Promise<Turn> {
  const made = await rpc(zach, 'start_game', { game_type: type })
  return rpc(sam, 'join_game', { game_id: made.game.id })
}
const see = (p: Person, type: string) => rpc(p, 'get_game', { game_type: type })

/** Rearranges a game in progress to set up a situation. */
async function arrange(t: Turn, parts: { state?: object; hands?: [any, any]; secret?: object; turn?: Person | null }) {
  const id = t.game.id
  const all = [
    admin.from('games').update({
      public_state: { ...t.game.public_state, ...parts.state },
      ...(parts.turn !== undefined && { current_turn: parts.turn?.id ?? null }),
    }).eq('id', id),
    parts.secret && admin.from('game_secrets').update({ stock: parts.secret }).eq('game_id', id),
    parts.hands && admin.from('game_hands').update({ cards: parts.hands[0] }).eq('game_id', id).eq('player_id', zach.id),
    parts.hands && admin.from('game_hands').update({ cards: parts.hands[1] }).eq('game_id', id).eq('player_id', sam.id),
  ]
  for (const q of all) if (q) expect((await q).error).toBeNull()
}

describe('any game', () => {
  test('only the two of you can call the game functions', async () => {
    const { game } = await start('gin_rummy')
    for (const client of [stranger.client, visitor()]) {
      for (const [fn, args] of [
        ['get_game', { game_type: 'gin_rummy' }],
        ['start_game', { game_type: 'gin_rummy' }],
        ['join_game', { game_id: game.id }],
        ['play_game', { game_id: game.id, expected_version: game.version, action: { do: 'pass' } }],
        ['rematch_game', { game_id: game.id }],
        ['leave_game', { game_id: game.id }],
        ['game_stats', {}],
      ] as const) expect((await client.rpc(fn, args)).error?.code, fn).toBe('42501')
    }
  })

  test.each(['gin_rummy', 'monopoly_deal', 'eleven_one'])('%s: hidden cards never reach the other browser', async (type) => {
    await start(type)
    for (const p of [zach, sam]) {
      const [mine, games, hands, secret] = await Promise.all([
        see(p, type),
        p.client.from('games').select('*'),
        p.client.from('game_hands').select('*'),
        p.client.from('game_secrets').select('*'),
      ])
      expect(secret.data).toBeNull()
      expect(hands.data).toHaveLength(1)
      const theirs = (await see(other(p), type)).hand.cards
      const visible = JSON.stringify([mine, games.data, hands.data])
      expect(mine.hand.cards.some((c: any) => theirs.includes(c))).toBe(false)
      if (type === 'monopoly_deal') for (const card of theirs) expect(visible).not.toContain(`"${card}"`)
    }
  })

  test('double taps, old screens and the wrong player are refused', async () => {
    const t = await start('monopoly_deal')
    await expect(move(zach, t, { do: 'end' })).rejects.toThrow('not_your_turn')
    const taps = await Promise.allSettled([move(sam, t, { do: 'end' }), move(sam, t, { do: 'end' })])
    expect(taps.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    await expect(move(zach, t, { do: 'end' })).rejects.toThrow('out_of_date')
  })

  test('nonsense moves are refused and change nothing', async () => {
    for (const type of ['gin_rummy', 'monopoly_deal', 'mastermind', 'eleven_one']) {
      const t = await start(type)
      for (const action of [null, {}, [], { do: 'win' }, { do: 'discard' }, { do: 'discard', card: 99, cards: [] }, { do: 'bank' },
        { do: 'bank', card: 'm-10-9' }, { do: 'move', card: 'w-any-1', color: 'red' }, { do: 'pay', cards: [] }, { do: 'next' },
        { do: 'guess', code: [0, 0, 0, 0] }, { do: 'hide', code: [0, 0, 0, 9] }, { do: 'hide', code: [0, 0] }]) {
        const { error } = await sam.client.rpc('play_game', { game_id: t.game.id, expected_version: t.game.version, action })
        expect(error, `${type} ${JSON.stringify(action)}`).not.toBeNull()
      }
      expect((await see(sam, type)).game).toEqual(t.game)
    }
  })

  test('stats count wins, draws and streaks for each game separately', async () => {
    const rows = ([['mastermind', [zach, sam, sam, null, sam, sam, sam]], ['connect_four', [sam, zach]]] as [string, (Person | null)[]][]).flatMap(
      ([type, winners]) => winners.map((w, i) => ({
        type, status: 'finished', created_by: zach.id, winner_id: w?.id ?? null, created_at: `2026-01-01T00:0${i}:00Z`,
      })))
    expect((await admin.from('games').insert(rows)).error).toBeNull()
    const { data } = await zach.client.rpc('game_stats')
    const of = (type: string, p: Person) => data!.find((r: any) => r.type === type && r.player_id === p.id)
    expect(of('mastermind', sam)).toMatchObject({ played: 7, draws: 1, wins: 5, streak: 3, best_streak: 3 })
    expect(of('mastermind', zach)).toMatchObject({ played: 7, draws: 1, wins: 1, streak: 0, best_streak: 1 })
    expect(of('connect_four', zach)).toMatchObject({ played: 2, draws: 0, wins: 1, streak: 1, best_streak: 1 })
    expect(data).toHaveLength(4)
  })
})

describe('mastermind', () => {
  async function hidden() {
    let t = await start('mastermind')
    t = await move(zach, t, { do: 'hide', code: [0, 1, 2, 3] })
    expect(t.game.current_turn).toBe(sam.id)
    expect(JSON.stringify((await see(sam, 'mastermind')))).not.toContain('"code"')
    return move(sam, t, { do: 'hide', code: [5, 5, 4, 4] })
  }

  test('pegs are scored properly, repeats included', async () => {
    let t = await hidden()
    for (const [p, code, exact, near] of [
      [sam, [0, 1, 3, 2], 2, 2], [zach, [5, 4, 5, 5], 1, 2], [sam, [4, 4, 4, 4], 0, 0], [zach, [4, 4, 5, 5], 0, 4], [sam, [0, 0, 0, 0], 1, 0],
    ] as const) {
      t = await move(p, t, { do: 'guess', code })
      expect(t.game.public_state.guesses.at(-1)).toMatchObject({ by: p.id, exact, near })
    }
  })

  test('the second player gets a last guess', async () => {
    let t = await hidden()
    t = await move(sam, t, { do: 'guess', code: [0, 1, 2, 3] })
    expect(t.game.status).toBe('active')
    const draw = await move(zach, t, { do: 'guess', code: [5, 5, 4, 4] })
    expect(draw.game).toMatchObject({ status: 'finished', winner_id: null })
    expect(draw.game.public_state.codes[sam.id]).toEqual([5, 5, 4, 4])
  })

  test('cracking it alone wins, and ten misses each is a draw', async () => {
    let t = await hidden()
    t = await move(sam, t, { do: 'guess', code: [0, 1, 2, 3] })
    expect((await move(zach, t, { do: 'guess', code: [0, 0, 0, 0] })).game.winner_id).toBe(sam.id)
    t = await rpc(zach, 'rematch_game', { game_id: t.game.id })
    t = await move(sam, t, { do: 'hide', code: [0, 0, 0, 0] })
    t = await move(zach, t, { do: 'hide', code: [0, 0, 0, 0] })
    expect(t.game.current_turn).toBe(zach.id)
    for (let i = 0; i < 20; i++) t = await move(i % 2 ? sam : zach, t, { do: 'guess', code: [1, 1, 1, 1] })
    expect(t.game).toMatchObject({ status: 'finished', winner_id: null })
  })
})

describe('gin rummy', () => {
  // Spades are 0 to 12, hearts 13 to 25, diamonds 26 to 38, clubs 39 to 51.
  const secret = { stock: [48, 49, 50, 51], discards: [47] }
  async function ready(samCards: number[], zachCards: number[], scores = [0, 0]) {
    const t = await start('gin_rummy')
    await arrange(t, { state: { phase: 'discard', scores }, secret, turn: sam, hands: [{ cards: zachCards }, { cards: samCards }] })
    return t
  }
  const runs = [0, 1, 2, 13, 14, 15, 26, 27, 28] // three runs of ace, two, three

  test('the first discard is offered to each player in turn', async () => {
    let t = await start('gin_rummy')
    expect(t.hand.cards).toHaveLength(10)
    await expect(move(sam, t, { do: 'draw', from: 'stock' })).rejects.toThrow()
    t = await move(zach, await move(sam, t, { do: 'pass' }), { do: 'pass' })
    await expect(move(sam, t, { do: 'draw', from: 'discard' })).rejects.toThrow()
    t = await move(sam, t, { do: 'draw', from: 'stock' })
    expect(t.hand.cards).toHaveLength(11)
    expect(t.hand.cards).toContain(t.hand.drew)
  })

  test('a card taken from the discards cannot go straight back', async () => {
    let t = await start('gin_rummy')
    const top = t.game.public_state.top
    t = await move(sam, t, { do: 'draw', from: 'discard' })
    await expect(move(sam, t, { do: 'discard', card: top })).rejects.toThrow('not_allowed')
    t = await move(sam, t, { do: 'discard', card: t.hand.cards.find((c: number) => c !== top) })
    expect(t.game).toMatchObject({ current_turn: zach.id, public_state: { phase: 'draw' } })
  })

  test('gin scores 25 plus their deadwood, with no laying off', async () => {
    const g = await ready([...runs, 3, 50], [16, 29, 42, 4, 5, 6, 7, 40, 12, 25])
    const gin = await move(sam, g, { do: 'discard', card: 50, knock: true })
    // Zach: three fours, a run of 5 to 8, then 2 + 10 + 10 left over.
    expect(gin.game.public_state.result).toMatchObject({ kind: 'gin', winner: sam.id, points: 25 + 22 })
    expect(gin.game.public_state.scores).toEqual([47, 0])
    expect(gin.game.public_state.result.hands[zach.id].laid_off).toEqual([])
  })

  test('a knock scores the difference after laying off', async () => {
    // Sam keeps a five of clubs. Zach can add the four of spades to Sam's run.
    const t = await ready([...runs, 43, 50], [3, 9, 22, 35, 10, 23, 36, 12, 25, 46])
    const { game } = await move(sam, t, { do: 'discard', card: 50, knock: true })
    expect(game.public_state.result.hands[zach.id].laid_off).toEqual([3])
    expect(game.public_state.result).toMatchObject({ kind: 'knock', winner: sam.id, points: 28 - 5 })
  })

  test('an undercut scores 25 plus the difference for the other player', async () => {
    const t = await ready([...runs, 43, 50], [9, 22, 35, 10, 23, 36, 11, 24, 37, 39])
    const { game } = await move(sam, t, { do: 'discard', card: 50, knock: true })
    expect(game.public_state.result).toMatchObject({ kind: 'undercut', winner: zach.id, points: 25 + 4 })
    expect(game.public_state.scores).toEqual([0, 29])
    const next = await move(sam, { game, hand: null }, { do: 'next' })
    expect(next.game).toMatchObject({ current_turn: sam.id, public_state: { phase: 'first', dealer: 1 } })
  })

  test('knocking needs 10 or less, and 100 points wins', async () => {
    const t = await ready([...runs, 12, 50], [9, 22, 35, 10, 23, 36, 11, 24, 37, 39], [80, 90])
    const { game } = await move(sam, t, { do: 'discard', card: 50, knock: true })
    expect(game).toMatchObject({ status: 'finished', winner_id: zach.id })
    await admin.from('games').delete().not('id', 'is', null)
    const bad = await ready([0, 1, 2, 13, 14, 15, 26, 27, 12, 24, 50], runs)
    await expect(move(sam, bad, { do: 'discard', card: 50, knock: true })).rejects.toThrow('too_much_deadwood')
    expect((await see(sam, 'gin_rummy')).hand.cards).toHaveLength(11)
  })

  test('the hand is void when two stock cards are left', async () => {
    const t = await ready([...runs, 43, 50], [9, 22, 35, 10, 23, 36, 11, 24, 37, 39])
    await arrange(t, { state: { phase: 'discard' }, secret: { stock: [48, 49], discards: [47] } })
    const { game } = await move(sam, t, { do: 'discard', card: 50 })
    expect(game.public_state).toMatchObject({ phase: 'over', result: { kind: 'void' }, scores: [0, 0], next_dealer: 1 })
  })

  test('whole hands keep all 52 cards', async () => {
    let t = await start('gin_rummy')
    for (let i = 0; i < 160 && t.game.status === 'active'; i++) {
      const p = who(t.game.current_turn ?? zach.id)
      t = await see(p, 'gin_rummy')
      t = await move(p, t, ginMove(t, p.id))
      if (i % 10 === 0) {
        const [{ data: hands }, { data: s }] = await Promise.all([admin.from('game_hands').select('cards'), admin.from('game_secrets').select('stock').single()])
        const all = [...hands!.flatMap((h) => h.cards.cards), ...s!.stock.stock, ...s!.stock.discards]
        expect(all.sort((a, b) => a - b)).toEqual(Array.from({ length: 52 }, (_, n) => n))
      }
    }
  }, 30_000)
})

describe('monopoly deal', () => {
  type Props = Record<string, { cards: string[]; buildings: string[] }>
  const pile = (...cards: string[]) => ({ cards, buildings: [] as string[] })
  const orange = pile('p-orange-1', 'p-orange-2', 'p-orange-3')
  async function table(o: { sam?: Props; zach?: Props; samBank?: string[]; zachBank?: string[]; samHand?: string[]; zachHand?: string[]; plays?: number }) {
    const t = await start('monopoly_deal')
    await arrange(t, {
      state: {
        plays: o.plays ?? 0,
        bank: { [sam.id]: o.samBank ?? [], [zach.id]: o.zachBank ?? [] },
        props: { [sam.id]: o.sam ?? {}, [zach.id]: o.zach ?? {} },
      },
      hands: [{ cards: o.zachHand ?? [] }, { cards: o.samHand ?? [] }],
      secret: { deck: ['m-1-1', 'm-1-2', 'm-1-3', 'm-1-4', 'm-1-5', 'm-1-6', 'm-2-1', 'm-2-2', 'm-2-3'], discards: [] },
    })
    return t
  }
  const state = (t: Turn) => t.game.public_state

  test('rent counts houses, hotels and doubles, and payment is chosen by the payer', async () => {
    let t = await table({
      sam: { orange: { ...orange, buildings: ['a-house-1', 'a-hotel-1'] } },
      zachBank: ['m-10-1', 'm-5-1', 'm-5-2', 'm-4-1'],
      zach: { blue: pile('p-blue-1'), sky: pile('p-sky-1') },
      samHand: ['r-pink.orange-1', 'a-double-1'],
    })
    t = await move(sam, t, { do: 'rent', card: 'r-pink.orange-1', color: 'orange', doubles: ['a-double-1'] })
    expect(state(t)).toMatchObject({ plays: 2, pending: { amount: 24 } })
    await expect(move(zach, t, { do: 'accept' })).rejects.toThrow('not_allowed')
    await expect(move(zach, t, { do: 'pay', cards: ['m-10-1'] })).rejects.toThrow('not_enough')
    t = await move(zach, t, { do: 'pay', cards: ['m-10-1', 'm-5-1', 'm-5-2', 'p-blue-1'] })
    expect(state(t).props[sam.id].blue.cards).toEqual(['p-blue-1'])
    expect(state(t).props[zach.id].blue).toBeUndefined()
    expect(state(t).bank[zach.id]).toEqual(['m-4-1'])
    expect(t.game.current_turn).toBe(sam.id)
  })

  test('someone who cannot cover it hands over everything, or nothing', async () => {
    let t = await table({ zachBank: ['m-1-9'], zach: { red: pile('w-any-1') }, samHand: ['a-debt-1', 'a-birthday-1'] })
    t = await move(sam, t, { do: 'debt', card: 'a-debt-1' })
    await expect(move(zach, t, { do: 'pay', cards: [] })).rejects.toThrow('not_enough')
    await expect(move(zach, t, { do: 'pay', cards: ['m-1-9', 'w-any-1'] })).rejects.toThrow('not_allowed')
    t = await move(zach, t, { do: 'pay', cards: ['m-1-9'] })
    t = await move(sam, t, { do: 'birthday', card: 'a-birthday-1' })
    t = await move(zach, t, { do: 'pay', cards: [] })
    expect(state(t).phase).toBe('play')
  })

  test('Just Say No can be answered with another', async () => {
    let t = await table({
      zach: { red: pile('p-red-1') }, samHand: ['a-sly-1', 'a-sly-2', 'a-no-1'], zachHand: ['a-no-2', 'a-no-3'],
    })
    t = await move(sam, t, { do: 'sly', card: 'a-sly-1', take: 'p-red-1' })
    t = await move(zach, t, { do: 'no', card: 'a-no-2' })
    expect(t.game.current_turn).toBe(sam.id)
    t = await move(sam, t, { do: 'accept' })
    expect(state(t).props[zach.id].red.cards).toEqual(['p-red-1'])
    t = await move(sam, t, { do: 'sly', card: 'a-sly-2', take: 'p-red-1' })
    t = await move(zach, t, { do: 'no', card: 'a-no-3' })
    t = await move(sam, t, { do: 'no', card: 'a-no-1' })
    t = await move(zach, t, { do: 'accept' })
    expect(state(t).props[sam.id].red.cards).toEqual(['p-red-1'])
    expect(state(t).plays).toBe(2)
  })

  test('full sets are safe from Sly and Forced Deals, but not from Deal Breakers', async () => {
    const built = { cards: [...orange.cards, 'w-any-1'], buildings: ['a-house-1'] }
    let t = await table({
      zach: { orange: built }, sam: { orange: pile('w-pink.orange-1') },
      samHand: ['a-sly-1', 'a-forced-1', 'a-breaker-1'],
    })
    await expect(move(sam, t, { do: 'sly', card: 'a-sly-1', take: 'p-orange-1' })).rejects.toThrow()
    // The fourth card is a spare, so it can be swapped.
    t = await move(sam, t, { do: 'forced', card: 'a-forced-1', take: 'w-any-1', give: 'w-pink.orange-1' })
    t = await move(zach, t, { do: 'accept' })
    expect(state(t).props[sam.id].orange.cards).toEqual(['w-any-1'])
    expect(state(t).props[zach.id].orange.cards).toContain('w-pink.orange-1')
    t = await move(sam, t, { do: 'breaker', card: 'a-breaker-1', color: 'orange' })
    t = await move(zach, t, { do: 'accept' })
    expect(state(t).props[sam.id].orange).toEqual({ cards: [...orange.cards, 'w-any-1'], buildings: ['a-house-1'] })
    expect(state(t).props[zach.id].orange).toEqual({ cards: ['w-pink.orange-1'], buildings: [] })
  })

  test('buildings need a full set, a house first, and not a railroad', async () => {
    const rail = pile('p-rail-1', 'p-rail-2', 'p-rail-3', 'p-rail-4')
    let t = await table({ sam: { orange, rail, red: pile('p-red-1') }, samHand: ['a-house-1', 'a-house-2', 'a-hotel-1', 'm-1-9'] })
    for (const [card, color] of [['a-hotel-1', 'orange'], ['a-house-1', 'red'], ['a-house-1', 'rail'], ['a-house-1', 'pink']]) {
      await expect(move(sam, t, { do: 'build', card, color })).rejects.toThrow()
    }
    t = await move(sam, t, { do: 'build', card: 'a-house-1', color: 'orange' })
    await expect(move(sam, t, { do: 'build', card: 'a-house-2', color: 'orange' })).rejects.toThrow()
    t = await move(sam, t, { do: 'build', card: 'a-hotel-1', color: 'orange' })
    expect(state(t).props[sam.id].orange.buildings).toEqual(['a-house-1', 'a-hotel-1'])
  })

  test('wilds move for free, but any-color wilds alone earn no rent', async () => {
    let t = await table({ sam: { pink: pile('w-pink.orange-1'), red: pile('w-any-1') }, samHand: ['r-red.yellow-1', 'm-1-9'], plays: 2 })
    await expect(move(sam, t, { do: 'move', card: 'w-pink.orange-1', color: 'red' })).rejects.toThrow()
    t = await move(sam, t, { do: 'move', card: 'w-pink.orange-1', color: 'orange' })
    expect(state(t)).toMatchObject({ plays: 2 })
    expect(state(t).props[sam.id].pink).toBeUndefined()
    await expect(move(sam, t, { do: 'rent', card: 'r-red.yellow-1', color: 'red' })).rejects.toThrow()
    t = await move(sam, t, { do: 'bank', card: 'm-1-9' })
    await expect(move(sam, t, { do: 'bank', card: 'r-red.yellow-1' })).rejects.toThrow('no_plays_left')
  })

  test('holding more than seven means discarding, and an empty hand draws five', async () => {
    const cards = ['m-3-1', 'm-3-2', 'm-3-3', 'm-4-1', 'm-4-2', 'm-4-3', 'm-5-1', 'm-5-2', 'm-10-1']
    let t = await table({ samHand: cards })
    t = await move(sam, t, { do: 'end' })
    expect(t.game).toMatchObject({ current_turn: sam.id, public_state: { phase: 'discard' } })
    await expect(move(sam, t, { do: 'discard', cards: ['m-3-1'] })).rejects.toThrow()
    t = await move(sam, t, { do: 'discard', cards: ['m-3-1', 'm-3-2'] })
    expect(state(t)).toMatchObject({ turn: zach.id, hands: { [sam.id]: 7, [zach.id]: 5 } })
  })

  test('three full colors wins, but only on your own turn', async () => {
    const two = { orange, blue: pile('p-blue-1', 'p-blue-2') }
    let t = await table({
      zach: { ...two, brown: pile('p-brown-1'), red: pile('p-red-1') },
      sam: { brown: pile('p-brown-2') }, samHand: ['a-forced-1', 'm-1-9'],
    })
    // Sam hands Zach the card that completes a third set.
    t = await move(sam, t, { do: 'forced', card: 'a-forced-1', take: 'p-red-1', give: 'p-brown-2' })
    t = await move(zach, t, { do: 'accept' })
    expect(t.game.status).toBe('active')
    t = await move(sam, t, { do: 'end' })
    expect(t.game).toMatchObject({ status: 'finished', winner_id: zach.id, current_turn: null })
  })

  test('whole games run to a winner and never lose a card', async () => {
    const games = Number(process.env.GAMES ?? 4)
    for (let g = 0; g < games; g++) {
      await admin.from('games').delete().not('id', 'is', null)
      let t = await start('monopoly_deal')
      let moves = 0
      for (; t.game.status === 'active' && moves < 1500; moves++) {
        const p = who(t.game.current_turn)
        if (t.game.public_state.players && t.hand && moves) t = await see(p, 'monopoly_deal')
        const action = dealMove(t, p.id, other(p).id)
        const before = t
        t = await move(p, t, action).catch((e) => {
          throw new Error(`${e.message}: ${JSON.stringify(action)} in ${JSON.stringify(before)}`)
        })
        if (moves % 5 === 0 || t.game.status === 'finished') await count(t)
      }
      expect(t.game.status).toBe('finished')
    }
  }, 600_000)

  async function count(t: Turn) {
    const [{ data: hands }, { data: secret }] = await Promise.all([
      admin.from('game_hands').select('player_id, cards'), admin.from('game_secrets').select('stock').single(),
    ])
    const s = state(t)
    const all = [
      ...hands!.flatMap((h) => h.cards.cards), ...secret!.stock.deck, ...secret!.stock.discards,
      ...Object.values<any>(s.bank).flat(),
      ...Object.values<any>(s.props).flatMap((p) => Object.values<any>(p).flatMap((x) => [...x.cards, ...x.buildings])),
    ]
    expect(all).toHaveLength(106)
    expect(new Set(all).size).toBe(106)
    expect(s.deck).toBe(secret!.stock.deck.length)
    for (const h of hands!) expect(s.hands[h.player_id]).toBe(h.cards.cards.length)
    // Money, properties and actions together are worth a fixed amount.
    expect(all.reduce((n, c) => n + value(c), 0)).toBe(TOTAL)
  }
  const TOTAL = 57 + 67 + 25 + 19 + 84
})
