// Gin rummy, Monopoly Deal, Mastermind and 11:01, played on two phones at once.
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

const tap = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).first().click()
const status = (page: Page, text: string | RegExp) => page.locator('.game-status', { hasText: text }).waitFor()

/** Zach starts and Sam joins, so Sam goes first. */
async function begin(name: string) {
  await Promise.all([a, b].map((p) => goTo(p, 'Games')))
  await a.getByRole('link', { name }).click()
  await tap(a, 'Start a game')
  await b.getByText('Zach wants to play').waitFor()
  await b.getByRole('link', { name }).click()
  await tap(b, 'Join, and go first')
}
/** Sets up a situation behind the scenes. Changing the game itself comes last, since that is what the pages watch. */
async function arrange(type: string, zachHand: object, samHand: object, secret: object, state: object) {
  const { data: game } = await admin.from('games').select('*').eq('type', type).eq('status', 'active').single()
  await admin.from('game_hands').update({ cards: zachHand }).eq('game_id', game.id).eq('player_id', zach.id)
  await admin.from('game_hands').update({ cards: samHand }).eq('game_id', game.id).eq('player_id', sam.id)
  await admin.from('game_secrets').update({ stock: secret }).eq('game_id', game.id)
  await admin.from('games').update({ public_state: { ...game.public_state, ...state } }).eq('id', game.id)
}
async function bothFit() {
  for (const p of [a, b]) {
    expect(await fits(p)).toBe(true)
    await p.setViewportSize({ width: 320, height: 640 })
    expect(await fits(p)).toBe(true)
    await p.setViewportSize({ width: 390, height: 844 })
  }
}

test('mastermind', async () => {
  await begin('Mastermind')
  const enter = async (page: Page, colors: string[], button: string) => {
    for (const color of colors) await page.getByRole('group', { name: 'Colors' }).getByRole('button', { name: color }).click()
    await tap(page, button)
  }
  await status(b, 'Hide a code for Zach')
  await status(a, 'Hide a code for Sam')
  // Both at the same moment, which must not turn either of them away.
  await Promise.all([
    enter(b, ['Orange', 'Teal', 'White', 'Berry'], 'Hide this code'),
    enter(a, ['Brown', 'Brown', 'Yellow', 'Teal'], 'Hide this code'),
  ])
  await status(b, 'Crack Zach’s code')
  await enter(b, ['Brown', 'Yellow', 'Orange', 'Teal'], 'Guess')
  await a.getByRole('img', { name: '2 in place, 1 in the wrong place' }).waitFor()
  await enter(a, ['White', 'Teal', 'Orange', 'Orange'], 'Guess')
  await b.reload()
  await status(b, 'Crack Zach’s code')
  await b.getByRole('group', { name: 'Colors' }).getByRole('button', { name: 'Brown' }).click()
  await b.screenshot({ path: `${shots}/mastermind.png`, fullPage: true })
  await bothFit()
  await enter(b, ['Brown', 'Yellow', 'Teal'], 'Guess')
  await status(a, 'One last guess!')
  await enter(a, ['White', 'White', 'White', 'White'], 'Guess')
  await status(a, 'Sam won')
  await status(b, 'You won!')
  await b.getByText('1 game played').waitFor()
  await a.screenshot({ path: `${shots}/mastermind-over.png`, fullPage: true })
}, 45_000)

test('gin rummy', async () => {
  await begin('Gin Rummy')
  await status(b, 'Take the first card, or pass')
  await tap(b, 'Pass')
  await a.getByText('Sam passed.').waitFor()
  await tap(a, 'Pass')
  await tap(b, /^Stock/)
  await status(b, 'throw one away')
  await b.getByRole('group', { name: 'Your hand' }).getByRole('button').last().click()
  await b.screenshot({ path: `${shots}/gin.png`, fullPage: true })
  await tap(b, 'Discard')
  await status(a, 'Your turn: take a card')
  await a.getByText(/Sam threw away the/).waitFor()
  await tap(a, /^Take the/)
  await status(a, 'throw one away')
  expect(await a.getByRole('group', { name: 'Your hand' }).getByRole('button').count()).toBe(11)
  await bothFit()

  // Now give Zach three runs, a five, and a queen to throw away.
  await arrange('gin_rummy', { cards: [0, 1, 2, 13, 14, 15, 26, 27, 28, 43, 50] }, { cards: [3, 9, 22, 35, 10, 23, 36, 12, 25, 46] },
    { stock: [48, 49, 51], discards: [47] }, { took: 40, top: 47, stock: 3, scores: [0, 90] })
  await a.getByText('Deadwood: 15').waitFor()
  await a.getByRole('button', { name: 'Queen of clubs' }).click()
  await a.getByText('Deadwood: 5 after this discard').waitFor()
  await tap(a, 'Knock with 5')
  await a.getByText('You knocked. You score 23.').waitFor()
  await status(b, 'Zach won')
  await b.getByText('Laid off').waitFor()
  await a.screenshot({ path: `${shots}/gin-over.png`, fullPage: true })
  await bothFit()
  await tap(b, 'Rematch')
  await status(a, 'Take the first card, or pass')
}, 45_000)

