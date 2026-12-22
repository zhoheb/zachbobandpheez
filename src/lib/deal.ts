// Monopoly Deal cards, as named in the database: kind-name-copy.
// The rules live in the database. This is for showing cards and offering moves.
import type { Pile } from './types'

export const COLORS: Record<string, { name: string; rents: number[]; value: number }> = {
  brown: { name: 'Brown', rents: [1, 2], value: 1 },
  sky: { name: 'Light blue', rents: [1, 2, 3], value: 1 },
  pink: { name: 'Pink', rents: [1, 2, 4], value: 2 },
  orange: { name: 'Orange', rents: [1, 3, 5], value: 2 },
  red: { name: 'Red', rents: [2, 3, 6], value: 3 },
  yellow: { name: 'Yellow', rents: [2, 4, 6], value: 3 },
  green: { name: 'Green', rents: [2, 4, 7], value: 4 },
  blue: { name: 'Dark blue', rents: [3, 8], value: 4 },
  rail: { name: 'Railroad', rents: [1, 2, 3, 4], value: 2 },
  utility: { name: 'Utility', rents: [1, 2], value: 2 },
}
const ACTIONS: Record<string, { name: string; value: number; does: string }> = {
  breaker: { name: 'Deal Breaker', value: 5, does: 'Take a full set.' },
  no: { name: 'Just Say No', value: 4, does: 'Keep this to block an action used on you.' },
  sly: { name: 'Sly Deal', value: 3, does: 'Take one property that isn’t in a full set.' },
  forced: { name: 'Forced Deal', value: 3, does: 'Swap one of your properties for one of theirs. Not from full sets.' },
  debt: { name: 'Debt Collector', value: 3, does: 'They pay you 5M.' },
  birthday: { name: 'It’s My Birthday', value: 2, does: 'They pay you 2M.' },
  double: { name: 'Double the Rent', value: 1, does: 'Play it along with a rent card. It counts as one of your plays.' },
  house: { name: 'House', value: 3, does: 'Adds 3M rent to a full set. Not for railroads or utilities.' },
  hotel: { name: 'Hotel', value: 4, does: 'Adds 4M rent to a full set that has a house.' },
  go: { name: 'Pass Go', value: 1, does: 'Draw two more cards.' },
}
const WILD_VALUES: Record<string, number> = {
  any: 0, 'sky.brown': 1, 'pink.orange': 2, 'utility.rail': 2, 'red.yellow': 3, 'blue.green': 4, 'green.rail': 4, 'sky.rail': 4,
}

export type CardInfo = {
  kind: 'money' | 'property' | 'wild' | 'rent' | 'action'
  /** For actions, which one. */
  action: string
  name: string
  does: string
  value: number
  colors: string[]
}

export function cardInfo(card: string): CardInfo {
  const [letter, name] = card.split('-')
  const colors = name === 'any' ? Object.keys(COLORS) : name.split('.').filter((c) => c in COLORS)
  const either = name === 'any' ? 'any color' : colors.map((c) => COLORS[c].name).join(' or ')
  const base = { action: '', does: '', colors }
  switch (letter) {
    case 'm':
      return { ...base, kind: 'money', name: `${name}M`, value: Number(name) }
    case 'p':
      return { ...base, kind: 'property', name: COLORS[name].name, value: COLORS[name].value }
    case 'w':
      return { ...base, kind: 'wild', name: 'Wild', does: `Counts as ${either}. You can change it on your turn.`, value: WILD_VALUES[name] }
    case 'r':
      return { ...base, kind: 'rent', name: 'Rent', does: `They pay you rent for ${either}.`, value: name === 'any' ? 3 : 1 }
    default:
      return { ...base, kind: 'action', action: name, ...ACTIONS[name] }
  }
}

export const describeCard = (card: string) => {
  const info = cardInfo(card)
  if (info.kind === 'property' || info.kind === 'action') return info.name
  if (info.kind === 'money') return `${info.name} money`
  return `${info.name}: ${card.includes('-any-') ? 'any color' : info.colors.map((c) => COLORS[c].name).join(' or ')}`
}

export const sizeOf = (color: string) => COLORS[color].rents.length
const isReal = (card: string) => !card.startsWith('w-any-')
export const isFull = (pile: Pile, color: string) => pile.cards.length >= sizeOf(color) && pile.cards.some(isReal)
export const fullSets = (props: Record<string, Pile>) => Object.entries(props).filter(([color, pile]) => isFull(pile, color)).length
export const hasBuilding = (pile: Pile, kind: 'house' | 'hotel') => pile.buildings.some((b) => b.startsWith(`a-${kind}-`))

/** What rent on a color would bring in, or 0 if it can't be charged. */
export function rentFor(pile: Pile | undefined, color: string) {
  if (!pile?.cards.some(isReal)) return 0
  let rent = COLORS[color].rents[Math.min(pile.cards.length, sizeOf(color)) - 1]
  if (isFull(pile, color) && hasBuilding(pile, 'house')) rent += hasBuilding(pile, 'hotel') ? 7 : 3
  return rent
}

/** Properties that a Sly Deal or Forced Deal can take: anything outside a full set. */
export const looseCards = (props: Record<string, Pile>) =>
  Object.entries(props).flatMap(([color, pile]) => (isFull(pile, color) ? pile.cards.slice(sizeOf(color)) : pile.cards))

export const totalValue = (cards: string[]) => cards.reduce((sum, card) => sum + cardInfo(card).value, 0)
