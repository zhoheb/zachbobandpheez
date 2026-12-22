// Signing in, and every page while the site is still empty.
import { afterAll, beforeAll, expect, test } from 'vitest'
import { fits, goTo, open, sam, shots, signIn, startSite, stopSite, stranger, zach } from './site'

beforeAll(startSite, 60_000)
afterAll(stopSite)

test('wrong password explains itself, then the right one works', async () => {
  const { page, errors } = await open()
  await page.getByLabel('Email').waitFor()
  await page.screenshot({ path: `${shots}/login.png` })
  await signIn(page, zach.email, 'not-the-password')
  await page.getByText('don’t match').waitFor()
  await signIn(page, zach.email)
  await page.getByRole('heading', { name: 'Hi, Zach' }).waitFor()
  expect(errors).toEqual([])
})

test('stays signed in after a refresh, on the same page, until signing out', async () => {
  const { page } = await open()
  await signIn(page, sam.email)
  await goTo(page, 'Notes')
  await page.reload()
  await page.getByRole('heading', { name: 'Notes', level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByLabel('Password').waitFor()
  await page.reload()
  await page.getByLabel('Password').waitFor()
})

test('a third account gets the private page', async () => {
  const { page } = await open()
  await signIn(page, stranger.email)
  await page.getByRole('heading', { name: 'This one’s private' }).waitFor()
  expect(await page.getByRole('navigation').count()).toBe(0)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByLabel('Password').waitFor()
})

test('a failed connection offers a retry that works', async () => {
  const { page } = await open()
  await page.route('**/rest/v1/profiles*', (r) => r.abort())
  await signIn(page, zach.email)
  const retry = page.getByRole('button', { name: 'Try again' })
  // supabase-js retries on its own for several seconds first.
  await retry.waitFor({ timeout: 15_000 })
  await page.unroute('**/rest/v1/profiles*')
  await retry.click()
  await page.getByRole('heading', { name: 'Hi, Zach' }).waitFor()
}, 25_000)

test.each([
  ['small phone', 320, 568],
  ['phone', 390, 844],
  ['laptop', 1280, 800],
])('every page fits on a %s', async (name, width, height) => {
  const { page, errors } = await open({ width, height })
  expect(await fits(page)).toBe(true)
  await signIn(page, zach.email)
  for (const tab of ['Home', 'Journal', 'Photos', 'Notes', 'Song', 'Dates', 'Games']) {
    await goTo(page, tab)
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    expect(await fits(page), tab).toBe(true)
    await page.screenshot({ path: `${shots}/${name.replace(' ', '-')}-${tab.toLowerCase()}.png`, fullPage: true })
  }
  expect(errors).toEqual([])
})
