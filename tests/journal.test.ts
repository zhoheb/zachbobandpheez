// The journal, date ideas and love counter: who may read and change what.
import { beforeAll, expect, test } from 'vitest'
import { addProfiles, admin, person, reset, visitor, type Person } from './local'

let zach: Person, sam: Person, stranger: Person, today: string
const DENIED = '42501'
const daysAgo = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)
const bodies = async (p: Person, day: string) =>
  (await p.client.from('journal_entries').select('body').eq('day', day)).data!.map((e) => e.body).sort()
const good = async (q: PromiseLike<{ error: unknown }>) => expect((await q).error).toBeNull()

beforeAll(async () => {
  await reset()
  ;[zach, sam, stranger] = await Promise.all([person('zach'), person('sam'), person('stranger')])
  await addProfiles(zach, sam)
  today = (await zach.client.rpc('song_day')).data
})

test('one prompt a day, only for today, signed by its real author', async () => {
  const prompts = () => zach.client.from('journal_prompts')
  expect((await prompts().insert({ prompt: 'x', day: daysAgo(3) })).error?.code).toBe(DENIED)
  expect((await prompts().insert({ prompt: 'x', author_id: sam.id })).error?.code).toBe(DENIED)
  expect((await prompts().insert({ prompt: 'x', written: [sam.id] })).error?.code).toBe(DENIED)
  expect((await prompts().insert({ prompt: '  ' })).error).not.toBeNull()
  await good(prompts().insert({ prompt: 'First?' }))
  expect((await sam.client.from('journal_prompts').insert({ prompt: 'Second?' })).error?.code).toBe('23505')
  expect((await sam.client.from('journal_prompts').update({ prompt: 'Mine' }).eq('day', today).select()).data).toEqual([])
  expect((await prompts().update({ prompt: 'Better?' }).eq('day', today).select()).data).toHaveLength(1)
  expect((await prompts().update({ written: [] }).eq('day', today)).error?.code).toBe(DENIED)
  expect((await prompts().delete().eq('day', today)).error?.code).toBe(DENIED)
})

test('an answer stays hidden until the other person has answered', async () => {
  await good(zach.client.from('journal_entries').insert({ day: today, body: 'From Zach' }))
  expect(await bodies(sam, today)).toEqual([])
  expect((await sam.client.from('journal_prompts').select('written').single()).data!.written).toEqual([zach.id])
  expect((await zach.client.from('journal_prompts').update({ prompt: 'Changed' }).eq('day', today).select()).data).toEqual([])

  await good(sam.client.from('journal_entries').insert({ day: today, body: 'From Sam' }))
  expect(await bodies(sam, today)).toEqual(['From Sam', 'From Zach'])
  expect(await bodies(zach, today)).toEqual(['From Sam', 'From Zach'])

  expect((await zach.client.from('journal_entries').insert({ day: today, body: 'Again' })).error?.code).toBe('23505')
  expect((await sam.client.from('journal_entries').update({ body: 'Hacked' }).eq('author_id', zach.id).select()).data).toEqual([])
  await good(zach.client.from('journal_entries').update({ body: 'From Zach, edited' }).eq('author_id', zach.id))
  expect(await bodies(sam, today)).toEqual(['From Sam', 'From Zach, edited'])
})

test('yesterday can still be answered, older days cannot and are open', async () => {
  for (const n of [1, 5]) {
    await good(admin.from('journal_prompts').insert({ day: daysAgo(n), author_id: sam.id, prompt: `${n} ago` }))
    await good(admin.from('journal_entries').insert({ day: daysAgo(n), author_id: sam.id, body: `Sam ${n}` }))
  }
  expect(await bodies(zach, daysAgo(1))).toEqual([])
  expect(await bodies(zach, daysAgo(5))).toEqual(['Sam 5'])
  expect((await zach.client.from('journal_entries').insert({ day: daysAgo(5), body: 'Late' })).error?.code).toBe(DENIED)
  await good(zach.client.from('journal_entries').insert({ day: daysAgo(1), body: 'Just in time' }))
  expect(await bodies(zach, daysAgo(1))).toEqual(['Just in time', 'Sam 1'])
})

