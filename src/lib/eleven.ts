// Sets for 11:01. The database decides who has won. This is for showing your
// hand grouped, and for pointing out a discard that wins.
import { rankOf, suitOf } from './gin'

const JACK = 10
const ACE = 0

/** Three of a kind, or three in a row of one suit with the ace low or high. */
function isSet(cards: number[]) {
  const ranks = cards.map(rankOf).sort((a, b) => a - b)
  if (ranks[0] === ranks[2]) return true
  if (cards.some((card) => suitOf(card) !== suitOf(cards[0]))) return false
  return ranks[2] - ranks[0] === 2 || ranks.join() === '0,11,12'
}

function setsIn(cards: number[]) {
  const found: number[][] = []
  for (let i = 0; i < cards.length; i++)
    for (let j = i + 1; j < cards.length; j++)
      for (let k = j + 1; k < cards.length; k++) {
        const three = [cards[i], cards[j], cards[k]]
        if (isSet(three)) found.push(three)
      }
  return found
}

/** Up to two sets that don't share a card, and whatever is left. */
export function groupSets(hand: number[]) {
  const cards = [...hand].sort((a, b) => a - b)
  const all = setsIn(cards)
  let sets = all.slice(0, 1)
  for (const one of all) {
    const two = all.find((other) => !other.some((card) => one.includes(card)))
    if (two) {
      sets = [one, two]
      break
    }
  }
  const rest = cards.filter((card) => !sets.flat().includes(card)).sort((a, b) => rankOf(a) - rankOf(b) || a - b)
  return { sets, rest }
}

export const hasJackAndAce = (cards: number[]) => [JACK, ACE].every((rank) => cards.some((card) => rankOf(card) === rank))

/** Whether throwing this card away leaves a winning hand. */
export function winsWithout(card: number, hand: number[], vault: number[]) {
  const kept = hand.filter((c) => c !== card)
  return kept.length === 6 && groupSets(kept).sets.length === 2 && hasJackAndAce([...kept, ...vault])
}
