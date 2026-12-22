// Two people using the site at the same time, on two phones.
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Page } from 'playwright-core'
import { admin } from './local'
import { fits, goTo, open, sam, shots, signIn, startSite, stopSite, zach } from './site'

let a: Page, b: Page
const errors: string[][] = []
const tracks = ['Clementine', 'Orange Crush', 'Sunset'].map((title, i) => ({
  track_id: i + 1,
  title,
  artist: `Artist ${i + 1}`,
  album: 'Album',
  artwork_url: `https://covers.test/${i + 1}/100x100bb.jpg`,
  track_url: 'https://music.apple.com/us/album/1',
}))

beforeAll(async () => {
  await startSite()
  ;[a, b] = await Promise.all(
    [zach, sam].map(async (who) => {
      const { page, errors: list } = await open()
      errors.push(list)
      // Stand-ins for Apple, so this runs without the internet. Large covers fail, to test the fallback.
      await page.context().route('**/rpc/search_songs', (r) => r.fulfill({ json: tracks }))
      await page.context().route('https://covers.test/**', (r) =>
        r.request().url().includes('100x100')
          ? r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#27566b"/><circle cx="50" cy="50" r="28" fill="#f4c95d"/></svg>' })
          : r.abort(),
      )
      await signIn(page, who.email)
      await page.getByRole('heading', { level: 1 }).waitFor()
      return page
    }),
  )
}, 60_000)
afterAll(stopSite)

const seen = (page: Page, text: string | RegExp) => page.getByText(text).first().waitFor()

const result = (page: Page) => page.getByRole('list', { name: 'Songs' })

test('each sees when the other is here', async () => {
  await seen(a, 'Sam is here right now')
  await seen(b, 'Zach is here right now')
})

test('notes arrive live, and only the author can change them', async () => {
  await goTo(a, 'Notes')
  await a.getByLabel('New note').fill('Good morning!\nMiss you <b>lots</b>')
  await a.getByRole('button', { name: 'Leave note' }).click()
  await seen(b, 'Good morning!') // on Home, without touching anything
  await goTo(b, 'Notes')
  await seen(b, 'Miss you <b>lots</b>')
  expect(await b.getByRole('button', { name: 'Edit' }).count()).toBe(0)

  await a.getByRole('button', { name: 'Edit' }).click()
  await a.getByLabel('Edit note').fill('Good afternoon!')
  await a.getByRole('button', { name: 'Save' }).click()
  await seen(b, 'Good afternoon!')
  await seen(b, '(edited)')
  await b.getByLabel('New note').fill('Same to you')
  await b.getByRole('button', { name: 'Leave note' }).click()
  await seen(a, 'Same to you')
  await Promise.all([a, b].map((p, i) => p.screenshot({ path: `${shots}/notes-${i}.png`, fullPage: true })))

  await a.getByRole('button', { name: 'Delete' }).click()
  await a.getByRole('button', { name: 'Delete note' }).click()
  await b.getByText('Good afternoon!').waitFor({ state: 'detached' })
})

test('a note that fails to send is kept', async () => {
  await a.route('**/rest/v1/notes*', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()))
  await a.getByLabel('New note').fill('Do not lose me')
  await a.getByRole('button', { name: 'Leave note' }).click()
  await seen(a, 'Your note is still here')
  expect(await a.getByLabel('New note').inputValue()).toBe('Do not lose me')
  await a.unroute('**/rest/v1/notes*')
  await a.getByRole('button', { name: 'Leave note' }).click()
  await seen(b, 'Do not lose me')
})

