// The rules of 11:01, checked in the database.
import { beforeAll, beforeEach, expect, test } from 'vitest'
import { groupSets, hasJackAndAce, winsWithout } from '../src/lib/eleven'
import { move, rpc, type Turn } from './bots'
import { addProfiles, admin, person, reset, type Person } from './local'

let zach: Person, sam: Person
beforeAll(async () => {
  await reset()
  ;[zach, sam] = await Promise.all([person('zach'), person('sam')])
  await addProfiles(zach, sam)
})
beforeEach(async () => {
  await admin.from('games').delete().not('id', 'is', null)
})

// Spades are 0 to 12, hearts 13 to 25, diamonds 26 to 38, clubs 39 to 51.
const S = 0, H = 13, D = 26, C = 39
const [ACE, TWO, NINE, JACK, QUEEN, KING] = [0, 1, 8, 10, 11, 12]
const dull = [S + 2, S + 5, H + 3, H + 6, D + 4, C + 7]
const see = (p: Person): Promise<Turn> => rpc(p, 'get_game', { game_type: 'eleven_one' })

async function start() {
  const made = await rpc(zach, 'start_game', { game_type: 'eleven_one' })
  return rpc(sam, 'join_game', { game_id: made.game.id })
}
type Setup = { sam?: number[]; zach?: number[]; samVault?: number[]; zachVault?: number[]; stock?: number[]; discards?: number[]; state?: object }
/** Sam to play, with whatever cards the test needs. */
async function ready(x: Setup) {
  const t = await start()
  const hands: [Person, number[], number[]][] = [
    [sam, x.sam ?? dull, x.samVault ?? [H + 9, H + 11]],
    [zach, x.zach ?? [S + 4, S + 7, H + 2, D + 2, D + 9, C + 5], x.zachVault ?? [D + 5, D + 6]],
  ]
  for (const [p, cards, vault] of hands)
    expect((await admin.from('game_hands').update({ cards: { cards, vault, known: [null, null] } }).eq('game_id', t.game.id).eq('player_id', p.id)).error).toBeNull()
  const discards = x.discards ?? [C + 9]
  await admin.from('game_secrets').update({ stock: { stock: x.stock ?? [C + 2, C + 3, C + 4, C + 6, C + 8], discards } }).eq('game_id', t.game.id)
  await admin.from('games').update({ public_state: { ...t.game.public_state, top: discards.at(-1), ...x.state } }).eq('id', t.game.id)
  return see(sam)
}
const draw = (p: Person, t: Turn, from = 'stock') => move(p, t, { do: 'draw', from })
const toss = (p: Person, t: Turn, card: number) => move(p, t, { do: 'discard', card })

test('deals six cards, a two-card Vault and one discard, and nobody sees too much', async () => {
  const t = await start()
  expect(t.game.current_turn).toBe(sam.id)
  expect(t.game.public_state).toMatchObject({ phase: 'draw', stock: 35, locked: 0 })
  const other = await see(zach)
  for (const { hand } of [t, other]) {
    expect([hand.cards.length, hand.vault.length]).toEqual([6, 2])
    expect(hand.known).toEqual([null, null])
  }
  const { data } = await admin.from('game_secrets').select('stock').eq('game_id', t.game.id).single()
  const all = [t.hand, other.hand].flatMap((h) => [...h.cards, ...h.vault]).concat(data!.stock.stock, data!.stock.discards)
  expect(all.sort((a, b) => a - b)).toEqual(Array.from({ length: 52 }, (_, i) => i))
  expect(Object.keys(t.game.public_state).sort()).toEqual(['locked', 'phase', 'players', 'stock', 'top'])
})

test('a turn is one draw, then one discard, and never the card just taken', async () => {
  let t = await ready({})
  await expect(toss(sam, t, dull[0])).rejects.toThrow('not_allowed')
  t = await draw(sam, t, 'discard')
  expect(t.hand.cards).toContain(C + 9)
  await expect(draw(sam, t)).rejects.toThrow('not_allowed')
  await expect(toss(sam, t, C + 9)).rejects.toThrow('not_allowed')
  await expect(toss(sam, t, H + 9)).rejects.toThrow('not_allowed') // a Vault card
  await expect(move(sam, t, { do: 'cambio', give: 0, take: 0 })).rejects.toThrow('not_allowed')
  t = await toss(sam, t, dull[0])
  expect(t.game).toMatchObject({ current_turn: zach.id, public_state: { top: dull[0], phase: 'draw' } })
  expect(t.hand.cards).toHaveLength(6)
})

