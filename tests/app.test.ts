// Drives the built site in Chrome at phone size, against the local Supabase.
// Set CHROME_PATH if Chrome is not found automatically.
import { mkdirSync } from 'node:fs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-core'
import { build, preview, type PreviewServer } from 'vite'
import { addProfiles, password, person, publishableKey, reset, url, type Person } from './local'

let browser: Browser, server: PreviewServer, site: string
let zach: Person, sam: Person, stranger: Person
const shots = 'test-shots'

beforeAll(async () => {
  mkdirSync(shots, { recursive: true })
  process.env.VITE_SUPABASE_URL = url
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = publishableKey
  process.env.NODE_ENV = 'production'
  const outDir = 'node_modules/.app-test'
  await Promise.all([
    build({ logLevel: 'error', mode: 'production', build: { outDir } }),
    reset().then(async () => {
      ;[zach, sam, stranger] = await Promise.all([person('zach'), person('sam'), person('stranger')])
      await addProfiles(zach, sam)
    }),
  ])
  // Served from a sub-folder, the way GitHub Pages does it.
  server = await preview({ base: '/our-site/', logLevel: 'error', build: { outDir }, preview: { port: 0 } })
  site = server.resolvedUrls!.local[0]
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await server?.close()
})

async function open(viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 })
  context.setDefaultTimeout(6000)
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(site)
  return { page, errors }
}
async function signIn(page: Page, email: string, pass = password) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(pass)
  await page.getByRole('button', { name: 'Sign in' }).click()
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

test('wrong password explains itself, then the right one works', async () => {
  const { page, errors } = await open()
  await page.getByLabel('Email').waitFor()
  await page.screenshot({ path: `${shots}/login.png` })
  await signIn(page, zach.email, 'not-the-password')
  await page.getByText('don’t match').waitFor()
  await signIn(page, zach.email)
  await page.getByRole('heading', { name: 'Hi, Zach' }).waitFor()
  expect(await page.getByText('from you and Sam').isVisible()).toBe(true)
  expect(errors).toEqual([])
})

test('stays signed in after a refresh, on the same page, until signing out', async () => {
  const { page } = await open()
  await signIn(page, sam.email)
  await page.getByRole('link', { name: 'Notes', exact: true }).click()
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
  for (const tab of ['Home', 'Photos', 'Notes', 'Song', 'Games']) {
    await page.getByRole('navigation').getByRole('link', { name: tab, exact: true }).click()
    await page.getByRole('heading', { level: 1 }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    expect(await fits(page), tab).toBe(true)
    await page.screenshot({ path: `${shots}/${name.replace(' ', '-')}-${tab.toLowerCase()}.png`, fullPage: true })
  }
  expect(errors).toEqual([])
})