test('photos are shrunk, uploaded with captions, and shown to both', async () => {
  // A noisy 4000 x 3000 picture, which is about as hard to shrink as photos get.
  const big = await a.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 4000, height: 3000 })
    const c = canvas.getContext('2d')!
    for (let i = 0; i < 60000; i++) {
      c.fillStyle = `hsl(${(i * 37) % 60} 80% ${30 + (i % 50)}%)`
      c.fillRect((i * 7919) % 4000, (i * 104729) % 3000, 40, 30)
    }
    const blob = await new Promise<Blob>((ok) => canvas.toBlob((x) => ok(x!), 'image/jpeg', 0.95))
    const text = await new Promise<string>((ok) => {
      const reader = new FileReader()
      reader.onload = () => ok(String(reader.result))
      reader.readAsDataURL(blob)
    })
    return text.split(',')[1]
  })
  const file = { name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(big, 'base64') }
  expect(file.buffer.length).toBeGreaterThan(1_000_000)

  await goTo(a, 'Photos')
  await a.locator('input[type=file]').setInputFiles([
    file,
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: file.buffer },
    { name: 'broken.heic', mimeType: 'image/heic', buffer: Buffer.from('not a photo') },
  ])
  await a.getByLabel('Caption').first().fill('Orange everything')
  await a.getByLabel('Date taken').first().fill('2026-10-31')
  await a.screenshot({ path: `${shots}/photos-adding.png`, fullPage: true })
  await a.getByRole('button', { name: 'Add 3 photos' }).click()
  await a.getByText('can’t open this photo').waitFor({ timeout: 20_000 })
  await a.getByRole('button', { name: 'Don’t add this one' }).click()

  const { data: rows } = await admin.from('photos').select('*')
  expect(rows).toHaveLength(2)
  const { data: files } = await admin.storage.from('photos').list(zach.id)
  const stored = files!.filter((f) => rows!.some((r) => r.storage_path.includes(f.name.split('.')[0])))
  expect(stored).toHaveLength(4)
  for (const f of stored) expect(f.metadata!.size).toBeLessThanOrEqual(f.name.includes('thumb') ? 70_000 : 400_000)

  await goTo(b, 'Photos')
  await b.getByRole('button', { name: 'Orange everything' }).click()
  const dialog = b.getByRole('dialog')
  await dialog.getByText('Taken Oct 31').waitFor()
  await expect.poll(() => dialog.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(640)
  expect(await dialog.getByRole('button', { name: 'Delete' }).count()).toBe(0)
  await b.screenshot({ path: `${shots}/photo-open.png` })
  await dialog.getByRole('button', { name: 'Close' }).click()
  await b.screenshot({ path: `${shots}/photos.png`, fullPage: true })

  await a.getByRole('button', { name: 'without a caption' }).click()
  await a.getByRole('button', { name: 'Edit' }).click()
  await a.getByRole('dialog').getByLabel('Caption').fill('Second one')
  await a.getByRole('button', { name: 'Save' }).click()
  await b.getByRole('button', { name: 'Second one' }).waitFor()
  await a.getByRole('button', { name: 'Delete' }).click()
  await a.getByRole('button', { name: 'Delete photo' }).click()
  await b.getByRole('button', { name: 'Second one' }).waitFor({ state: 'detached' })
}, 45_000)

test('each picks a song, and can change it', async () => {
  await admin.from('songs').insert(
    ['2026-01-01', '2026-01-02', '2026-01-03'].map((song_date, i) => ({
      ...tracks[i], picker_id: i % 2 ? zach.id : sam.id, song_date, message: 'An old one',
    })),
  )
  await goTo(a, 'Song')
  await a.getByLabel('Pick your song for today').fill('orange')
  await result(a).getByRole('button', { name: 'Orange Crush' }).waitFor()
  await a.screenshot({ path: `${shots}/song-search.png` })
  await result(a).getByRole('button', { name: 'Orange Crush' }).click()
  await a.getByLabel('Message').fill('This one is you')
  await a.getByRole('button', { name: 'Make it my song today' }).click()
  await seen(a, 'You picked')

  await goTo(b, 'Home')
  await seen(b, 'Zach picked')
  await seen(b, 'This one is you')
  await goTo(b, 'Song')
  await b.getByLabel('Pick your song for today').fill('sun')
  await result(b).getByRole('button', { name: 'Sunset' }).click()
  await b.getByRole('button', { name: 'Make it my song today' }).click()
  await seen(a, 'Sam picked')

  await a.getByRole('button', { name: 'Change' }).click()
  await a.getByLabel('Pick a different song').fill('clem')
  await result(a).getByRole('button', { name: 'Clementine' }).click()
  await a.getByRole('button', { name: 'Make it my song today' }).click()
  await b.getByRole('heading', { name: 'Clementine' }).waitFor()
  expect(await b.getByRole('link', { name: 'Listen on Apple Music' }).count()).toBe(2)
  await b.screenshot({ path: `${shots}/song.png`, fullPage: true })

  await b.getByRole('button', { name: /Orange Crush by/ }).click()
  await b.getByRole('dialog').getByText('An old one').waitFor()
  await b.getByRole('button', { name: 'Close' }).click()
}, 30_000)