test('monopoly deal', async () => {
  await begin('Monopoly Deal')
  await status(b, 'Your turn: 3 plays left')
  await b.screenshot({ path: `${shots}/deal-start.png`, fullPage: true })
  const pile = (...cards: string[]) => ({ cards, buildings: [] as string[] })
  await arrange('monopoly_deal',
    { cards: ['a-no-1', 'm-3-1', 'a-breaker-1', 'p-yellow-2'] },
    { cards: ['r-red.yellow-1', 'a-double-1', 'a-sly-1', 'p-green-1', 'm-1-1', 'w-pink.orange-1', 'a-house-1', 'a-forced-1', 'r-any-1'] },
    { deck: ['m-1-2', 'm-1-3', 'm-1-4', 'm-1-5', 'm-1-6', 'm-2-1', 'm-2-2', 'm-2-3', 'm-2-4'], discards: [] },
    {
      bank: { [zach.id]: ['m-5-1', 'm-4-1', 'm-2-5'], [sam.id]: ['m-10-1'] },
      props: {
        [zach.id]: { blue: pile('p-blue-1', 'p-blue-2'), sky: pile('p-sky-1', 'p-sky-2'), rail: pile('p-rail-1', 'w-green.rail-1') },
        [sam.id]: { red: pile('p-red-1', 'p-red-2', 'w-any-1'), orange: pile('p-orange-1', 'w-pink.orange-2') },
      },
    })

  // Rent, doubled, paid by picking cards.
  await b.getByRole('region', { name: 'Your table' }).getByText('10M').waitFor()
  await b.getByRole('button', { name: /^Rent Red or Yellow/ }).click()
  await b.getByLabel(/Double the rent/).check()
  await b.screenshot({ path: `${shots}/deal-card.png` })
  await tap(b, 'Charge 12M for Red')
  await status(b, 'Waiting for Zach to answer')
  await a.getByRole('heading', { name: 'Sam charges you 12M rent for Red' }).waitFor()
  const paying = a.locator('.pending')
  await paying.getByRole('button', { name: /5M/ }).click()
  await paying.getByRole('button', { name: /4M/ }).first().click()
  expect(await a.getByRole('button', { name: 'Picked 9M of 12M' }).isDisabled()).toBe(true)
  await a.screenshot({ path: `${shots}/deal-pay.png`, fullPage: true })
  await bothFit()
  await paying.getByRole('button', { name: /From Railroad/ }).first().click()
  await paying.getByRole('button', { name: /From Light blue/ }).first().click()
  await tap(a, 'Pay 12M')
  await status(b, 'Your turn: 1 play left')
  await b.getByText('Zach paid 12M.').waitFor()

  // A Sly Deal, refused.
  await b.getByRole('button', { name: /Sly Deal/ }).click()
  await b.getByRole('dialog').getByRole('button', { name: /Light blue/ }).click()
  await tap(b, 'Take it')
  await a.getByRole('heading', { name: 'Sam wants to take your Light blue' }).waitFor()
  await tap(a, 'Just Say No')
  await b.getByText('Zach said no!').first().waitFor()
  await tap(b, 'Let it go')
  await status(b, 'Your turn: 0 plays left')

  // Moving a wild is free, then the turn ends.
  await tap(b, 'Move wild')
  await b.getByRole('dialog').getByRole('button').nth(1).click()
  await b.getByText(/You moved a wild/).waitFor()
  await b.screenshot({ path: `${shots}/deal-table.png`, fullPage: true })
  await tap(b, 'End turn')
  if (await b.locator('.game-status', { hasText: 'Discard' }).isVisible()) throw new Error('seven cards should be fine')

  // A Deal Breaker on the red set.
  await status(a, 'Your turn: 3 plays left')
  await a.getByRole('button', { name: /Deal Breaker/ }).click()
  const sets = a.getByRole('dialog').getByRole('button', { name: /^Take the/ })
  await sets.first().click()
  await tap(b, 'OK, take it')
  await a.getByText(/You took the whole/).waitFor()
  await a.reload()
  await status(a, 'Your turn: 2 plays left')
  await tap(a, 'Give up this game')
  await tap(a, 'Give Sam the win')
  await status(b, 'Zach gave up. You win!')
}, 60_000)