test('either of you can edit a date idea, but only its author can delete it', async () => {
  const { data } = await zach.client.from('date_ideas').insert({ title: 'Picnic' }).select().single()
  const row = (p: Person) => p.client.from('date_ideas')
  expect((await row(sam).update({ done_on: today, title: 'Big picnic' }).eq('id', data.id).select()).data).toHaveLength(1)
  expect((await row(sam).update({ author_id: sam.id }).eq('id', data.id)).error?.code).toBe(DENIED)
  expect((await row(sam).delete().eq('id', data.id).select()).data).toEqual([])
  expect((await row(sam).insert({ title: 'x', place: 'moon' })).error).not.toBeNull()
  expect((await row(zach).delete().eq('id', data.id).select()).data).toHaveLength(1)
})

test('the love counter adds up, and cannot be written to directly', async () => {
  const score = async () => {
    const { data, error } = await zach.client.rpc('love_score')
    expect(error).toBeNull()
    return (p: Person, kind: string, field = 'points') => data.find((r: any) => r.person_id === p.id && r.kind === kind)?.[field] ?? 0
  }
  await zach.client.rpc('record_visit')
  await zach.client.rpc('record_visit')
  const taps = await Promise.all(Array.from({ length: 13 }, () => sam.client.rpc('love_you_more')))
  expect(Math.max(...taps.map((t) => t.data))).toBe(10)
  await good(zach.client.from('notes').insert([{ body: 'a' }, { body: 'b' }]))
  await good(sam.client.from('photos').insert(Array.from({ length: 8 }, (_, i) => ({ storage_path: `${sam.id}/${i}.jpg` }))))
  await good(admin.from('photos').insert({ uploader_id: sam.id, storage_path: `${sam.id}/old.jpg`, created_at: `${daysAgo(30)}T17:00:00Z` }))
  await good(admin.from('games').insert({ type: 'mastermind', status: 'finished', created_by: zach.id, public_state: { players: [zach.id, sam.id] } }))
  await good(admin.from('games').insert({ type: 'mastermind', status: 'waiting', created_by: zach.id }))

  const points = await score()
  expect([points(zach, 'visits'), points(sam, 'visits'), points(zach, 'taps'), points(sam, 'taps')]).toEqual([1, 1, 0, 10])
  expect(points(zach, 'notes')).toBe(2)
  expect([points(sam, 'photos'), points(sam, 'photos', 'this_week')]).toEqual([6, 5])
  expect([points(zach, 'games'), points(sam, 'games')]).toEqual([1, 1])
  expect([points(zach, 'journal'), points(sam, 'journal')]).toEqual([3, 5])

  const days = zach.client.from('love_days')
  expect((await days.insert({ person_id: zach.id, day: daysAgo(9), taps: 10 })).error?.code).toBe(DENIED)
  expect((await days.update({ taps: 10 }).eq('person_id', zach.id)).error?.code).toBe(DENIED)
})

test('outsiders get nothing', async () => {
  for (const client of [visitor(), stranger.client]) {
    for (const table of ['journal_prompts', 'journal_entries', 'date_ideas', 'love_days']) {
      expect((await client.from(table).select('*')).data ?? []).toEqual([])
    }
    for (const fn of ['record_visit', 'love_you_more', 'love_score']) expect((await client.rpc(fn)).error?.code).toBe(DENIED)
    expect((await client.from('date_ideas').insert({ title: 'x' })).error?.code).toBe(DENIED)
    expect((await client.from('journal_prompts').insert({ prompt: 'x' })).error?.code).toBe(DENIED)
    expect((await client.from('journal_entries').insert({ day: today, body: 'x' })).error?.code).toBe(DENIED)
  }
})
