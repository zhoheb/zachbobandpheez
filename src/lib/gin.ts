// Cards are numbers 0 to 51: suit * 13 + rank, matching the database.
// The database does the real scoring. This is for showing your hand sorted.

export const rankOf = (card: number) => card % 13
export const suitOf = (card: number) => Math.floor(card / 13)
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
export const SUITS = ['♠', '♥', '♦', '♣']
const RANK_NAMES = ['Ace', ...RANKS.slice(1, 10), 'Jack', 'Queen', 'King']
const SUIT_NAMES = ['spades', 'hearts', 'diamonds', 'clubs']

export const cardName = (card: number) => `${RANK_NAMES[rankOf(card)]} of ${SUIT_NAMES[suitOf(card)]}`
const points = (cards: number[]) => cards.reduce((sum, card) => sum + Math.min(rankOf(card) + 1, 10), 0)

function possibleMelds(hand: number[]): number[][] {
  const held = new Set(hand)
  const melds: number[][] = []
  for (let rank = 0; rank < 13; rank++) {
    const same = hand.filter((card) => rankOf(card) === rank)
    if (same.length >= 3) melds.push(same)
    if (same.length === 4) for (const left of same) melds.push(same.filter((card) => card !== left))
  }
  for (const low of hand) {
    const run = [low]
    for (let next = low + 1; suitOf(next) === suitOf(low) && held.has(next); next++) {
      run.push(next)
      if (run.length >= 3) melds.push([...run])
    }
  }
  return melds
}

export type Arrangement = { melds: number[][]; rest: number[]; deadwood: number }

/** The way to group a hand that leaves the least deadwood. */
export function arrange(hand: number[]): Arrangement {
  const all = possibleMelds(hand)
  let best: Arrangement = { melds: [], rest: hand, deadwood: points(hand) }
  const search = (from: number, melds: number[][], rest: number[]) => {
    const deadwood = points(rest)
    if (deadwood < best.deadwood) best = { melds, rest, deadwood }
    for (let i = from; i < all.length; i++) {
      if (all[i].every((card) => rest.includes(card))) {
        search(i + 1, [...melds, all[i]], rest.filter((card) => !all[i].includes(card)))
      }
    }
  }
  search(0, [], hand)
  return { ...best, rest: [...best.rest].sort((a, b) => rankOf(a) - rankOf(b) || a - b) }
}
