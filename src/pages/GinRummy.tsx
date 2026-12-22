import { useState } from 'react'
import { useCouple } from '../auth'
import { GameFrame } from '../components/GameFrame'
import { useGame } from '../lib/games'
import { arrange, cardName, RANKS, rankOf, SUITS, suitOf } from '../lib/gin'
import type { GinArrangement, GinHand, GinState } from '../lib/types'

export function GinRummy() {
  const { me, partner } = useCouple()
  const controls = useGame<GinState, GinHand>('gin_rummy')
  const { game, hand, busy } = controls
  const [picked, setPicked] = useState<number | null>(null)
  const s = game?.public_state
  const cards = hand?.cards ?? []
  const phase = s?.phase
  const them = partner?.display_name ?? ''
  const myTurn = game?.status === 'active' && game.current_turn === me.id
  const discarding = myTurn && phase === 'discard'
  const chosen = discarding && picked !== null && cards.includes(picked) ? picked : null

  const layout = arrange(cards)
  const after = chosen === null ? null : arrange(cards.filter((c) => c !== chosen)).deadwood

  const status = !myTurn
    ? undefined
    : phase === 'first'
      ? 'Take the first card, or pass'
      : phase === 'draw'
        ? 'Your turn: take a card'
        : 'Your turn: throw one away'

  const draw = (from: 'stock' | 'discard') => controls.move({ do: 'draw', from })
  async function discard(knock: boolean) {
    if (await controls.move({ do: 'discard', card: chosen, knock })) setPicked(null)
  }
  const canTakeTop = myTurn && (phase === 'first' || (phase === 'draw' && !s?.stock_only)) && !busy
  const canDraw = myTurn && phase === 'draw' && !busy

  return (
    <GameFrame
      type="gin_rummy"
      controls={controls}
      status={status}
      badge={(id) => s?.scores && <b className="score">{s.scores[s.players![0] === id ? 0 : 1]}</b>}
      rules={
        <>
          <p>
            Collect sets (three or four of a rank) and runs (three or more in a row of one suit). Cards that don’t fit
            are deadwood: face cards count 10, aces 1, the rest their number.
          </p>
          <p>
            On your turn, take the top card of either pile, then throw one away. You can’t throw away the card you just
            took from the discards. With 10 deadwood or less you can knock, which ends the hand.
          </p>
          <ul>
            <li>Knock: you score the difference in deadwood. The other player first adds any cards that fit your groups.</li>
            <li>Gin, with no deadwood: 25 plus all of theirs, and they can’t add cards.</li>
            <li>Undercut, when they have the same or less: they score 25 plus the difference.</li>
            <li>If the stock runs down to two cards, nobody scores and the hand is dealt again.</li>
          </ul>
          <p>First to 100 wins. The winner of a hand deals next, and the other player goes first.</p>
        </>
      }
    >
      {s?.result && phase === 'over' ? (
        <Result result={s.result} players={[me.id, partner?.id ?? '']} them={them} me={me.id} />
      ) : (
        <>
          <p className="last-move">{s?.event && describe(s.event, me.id, them)}</p>
          <div className="gin-table">
            <button className="pile" disabled={!canDraw} onClick={() => draw('stock')} aria-label={`Stock, ${s?.stock} cards left`}>
              <span className="card back-of-card" />
              <span>Stock ({s?.stock})</span>
            </button>
            <button
              className="pile"
              disabled={!canTakeTop}
              onClick={() => draw('discard')}
              aria-label={s?.top == null ? 'Discards, empty' : `Take the ${cardName(s.top)}`}
            >
              {s?.top == null ? <span className="card no-card" /> : <Card card={s.top} />}
              <span>Discards</span>
            </button>
            {myTurn && phase === 'first' && (
              <button className="button quiet" disabled={busy} onClick={() => controls.move({ do: 'pass' })}>
                Pass
              </button>
            )}
          </div>

          <div className="gin-hand" role="group" aria-label="Your hand">
            {[...layout.melds, ...(layout.rest.length ? [layout.rest] : [])].map((group, i) => (
              <div key={i} className={i < layout.melds.length ? 'meld' : 'meld loose'}>
                {group.map((card) => (
                  <button
                    key={card}
                    className={[card === picked ? 'picked' : '', card === hand?.drew && discarding ? 'new' : ''].join(' ')}
                    aria-label={cardName(card)}
                    aria-pressed={card === chosen}
                    disabled={!discarding || card === s?.took}
                    onClick={() => setPicked(card === picked ? null : card)}
                  >
                    <Card card={card} />
                  </button>
                ))}
              </div>
            ))}
          </div>
          <p>Deadwood: {after ?? layout.deadwood}{after !== null && ' after this discard'}</p>
          {discarding && (
            <div className="button-row">
              <button className="button" disabled={chosen === null || busy} onClick={() => discard(false)}>
                {chosen === null ? 'Pick a card to discard' : 'Discard'}
              </button>
              {after !== null && after <= 10 && (
                <button className="button quiet" disabled={busy} onClick={() => discard(true)}>
                  {after === 0 ? 'Gin!' : `Knock with ${after}`}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {phase === 'over' && game?.status === 'active' && (
        <button className="button" disabled={busy} onClick={() => controls.move({ do: 'next' })}>
          Deal the next hand
        </button>
      )}
    </GameFrame>
  )
}

function describe(event: NonNullable<GinState['event']>, me: string, them: string) {
  const who = event.by === me ? 'You' : them
  switch (event.did) {
    case 'pass':
      return `${who} passed.`
    case 'draw':
      return `${who} drew from the stock.`
    case 'take':
      return `${who} took the ${cardName(event.card!)}.`
    case 'discard':
      return `${who} threw away the ${cardName(event.card!)}.`
  }
}

function Card({ card }: { card: number }) {
  const red = suitOf(card) === 1 || suitOf(card) === 2
  return (
    <span className={red ? 'card red' : 'card'} aria-hidden="true">
      <b>{RANKS[rankOf(card)]}</b>
      <span>{SUITS[suitOf(card)]}</span>
    </span>
  )
}

type ResultProps = { result: NonNullable<GinState['result']>; players: string[]; me: string; them: string }

function Result({ result, players, me, them }: ResultProps) {
  if (result.kind === 'void') return <p className="hand-result">The stock ran out, so nobody scores this hand.</p>
  const name = (id: string) => (id === me ? 'You' : them)
  const headline = {
    gin: `${name(result.by)} got gin`,
    knock: `${name(result.by)} knocked`,
    undercut: `${name(result.winner)} undercut the knock`,
  }[result.kind]
  return (
    <div className="hand-result">
      <p>
        <strong>
          {headline}. {name(result.winner)} {result.winner === me ? 'score' : 'scores'} {result.points}.
        </strong>
      </p>
      {players.map((id) => (
        <Shown key={id} name={id === me ? 'Your hand' : `${them}’s hand`} hand={result.hands[id]} />
      ))}
    </div>
  )
}

function Shown({ name, hand }: { name: string; hand: GinArrangement }) {
  return (
    <section>
      <h2>{name}</h2>
      <div className="gin-hand">
        {hand.melds.map((meld) => (
          <Fan key={meld[0]} cards={meld} />
        ))}
        {hand.laid_off.length > 0 && <Fan cards={hand.laid_off} label="Laid off" />}
        {hand.rest.length > 0 && <Fan cards={hand.rest} label={`Deadwood: ${hand.deadwood}`} />}
      </div>
    </section>
  )
}

function Fan({ cards, label }: { cards: number[]; label?: string }) {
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
