import { cardName, RANKS, rankOf, SUITS, suitOf } from '../lib/gin'

export function Card({ card }: { card: number }) {
  const red = suitOf(card) === 1 || suitOf(card) === 2
  return (
    <span className={red ? 'card red' : 'card'} aria-hidden="true">
      <b>{RANKS[rankOf(card)]}</b>
      <span>{SUITS[suitOf(card)]}</span>
    </span>
  )
}

export function Fan({ cards, label }: { cards: number[]; label?: string }) {
  return (
    <figure className={label ? 'meld loose' : 'meld'}>
      <span className="fan" role="img" aria-label={cards.map(cardName).join(', ')}>
        {cards.map((card) => (
          <Card key={card} card={card} />
        ))}
      </span>
      {label && <figcaption>{label}</figcaption>}
    </figure>
  )
}
