import { beforeAll, describe, expect, test } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { addProfiles, admin, person, reset, visitor, type Person } from './local'

let zach: Person, sam: Person, stranger: Person
let gameId: string, noteId: string, photoPath: string

const song = {
  track_id: 1,
  title: 'Clementine',
  artist: 'Someone',
  artwork_url: 'https://example.test/a.jpg',
  track_url: 'https://example.test/t',
}
const pixel = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' })
const tables = ['profiles', 'photos', 'notes', 'songs', 'games', 'game_hands', 'game_secrets']
const DENIED = '42501'

beforeAll(async () => {
  await reset()
  ;[zach, sam, stranger] = await Promise.all([person('zach'), person('sam'), person('stranger')])
  await addProfiles(zach, sam)

  // One row in every table, so an empty answer means "blocked", not "no data".
  const note = await zach.client.from('notes').insert({ body: 'hello' }).select().single()
  expect(note.error).toBeNull()
  noteId = note.data.id
  photoPath = `${zach.id}/${crypto.randomUUID()}.jpg`
  expect((await zach.client.storage.from('photos').upload(photoPath, pixel)).error).toBeNull()
  expect((await zach.client.from('photos').insert({ storage_path: photoPath })).error).toBeNull()
  expect((await zach.client.from('songs').insert(song)).error).toBeNull()
  const game = await admin
    .from('games')
    .insert({ type: 'gin_rummy', status: 'active', created_by: zach.id, current_turn: zach.id })
    .select()
    .single()
  expect(game.error).toBeNull()
  gameId = game.data.id
  const hands = await admin.from('game_hands').insert([
    { game_id: gameId, player_id: zach.id, cards: ['AS'] },
    { game_id: gameId, player_id: sam.id, cards: ['KH'] },
  ])
  expect(hands.error).toBeNull()
  expect((await admin.from('game_secrets').insert({ game_id: gameId, stock: ['2C'] })).error).toBeNull()
})

describe('people who should see nothing', () => {
  const outsiders: [string, () => SupabaseClient][] = [
    ['signed-out visitor', visitor],
    ['third account', () => stranger.client],
  ]
  for (const [who, client] of outsiders) {
    test.each(tables)(`${who} reads nothing from %s`, async (table) => {
      const { data } = await client().from(table).select('*')
      expect(data ?? []).toEqual([])
    })
    test(`${who} cannot write`, async () => {
      expect((await client().from('notes').insert({ body: 'x' })).error?.code).toBe(DENIED)
      expect((await client().from('songs').insert(song)).error?.code).toBe(DENIED)
      expect(
        (await client().from('profiles').insert({ id: stranger.id, slot: 1, display_name: 'x' })).error?.code,
      ).toBe(DENIED)
    })
    test(`${who} cannot reach photo files`, async () => {
      const bucket = client().storage.from('photos')
      expect((await bucket.download(photoPath)).error).not.toBeNull()
      expect((await bucket.createSignedUrl(photoPath, 60)).error).not.toBeNull()
      expect((await bucket.list(zach.id)).data ?? []).toEqual([])
      expect((await bucket.upload(`${stranger.id}/x.jpg`, pixel)).error).not.toBeNull()
    })
  }
  test('photo files have no public address', async () => {
    const { data } = visitor().storage.from('photos').getPublicUrl(photoPath)
    expect((await fetch(data.publicUrl)).ok).toBe(false)
  })
  test('nobody can sign up', async () => {
    const { error } = await visitor().auth.signUp({
      email: `new-${crypto.randomUUID()}@example.test`,
      password: 'long-enough-password',
    })
    expect(error?.code).toBe('signup_disabled')
  })
  test('nobody can sign in anonymously', async () => {
    expect((await visitor().auth.signInAnonymously()).error).not.toBeNull()
  })
  test('a third profile does not fit', async () => {
    for (const slot of [1, 2, 3]) {
      expect((await admin.from('profiles').insert({ id: stranger.id, slot, display_name: 'x' })).error).not.toBeNull()
    }
  })
})

