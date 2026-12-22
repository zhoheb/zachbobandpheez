// Simple players that make random but sensible moves, for playing whole games.
import type { Person } from './local'

export type Turn = { game: any; hand: any }
export const rpc = async (p: Person, fn: string, args = {}): Promise<Turn> => {
  const { data, error } = await p.client.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data
}
export const move = (p: Person, t: Turn, action: object) =>
  rpc(p, 'play_game', { game_id: t.game.id, expected_version: t.game.version, action })

const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)]
const sizes: Record<string, number> = { brown: 2, sky: 3, pink: 3, orange: 3, red: 3, yellow: 3, green: 3, blue: 2, rail: 4, utility: 2 }
const prices: Record<string, number> = { brown: 1, sky: 1, pink: 2, orange: 2, red: 3, yellow: 3, green: 4, blue: 4, rail: 2, utility: 2 }
const named: Record<string, number> = { breaker: 5, no: 4, hotel: 4, sly: 3, forced: 3, debt: 3, house: 3, birthday: 2, double: 1, go: 1,
  any: 0, 'sky.brown': 1, 'red.yellow': 3, 'blue.green': 4, 'green.rail': 4, 'sky.rail': 4, 'utility.rail': 2, 'pink.orange': 2 }

export const value = (card: string) => {
  const [kind, name] = card.split('-')
  if (kind === 'm') return Number(name)
  if (kind === 'r') return name === 'any' ? 3 : 1
  return kind === 'p' ? prices[name] : named[name]
}
const colors = (card: string) => {
  const name = card.split('-')[1]
  return name === 'any' ? Object.keys(sizes) : name.split('.')
}
const full = (pile: any, color: string) => pile.cards.length >= sizes[color] && pile.cards.some((c: string) => !c.startsWith('w-any'))
const loose = (props: any): string[] =>
  Object.entries<any>(props).flatMap(([color, pile]) => (full(pile, color) ? pile.cards.slice(sizes[color]) : pile.cards))

export function dealMove({ game, hand }: Turn, me: string, them: string): object {
  const s = game.public_state
  const cards: string[] = hand.cards
  const mine = s.props[me]
  const theirs = s.props[them]
  if (s.phase === 'discard') return { do: 'discard', cards: cards.slice(0, cards.length - 7) }
  if (s.phase === 'respond') {
    const no = cards.find((c) => c.startsWith('a-no'))
    if (no && Math.random() < 0.6) return { do: 'no', card: no }
    if (s.pending.refusals % 2 || !s.pending.amount) return { do: 'accept' }
    const assets = [...s.bank[me], ...Object.values<any>(mine).flatMap((p) => [...p.buildings, ...p.cards])].filter(value)
    const paying: string[] = []
    let total = 0
    for (const card of assets) if (total < s.pending.amount) { paying.push(card); total += value(card) }
    return { do: 'pay', cards: paying }
  }
  if (s.plays >= 3 || !cards.length) return { do: 'end' }
  const options: object[] = []
  for (const card of cards) {
    const [kind, name] = card.split('-')
    if (kind === 'p' || kind === 'w') for (const color of colors(card)) options.push({ do: 'property', card, color }, { do: 'property', card, color })
    else if (Math.random() < 0.3) options.push({ do: 'bank', card })
    if (kind === 'r') for (const color of colors(card)) {
      const doubles = cards.filter((c) => c.startsWith('a-double')).slice(0, 2 - s.plays)
      if (mine[color]?.cards.some((c: string) => !c.startsWith('w-any'))) options.push({ do: 'rent', card, color, doubles })
    }
    if (['go', 'debt', 'birthday'].includes(name)) options.push({ do: name, card })
    const take = pick(loose(theirs))
    const give = pick(loose(mine))
    if (name === 'sly' && take) options.push({ do: 'sly', card, take })
    if (name === 'forced' && take && give) options.push({ do: 'forced', card, take, give })
    if (name === 'breaker') for (const [color, pile] of Object.entries(theirs)) if (full(pile, color)) options.push({ do: 'breaker', card, color })
    if (name === 'house' || name === 'hotel') for (const [color, pile] of Object.entries<any>(mine)) {
      const has = (b: string) => pile.buildings.some((x: string) => x.includes(b))
      if (full(pile, color) && color !== 'rail' && color !== 'utility' && !has(name) && (name === 'house' || has('house'))) options.push({ do: 'build', card, color })
    }
  }
  for (const [color, pile] of Object.entries<any>(mine)) for (const card of pile.cards) {
    if (card.startsWith('w-') && Math.random() < 0.15) options.push({ do: 'move', card, color: pick(colors(card).filter((c) => c !== color)) })
  }
  return options.length ? pick(options) : { do: 'end' }
}

export function ginMove({ game, hand }: Turn, me: string): object {
  const s = game.public_state
  if (s.phase === 'over') return { do: 'next' }
  if (s.phase === 'first') return Math.random() < 0.5 ? { do: 'pass' } : { do: 'draw', from: 'discard' }
  if (s.phase === 'draw') return { do: 'draw', from: s.stock_only || Math.random() < 0.7 ? 'stock' : 'discard' }
  // Throw away the card with the fewest friends, the highest first.
  const cards: number[] = hand.cards
  const friends = (c: number) => cards.filter((o) => o !== c && (o % 13 === c % 13 || (Math.floor(o / 13) === Math.floor(c / 13) && Math.abs(o - c) <= 2))).length
  const card = cards.filter((c) => c !== s.took).sort((a, b) => friends(a) - friends(b) || (b % 13) - (a % 13))[0]
  return { do: 'discard', card, me }
}