test('connect four plays live, survives a refresh, and rematches', async () => {
  const column = (page: Page, n: number) => page.getByRole('button', { name: `Column ${n}`, exact: true })
  await goTo(a, 'Games')
  await a.getByRole('link', { name: 'Connect Four' }).click()
  await a.getByRole('button', { name: 'Start a game' }).click()
  await b.getByRole('navigation').getByText('Your move').waitFor()
  await b.screenshot({ path: `${shots}/your-move.png` })
  await goTo(b, 'Home')
  await b.getByRole('link', { name: 'Zach wants to play' }).click()
  await b.getByRole('button', { name: 'Join, and go first' }).click()

  const turns: [Page, number][] = [[b, 4], [a, 4], [b, 3], [a, 4], [b, 5]]
  for (const [page, n] of turns) await column(page, n).click()
  await seen(a, 'Your turn')
  await a.reload()
  await expect.poll(() => a.locator('.board .disc').count()).toBe(5)
  await seen(a, 'Here now')
  await a.screenshot({ path: `${shots}/connect-four.png`, fullPage: true })
  expect(await column(b, 1).isDisabled()).toBe(true)
  await column(a, 2).click()
  await column(b, 6).click()
  await seen(b, 'You won!')
  await seen(a, 'Sam won')
  await b.waitForTimeout(500)
  await b.screenshot({ path: `${shots}/connect-four-won.png`, fullPage: true })

  await a.getByRole('button', { name: 'Rematch' }).click()
  await seen(a, 'Your turn')
  await seen(b, 'Zach’s turn')
  await column(a, 1).click()
  await seen(b, 'Your turn')
  await b.getByRole('button', { name: 'Give up this game' }).click()
  await b.getByRole('button', { name: 'Give Zach the win' }).click()
  await seen(a, 'Sam gave up. You win!')
  await goTo(a, 'Games')
  await seen(a, 'Wins: you 1, Sam 1')
}, 40_000)

test('comes up to date after losing the connection', async () => {
  await goTo(a, 'Notes')
  await a.context().setOffline(true)
  await sam.client.from('notes').insert({ body: 'Sent while you were offline' })
  await a.waitForTimeout(500)
  await a.context().setOffline(false)
  await seen(a, 'Sent while you were offline')
})

test('leaving is noticed, and nothing broke along the way', async () => {
  await goTo(a, 'Home')
  await seen(a, 'Sam is here right now')
  for (const page of [a, b]) {
    for (const tab of ['Home', 'Journal', 'Photos', 'Notes', 'Song', 'Dates', 'Games']) {
      await goTo(page, tab)
      await page.waitForTimeout(150)
      expect(await fits(page), tab).toBe(true)
    }
  }
  await goTo(a, 'Home')
  await a.waitForTimeout(400)
  await a.screenshot({ path: `${shots}/home-full.png`, fullPage: true })
  await a.setViewportSize({ width: 1280, height: 800 })
  await a.screenshot({ path: `${shots}/home-full-laptop.png`, fullPage: true })
  await goTo(a, 'Song')
  await a.waitForTimeout(300)
  await a.screenshot({ path: `${shots}/song-laptop.png`, fullPage: true })
  await goTo(a, 'Home')
  await b.getByRole('button', { name: 'Sign out' }).click()
  await b.getByLabel('Password').waitFor()
  await a.getByText('Sam is here right now').waitFor({ state: 'detached' })
  expect(errors).toEqual([[], []])
}, 30_000)
