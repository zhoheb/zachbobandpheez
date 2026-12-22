// Builds the site and opens it in Chrome, against the local Supabase.
// Set CHROME_PATH if Chrome is not found automatically.
import { mkdirSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright-core'
import { build, preview, type PreviewServer } from 'vite'
import { addProfiles, password, person, publishableKey, reset, url, type Person } from './local'

let browser: Browser, server: PreviewServer, site: string
export let zach: Person, sam: Person, stranger: Person
export const shots = 'test-shots'

export async function startSite() {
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
}

export async function stopSite() {
  await browser?.close()
  await server?.close()
}

export async function open(viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 })
  context.setDefaultTimeout(6000)
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(site)
  return { page, errors }
}

export async function signIn(page: Page, email: string, pass = password) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(pass)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

export const goTo = (page: Page, tab: string) =>
  page.getByRole('navigation').getByRole('link', { name: tab }).click()

export const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)