describe('the two of you', () => {
  test('see each other and shared content', async () => {
    for (const table of ['profiles', 'photos', 'notes', 'songs', 'games']) {
      const { data, error } = await sam.client.from(table).select('*')
      expect(error).toBeNull()
      expect(data).toHaveLength(table === 'profiles' ? 2 : 1)
    }
    const link = await sam.client.storage.from('photos').createSignedUrl(photoPath, 60)
    expect(link.error).toBeNull()
    expect((await fetch(link.data!.signedUrl)).ok).toBe(true)
  })
  test('cannot change or delete the other person’s things', async () => {
    const edit = await sam.client.from('notes').update({ body: 'changed' }).eq('id', noteId).select()
    expect(edit.data).toEqual([])
    await sam.client.from('notes').delete().eq('id', noteId)
    await sam.client.from('photos').delete().eq('storage_path', photoPath)
    await sam.client.storage.from('photos').remove([photoPath])
    expect((await zach.client.from('notes').select('body').eq('id', noteId).single()).data?.body).toBe('hello')
    expect((await zach.client.from('photos').select('*')).data).toHaveLength(1)
    expect((await zach.client.storage.from('photos').download(photoPath)).error).toBeNull()
  })
  test('cannot post as the other person', async () => {
    expect((await sam.client.from('notes').insert({ body: 'x', author_id: zach.id })).error?.code).toBe(DENIED)
    expect((await sam.client.from('notes').update({ author_id: zach.id }).eq('id', noteId)).error?.code).toBe(DENIED)
    expect((await sam.client.storage.from('photos').upload(`${zach.id}/x.jpg`, pixel)).error).not.toBeNull()
    expect((await sam.client.from('photos').insert({ storage_path: `${zach.id}/x.jpg` })).error).not.toBeNull()
  })
  test('can edit and delete their own note', async () => {
    const made = await sam.client.from('notes').insert({ body: 'one' }).select().single()
    const edited = await sam.client.from('notes').update({ body: 'two' }).eq('id', made.data.id).select().single()
    expect(edited.data.body).toBe('two')
    expect(Date.parse(edited.data.updated_at)).toBeGreaterThan(Date.parse(made.data.updated_at))
    expect((await sam.client.from('notes').delete().eq('id', made.data.id).select()).data).toHaveLength(1)
  })
  test('get one song each per day, and cannot backdate', async () => {
    expect((await sam.client.from('songs').insert(song)).error).toBeNull()
    expect((await sam.client.from('songs').insert(song)).error?.code).toBe('23505')
    expect((await sam.client.from('songs').insert({ ...song, song_date: '2020-01-01' })).error?.code).toBe(DENIED)
  })
  test('cannot rewrite an old pick', async () => {
    const old = await admin
      .from('songs').insert({ ...song, picker_id: sam.id, song_date: '2020-01-01' }).select().single()
    expect(old.error).toBeNull()
    expect((await sam.client.from('songs').update({ title: 'x' }).eq('id', old.data.id).select()).data).toEqual([])
  })
  test('cannot upload non-images', async () => {
    const page = new Blob(['<script></script>'], { type: 'text/html' })
    expect((await sam.client.storage.from('photos').upload(`${sam.id}/x.html`, page)).error).not.toBeNull()
  })
})

describe('games', () => {
  test('each player sees only their own hand', async () => {
    for (const [me, card] of [[zach, 'AS'], [sam, 'KH']] as const) {
      const { data } = await me.client.from('game_hands').select('*')
      expect(data).toEqual([{ game_id: gameId, player_id: me.id, cards: [card] }])
    }
  })
  test('the stock is unreadable', async () => {
    expect((await zach.client.from('game_secrets').select('*')).error?.code).toBe(DENIED)
  })
  test('browsers cannot write game state', async () => {
    const c = zach.client
    expect((await c.from('games').insert({ type: 'connect_four', created_by: zach.id })).error?.code).toBe(DENIED)
    expect((await c.from('games').update({ winner_id: zach.id }).eq('id', gameId)).error?.code).toBe(DENIED)
    expect((await c.from('games').delete().eq('id', gameId)).error?.code).toBe(DENIED)
    expect((await c.from('game_hands').update({ cards: [] }).eq('game_id', gameId)).error?.code).toBe(DENIED)
  })
})

describe('live updates', () => {
  test('a new note reaches the other person, and not a stranger', async () => {
    const seen: Record<string, string[]> = { sam: [], stranger: [] }
    const listen = async (name: string, p: Person) => {
      await p.client.realtime.setAuth()
      await new Promise<void>((ok, fail) => {
        p.client
          .channel(`notes-${name}`)
          .on('system', {}, (m: { status: string; message: string }) =>
            m.status === 'ok' ? ok() : fail(new Error(m.message)))
          .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notes' }, (m) =>
            seen[name].push(m.new.body))
          .subscribe((s, e) => { if (s === 'CHANNEL_ERROR') fail(e ?? new Error(s)) })
      })
    }
    await Promise.all([listen('sam', sam), listen('stranger', stranger)])
    await zach.client.from('notes').insert({ body: 'live!' })
    await expect.poll(() => seen.sam, { timeout: 8000 }).toEqual(['live!'])
    await new Promise((r) => setTimeout(r, 1500))
    expect(seen.stranger).toEqual([])
    await Promise.all([sam, stranger].map((p) => p.client.removeAllChannels()))
  }, 20_000)
})