test('11:01', async () => {
  await begin('11:01')
  await status(b, 'Your turn: draw, or call Cambio')
  await status(a, 'Sam’s turn')
  await b.screenshot({ path: `${shots}/eleven-start.png`, fullPage: true })
  // Sam has a 9 and a 2 to use. Zach needs one more five, and the ace in Sam's Vault.
  await arrange('eleven_one',
    { cards: [4, 17, 41, 42, 43, 50], vault: [23, 33], known: [null, null] },
    { cards: [8, 27, 6, 22, 37, 45], vault: [26, 46], known: [null, null] },
    { stock: [48, 30, 49, 51, 12], discards: [47] }, { top: 47, stock: 5, locked: 0 })
  await b.getByRole('button', { name: '9 of spades' }).waitFor()
  await tap(b, /^Draw pile/)
  await b.getByRole('button', { name: '9 of spades' }).click()
  await tap(b, 'Discard, and see Zach’s Vault')
  await b.getByRole('group', { name: 'Zach’s Vault' }).getByRole('button', { name: 'Jack of hearts, left' }).waitFor()
  await a.getByText('Sam looked in your Vault.').waitFor()
  await tap(a, /^Draw pile/)
  await a.getByRole('button', { name: 'Queen of clubs' }).click()
  await tap(a, 'Discard')
  await tap(b, /^Draw pile/)
  await b.getByRole('button', { name: '2 of diamonds' }).click()
  await b.screenshot({ path: `${shots}/eleven-turn.png`, fullPage: true })
  await tap(b, 'Discard, and lock the pile')
  await a.getByText('Locked, 2 turns').waitFor()
  expect(await a.getByRole('button', { name: 'Locked: the 2 of diamonds' }).isDisabled()).toBe(true)
  await bothFit()

  // Zach has two sets and a jack. Swapping for Sam's ace wins.
  await tap(a, 'Call Cambio')
  await a.getByRole('group', { name: 'Your Vault' }).getByRole('button').last().click()
  await a.getByRole('group', { name: 'Sam’s Vault' }).getByRole('button').first().click()
  await a.screenshot({ path: `${shots}/eleven-cambio.png`, fullPage: true })
  await tap(a, 'Swap them and end my turn')
  await status(a, 'You won!')
  await status(b, 'Zach won')
  await b.getByText('How to play').click()
  await b.getByText('Assumptions, where the written rules leave it open').waitFor()
  await b.screenshot({ path: `${shots}/eleven-over.png`, fullPage: true })
  await bothFit()
  await tap(b, 'Rematch')
  await status(a, 'Your turn')
}, 45_000)

test('win stats show on the games page', async () => {
  await Promise.all([a, b].map((p) => goTo(p, 'Games')))
  const tile = a.getByRole('link', { name: 'Gin Rummy' })
  await tile.getByText('Wins: you 1, Sam 0').waitFor()
  await a.getByRole('link', { name: 'Monopoly Deal' }).getByText('Wins: you 0, Sam 1').waitFor()
  await admin.from('games').insert(
    [1, 2, 3].map((n) => ({
      type: 'mastermind', status: 'finished', created_by: zach.id, winner_id: sam.id, created_at: new Date(Date.now() + n * 1000).toISOString(),
    })),
  )
  await a.getByText('Sam has won 4 in a row').waitFor()
  await a.screenshot({ path: `${shots}/games-page.png`, fullPage: true })
  await bothFit()
  expect(errors).toEqual([[], []])
}, 20_000)
