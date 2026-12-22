import { beforeAll, beforeEach, describe, expect, test } from 'vitest'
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

const call = (p: Person, fn: string, args = {}) => p.client.rpc(fn, args)
const play = (p: Person, g: { id: string; version: number }, col: number) =>
  call(p, 'play_connect_four', { game_id: g.id, col, expected_version: g.version })

/** Zach invites and Sam joins, so Sam goes first. */
async function start() {
  const made = await call(zach, 'create_connect_four')
  expect(made.error).toBeNull()
  const joined = await call(sam, 'join_connect_four', { game_id: made.data.id })
  expect(joined.error).toBeNull()
  return joined.data
}
async function playAll(game: any, cols: number[]) {
  for (const [i, col] of cols.entries()) {
    const { data, error } = await play(i % 2 ? zach : sam, game, col)
    expect(error).toBeNull()
    game = data
  }
  return game
}

describe('connect four', () => {
  test('inviting twice gives the same game, and you cannot join your own', async () => {
    const [a, b] = await Promise.all([call(zach, 'create_connect_four'), call(sam, 'create_connect_four')])
    expect(a.data.id).toBe(b.data.id)
    const owner = a.data.created_by === zach.id ? zach : sam
    expect((await call(owner, 'join_connect_four', { game_id: a.data.id })).data.status).toBe('waiting')
  })

  test('discs stack, turns alternate, and every move is saved', async () => {
    const game = await playAll(await start(), [3, 3, 0])
    expect(game.current_turn).toBe(zach.id)
    expect(game.public_state.moves).toEqual([3, 3, 0])
    expect(game.public_state.board[5 * 7 + 3]).toBe(1)
    expect(game.public_state.board[4 * 7 + 3]).toBe(2)
    expect(game.public_state.board[5 * 7 + 0]).toBe(1)
    expect((await zach.client.from('games').select('*').single()).data).toEqual(game)
  })

  test.each([
    ['across', [0, 0, 1, 1, 2, 2, 3], [35, 36, 37, 38]],
    ['across at the right edge, filled from the middle', [3, 0, 4, 0, 6, 0, 5], [38, 39, 40, 41]],
    ['up', [6, 0, 6, 0, 6, 0, 6], [20, 27, 34, 41]],
    ['diagonal rising', [0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3], [17, 23, 29, 35]],
    ['diagonal falling', [6, 5, 5, 4, 4, 3, 4, 3, 3, 0, 3], [17, 25, 33, 41]],
  ])('wins %s', async (_name, cols, line) => {
    const game = await playAll(await start(), cols)
    expect(game.status).toBe('finished')
    expect(game.winner_id).toBe(sam.id)
    expect(game.current_turn).toBeNull()
    expect([...game.public_state.line].sort((a: number, b: number) => a - b)).toEqual(line)
    expect((await play(zach, game, 0)).error?.message).toBe('game_not_active')
  })

  test('a run does not wrap around the edge of the board', async () => {
    // Sam holds 5 and 6 on the bottom row, then 0 and 1 on the row above.
    const game = await playAll(await start(), [5, 0, 6, 1, 0, 3, 1])
    expect(game.status).toBe('active')
  })

  test('a full board with no line is a draw', async () => {
    // Column order that fills the board without four in a row.
    const cols = [
      0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 2, 3, 2, 3, 2, 3, 3, 2, 3, 2, 3, 2, 4, 5, 4, 5, 4, 5, 5, 4, 5, 4, 5, 4, 6, 6,
      6, 6, 6, 6,
    ]
    const game = await playAll(await start(), cols)
    expect(game).toMatchObject({ status: 'finished', winner_id: null, current_turn: null })
  })

  test('refuses moves out of turn, in full columns, off the board and out of date', async () => {
    let game = await start()
    expect((await play(zach, game, 0)).error?.message).toBe('not_your_turn')
    expect((await play(sam, game, 7)).error?.message).toBe('bad_column')
    expect((await play(sam, game, -1)).error?.message).toBe('bad_column')
    game = await playAll(game, [0, 0, 0, 0, 0, 0])
    expect((await play(sam, game, 0)).error?.message).toBe('column_full')
    expect((await play(sam, { ...game, version: game.version - 1 }, 1)).error?.message).toBe('out_of_date')
  })

  test('a double tap plays once', async () => {
    const game = await start()
    const taps = await Promise.all([play(sam, game, 2), play(sam, game, 2), play(sam, game, 4)])
    expect(taps.filter((t) => !t.error)).toHaveLength(1)
    expect((await sam.client.from('games').select('public_state').single()).data!.public_state.moves).toHaveLength(1)
  })

  test('rematch swaps who goes first, and both tapping lands in one game', async () => {
    const done = await playAll(await start(), [6, 0, 6, 0, 6, 0, 6])
    const [a, b] = await Promise.all([zach, sam].map((p) => call(p, 'rematch_connect_four', { game_id: done.id })))
    expect(a.error ?? b.error).toBeNull()
    expect(a.data.id).toBe(b.data.id)
    expect(a.data.current_turn).toBe(zach.id)
    expect((await play(zach, a.data, 3)).error).toBeNull()
  })

  test('leaving removes an invitation, or hands over the win', async () => {
    const waiting = (await call(zach, 'create_connect_four')).data
    await call(sam, 'leave_connect_four', { game_id: waiting.id })
    expect((await zach.client.from('games').select('id')).data).toHaveLength(1)
    await call(zach, 'leave_connect_four', { game_id: waiting.id })
    expect((await zach.client.from('games').select('id')).data).toHaveLength(0)
    const game = await start()
    await call(sam, 'leave_connect_four', { game_id: game.id })
    expect((await zach.client.from('games').select('*').single()).data).toMatchObject({
      status: 'finished',
      winner_id: zach.id,
    })
  })

  test('nobody else can use any of it', async () => {
    const game = await start()
    for (const client of [stranger.client, visitor()]) {
      for (const [fn, args] of [
        ['create_connect_four', {}],
        ['join_connect_four', { game_id: game.id }],
        ['play_connect_four', { game_id: game.id, col: 0, expected_version: game.version }],
        ['rematch_connect_four', { game_id: game.id }],
        ['leave_connect_four', { game_id: game.id }],
        ['search_songs', { term: 'orange' }],
      ] as const) {
        expect((await client.rpc(fn, args)).error?.code, fn).toBe('42501')
      }
    }
  })
})

describe('who is online', () => {
  const join = (p: Person, topic = 'couple') =>
    new Promise<string>((done) => {
      const channel = p.client.channel(topic, { config: { private: true, presence: { key: p.id } } })
      channel.on('presence', { event: 'sync' }, () => {}).subscribe(async (status) => {
        if (status === 'SUBSCRIBED') await channel.track({})
        if (status !== 'CLOSED') done(status)
      })
    })

  test('you two see each other, and a stranger is turned away', async () => {
    expect(await join(zach)).toBe('SUBSCRIBED')
    expect(await join(sam)).toBe('SUBSCRIBED')
    expect(await join(stranger)).toBe('CHANNEL_ERROR')
    expect(await join(sam, 'something-else')).toBe('CHANNEL_ERROR')
    const seen = () => Object.keys(zach.client.getChannels()[0].presenceState()).sort()
    await expect.poll(seen, { timeout: 8000 }).toEqual([zach.id, sam.id].sort())
    await Promise.all([zach, sam, stranger].map((p) => p.client.removeAllChannels()))
  }, 20_000)
})