test('a 9 shows the other Vault to the person who threw it, and only them', async () => {
  let t = await ready({ sam: [S + NINE, ...dull.slice(1)] })
  t = await toss(sam, await draw(sam, t), S + NINE)
  expect(t.hand.known).toEqual([D + 5, D + 6])
  expect((await see(zach)).hand.known).toEqual([null, null])
  expect(JSON.stringify(t.game)).not.toContain('known')
})

test('Cambio swaps the chosen Vault cards, uses the turn, and both keep track', async () => {
  let t = await ready({})
  for (const bad of [{}, { give: 0 }, { give: 2, take: 0 }, { give: -1, take: 0 }, { give: null, take: 1 }])
    await expect(move(sam, t, { do: 'cambio', ...bad })).rejects.toThrow('not_allowed')
  t = await move(sam, t, { do: 'cambio', give: 0, take: 1 })
  expect(t.hand).toMatchObject({ cards: dull, vault: [D + 6, H + 11], known: [null, H + 9] })
  expect((await see(zach)).hand).toMatchObject({ vault: [D + 5, H + 9], known: [D + 6, null] })
  expect(t.game).toMatchObject({ current_turn: zach.id, public_state: { event: { did: 'cambio', give: 0, take: 1 } } })
})

test('a 2 locks the discards for the other player and then for you', async () => {
  let t = await ready({ sam: [S + TWO, ...dull.slice(1)], zachVault: [D + 5, D + 6] })
  t = await toss(sam, await draw(sam, t), S + TWO)
  expect(t.game.public_state.locked).toBe(2)
  await expect(draw(zach, t, 'discard')).rejects.toThrow('not_allowed')
  t = await toss(zach, await draw(zach, t), S + 4)
  await expect(draw(sam, t, 'discard')).rejects.toThrow('not_allowed')
  t = await move(sam, t, { do: 'cambio', give: 0, take: 0 }) // still counts as a turn
  expect(t.game.public_state.locked).toBe(0)
  expect((await draw(zach, t, 'discard')).hand.cards).toContain(S + 4)
})

const sixes = [S + 5, H + 5, D + 5]
test.each<[string, Setup, number, boolean]>([
  ['three of a kind and a run, 11:01 in the hand', { sam: [S + JACK, H + JACK, D + JACK, C + ACE, C + 1] }, C + 7, true],
  ['both in the Vault', { sam: [...sixes, C + 4, C + 3], samVault: [H + JACK, H + ACE] }, C + 7, true],
  ['one in each', { sam: [S + JACK, H + JACK, D + JACK, C + 4, C + 3], samVault: [H + ACE, H + 7] }, C + 7, true],
  ['ace high run', { sam: [S + QUEEN, S + KING, S + ACE, C + 4, C + 3], samVault: [H + JACK, H + 7] }, C + 7, true],
  ['no going round the corner', { sam: [S + TWO, S + KING, S + ACE, C + 4, C + 3], samVault: [H + JACK, H + 7] }, C + 7, false],
  ['no jack', { sam: [...sixes, C + 4, C + 3], samVault: [H + 7, H + ACE] }, C + 7, false],
  ['no ace', { sam: [...sixes, C + 4, C + 3], samVault: [H + 7, H + JACK] }, C + 7, false],
  ['the jack is the card thrown away', { sam: [...sixes, C + 4, C + 3], samVault: [H + 7, H + ACE] }, H + JACK, false],
  ['runs across two suits', { sam: [S + 12, H + 0, H + 1, C + 4, C + 3], samVault: [H + JACK, S + ACE] }, C + 7, false],
])('winning: %s', async (_, setup, thrown, wins) => {
  const t = await ready({ ...setup, sam: [...setup.sam!, thrown], stock: [C + 2, C + 6, C + 8] })
  const seven = await draw(sam, t)
  expect(winsWithout(thrown, seven.hand.cards, seven.hand.vault)).toBe(wins)
  const end = await toss(sam, seven, thrown)
  expect(end.game).toMatchObject(wins ? { status: 'finished', winner_id: sam.id, current_turn: null } : { status: 'active' })
  if (wins) expect(end.game.public_state.result[zach.id].vault).toHaveLength(2)
})

