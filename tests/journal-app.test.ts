// The journal, date ideas and love counter, used by two people on two phones.
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Page } from 'playwright-core'
import { admin } from './local'
import { fits, goTo, open, sam, shots, signIn, startSite, stopSite, zach } from './site'

let a: Page, b: Page
const errors: string[][] = []
beforeAll(async () => {
  await startSite()
  ;[a, b] = await Promise.all(
    [zach, sam].map(async (who) => {
      const { page, errors: list } = await open()
      errors.push(list)
      await signIn(page, who.email)
      await page.getByRole('heading', { level: 1 }).waitFor()
      return page
    }),
  )
}, 60_000)
afterAll(stopSite)

const seen = (page: Page, text: string | RegExp) => page.getByText(text).first().waitFor()
const tap = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const shot = (page: Page, name: string) => page.screenshot({ path: `${shots}/${name}.png`, fullPage: true })

test('the love counter moves for both', async () => {
  await seen(a, 'You love each other exactly the same')
  await tap(a, 'I love you more')
  await seen(a, 'You love Sam more')
  await seen(b, 'Zach loves you more')
  await tap(b, 'I love you more')
  await seen(a, 'You love each other exactly the same')
  for (let i = 0; i < 9; i++) {
    await tap(b, 'I love you more')
    await b.getByLabel('Love counter').getByText(`By ${i + 1} point`).waitFor()
  }
  await seen(b, 'That’s all 10 for today')
  await seen(a, 'Sam loves you more')
  await a.getByText('How it adds up').click()
  expect(await fits(a)).toBe(true)
  await shot(a, 'love')
}, 30_000)

test('one asks, both answer, and answers stay hidden until you write', async () => {
  // Sam asked last, two days ago, so today is Zach's turn.
  const { data: today } = await zach.client.rpc('song_day')
  const before = new Date(Date.parse(`${today}T12:00:00Z`) - 2 * 86_400_000).toISOString().slice(0, 10)
  await admin.from('journal_prompts').insert({ day: before, author_id: sam.id, prompt: 'An older question?' })
  await admin.from('journal_entries').insert({ day: before, author_id: sam.id, body: 'An older answer' })

  await a.getByRole('navigation').getByText('Write').waitFor()
  await Promise.all([goTo(a, 'Journal'), goTo(b, 'Journal')])
  await seen(b, 'It’s Zach’s day to write the prompt')
  await seen(b, 'Zach didn’t write this day')
  await tap(a, 'Give me an idea')
  expect((await a.getByLabel('Question for both of you').inputValue()).length).toBeGreaterThan(10)
  await a.getByLabel('Question for both of you').fill('What made you laugh this week?')
  await tap(a, 'Set today’s prompt')
  await b.getByRole('heading', { name: 'What made you laugh this week?' }).waitFor()
  await tap(a, 'Change the question')
  await a.getByLabel('Question for both of you').fill('What made you laugh today?')
  await tap(a, 'Save')
  await b.getByRole('heading', { name: 'What made you laugh today?' }).waitFor()

  await b.getByLabel('Your answer').fill('My cat fell off the sofa')
  await b.reload() // unfinished writing survives
  await expect.poll(() => b.getByLabel('Your answer').inputValue()).toBe('My cat fell off the sofa')
  await tap(b, 'Save to journal')
  await seen(b, 'Zach hasn’t written yet')
  await seen(a, 'Sam has written. You can read it once you’ve written yours.')
  expect(await a.getByText('My cat').count()).toBe(0)
  await shot(a, 'journal-hidden')

  await a.getByLabel('Your answer').fill('You, on the phone last night.\n\nThe whole story about the bus.')
  await tap(a, 'Save to journal')
  await seen(a, 'My cat fell off the sofa')
  await seen(b, 'You, on the phone last night.')
  await b.getByRole('button', { name: 'Edit', exact: true }).first().click()
  await b.getByLabel('Your answer').fill('My cat fell off the sofa. Twice.')
  await tap(b, 'Save to journal')
  await seen(a, 'My cat fell off the sofa. Twice.')
  await a.getByRole('navigation').getByText('Write').waitFor({ state: 'detached' })
  await shot(a, 'journal')
}, 40_000)

test('date ideas are shared', async () => {
  await Promise.all([goTo(a, 'Dates'), goTo(b, 'Dates')])
  await a.getByLabel('Date idea').fill('Cook the same dinner over video')
  await a.getByLabel('Details').fill('Loser of the last game picks the recipe')
  await tap(a, 'Long distance')
  await tap(a, 'Add idea')
  await b.getByRole('heading', { name: 'Cook the same dinner over video' }).waitFor()
  expect(await b.getByRole('button', { name: 'Delete' }).count()).toBe(0)
  await b.getByLabel('Date idea').fill('Ice skating')
  await tap(b, 'Add idea')
  await a.getByRole('heading', { name: 'Ice skating' }).waitFor()
  await tap(a, 'Pick one for us')
  await a.getByRole('status').waitFor()
  await b.getByRole('listitem').filter({ hasText: 'Ice skating' }).getByRole('button', { name: 'We did it' }).click()
  await seen(a, 'Dates we’ve been on')
  await a.getByRole('listitem').filter({ hasText: 'Cook' }).getByRole('button', { name: 'Edit' }).click()
  await a.getByRole('listitem').getByLabel('Date idea').fill('Cook together over video')
  await tap(a, 'Save')
  await b.getByRole('heading', { name: 'Cook together over video' }).waitFor()
  await shot(a, 'dates')
}, 30_000)

test('home shows all three, and everything fits', async () => {
  await Promise.all([goTo(a, 'Home'), goTo(b, 'Home')])
  await a.getByRole('link', { name: /Journal.*Read what Sam wrote/ }).waitFor()
  await a.getByRole('link', { name: /Date ideas.*1 idea on the list/ }).waitFor()
  await a.waitForTimeout(400)
  await shot(a, 'home-new')
  for (const [width, height] of [[320, 568], [1280, 800]]) {
    await a.setViewportSize({ width, height })
    for (const tab of ['Home', 'Journal', 'Dates']) {
      await goTo(a, tab)
      await a.waitForTimeout(250)
      expect(await fits(a), `${tab} at ${width}`).toBe(true)
      await shot(a, `new-${tab.toLowerCase()}-${width}`)
    }
  }
  expect(errors).toEqual([[], []])
}, 30_000)