test('Cambio can finish the game for either player, and the caller comes first', async () => {
  const sets = [...sixes, C + 2, C + 3, C + 4]
  const others = [S + 6, H + 6, D + 6, C + 6, C + 7, C + 8]
  const cambio = async (x: Setup) => (await move(sam, await ready(x), { do: 'cambio', give: 0, take: 0 })).game.winner_id
  expect(await cambio({ sam: sets, samVault: [S + 3, S + ACE], zachVault: [S + JACK, S + 2] })).toBe(sam.id)
  await admin.from('games').delete().not('id', 'is', null)
  expect(await cambio({ zach: sets, samVault: [S + JACK, S + 3], zachVault: [S + 2, S + ACE] })).toBe(zach.id)
  await admin.from('games').delete().not('id', 'is', null)
  // Each hands over the card the other was missing.
  expect(await cambio({ sam: sets, zach: others, samVault: [S + JACK, H + ACE], zachVault: [D + JACK, D + ACE] })).toBe(sam.id)
})

test('when the pile runs out, the discards under the top one come back', async () => {
  let t = await ready({ stock: [C + 2], discards: [S + 9, H + 9, D + 9, C + 9] })
  t = await draw(sam, t)
  expect(t.game.public_state).toMatchObject({ stock: 3, top: C + 9 })
})

test('forty whole games finish properly, with every card accounted for', async () => {
  let wins = 0
  for (let n = 0; n < 40; n++) {
    let t = n ? await rpc(zach, 'rematch_game', { game_id: (await see(zach)).game.id }) : await start()
    expect(t.game.current_turn).toBe(n % 2 ? zach.id : sam.id)
    for (let turn = 0; turn < 60 && t.game.status === 'active'; turn++) {
      const p = t.game.current_turn === zach.id ? zach : sam
      t = await see(p)
      if (Math.random() < 0.1) {
        t = await move(p, t, { do: 'cambio', give: turn % 2, take: Math.floor(Math.random() * 2) })
        continue
      }
      const { locked, top } = t.game.public_state
      const useful = !locked && top !== null && groupSets([...t.hand.cards, top]).sets.length > groupSets(t.hand.cards).sets.length
      t = await draw(p, t, useful ? 'discard' : 'stock')
      const { cards, vault } = t.hand
      const free = cards.filter((c: number) => c !== t.game.public_state.took)
      const winner = free.find((c: number) => winsWithout(c, cards, vault))
      const loose = groupSets(cards).rest.filter((c) => free.includes(c))
      t = await toss(p, t, winner ?? loose[Math.floor(Math.random() * loose.length)] ?? free[0])
      expect(t.game.status === 'finished').toBe(winner !== undefined)
    }
    const { data: secret } = await admin.from('game_secrets').select('stock').eq('game_id', t.game.id).single()
    const { data: hands } = await admin.from('game_hands').select('cards').eq('game_id', t.game.id)
    const all = [...secret!.stock.stock, ...secret!.stock.discards, ...hands!.flatMap((h) => [...h.cards.cards, ...h.cards.vault])]
    expect(new Set(all).size).toBe(52)
    expect(all).toHaveLength(52)
    if (t.game.status === 'finished') {
      wins++
      const { cards, vault } = t.game.public_state.result[t.game.winner_id]
      expect(groupSets(cards).sets).toHaveLength(2)
      expect(hasJackAndAce([...cards, ...vault])).toBe(true)
    } else await rpc(sam, 'leave_game', { game_id: t.game.id })
  }
  expect(wins).toBeGreaterThan(0)
}, 60_000)
