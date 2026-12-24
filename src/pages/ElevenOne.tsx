import { useState } from 'react'
import { useCouple } from '../auth'
import { GameFrame } from '../components/GameFrame'
import { Card, Fan } from '../components/PlayingCard'
import { groupSets, winsWithout } from '../lib/eleven'
import { useGame } from '../lib/games'
import { cardName, rankOf } from '../lib/gin'
import type { ElevenHand, ElevenState } from '../lib/types'

const TWO = 1
const NINE = 8
const PLACES = ['left', 'right']

export function ElevenOne() {
  const { me, partner } = useCouple()
  const controls = useGame<ElevenState, ElevenHand>('eleven_one')
  const { game, hand, busy } = controls
  const [picked, setPicked] = useState<number | null>(null)
  const [swap, setSwap] = useState<{ give?: number; take?: number } | null>(null)
  const s = game?.public_state
  const cards = hand?.cards ?? []
  const vault = hand?.vault ?? []
  const them = partner?.display_name ?? ''
  const myTurn = game?.status === 'active' && game.current_turn === me.id
  const drawing = myTurn && s?.phase === 'draw'
  const discarding = myTurn && s?.phase === 'discard'
  const swapping = drawing ? swap : null
  const locked = s?.locked ?? 0

  const { sets, rest } = groupSets(cards)
  const throwable = cards.filter((card) => card !== s?.took)
  const canWin = discarding && throwable.some((card) => winsWithout(card, cards, vault))
  const chosen = discarding && picked !== null && throwable.includes(picked) ? picked : null

  const status = swapping
    ? 'Pick one card from each Vault'
    : drawing
      ? 'Your turn: draw, or call Cambio'
      : canWin
        ? 'You can win this turn!'
        : discarding
          ? 'Your turn: throw one away'
          : undefined

  const draw = (from: 'stock' | 'discard') => controls.move({ do: 'draw', from })
  async function discard() {
    if (await controls.move({ do: 'discard', card: chosen })) setPicked(null)
  }
  async function cambio() {
    if (await controls.move({ do: 'cambio', ...swap })) setSwap(null)
  }

  return (
    <GameFrame type="eleven_one" controls={controls} status={status} rules={<Rules />}>
      {s?.result && partner ? (
        [game!.winner_id, game!.winner_id === me.id ? partner.id : me.id].map((id) => (
          <Shown key={id} name={id === me.id ? 'Your cards' : `${them}’s cards`} {...s.result![id!]} />
        ))
      ) : (
        <>
          <p className="last-move">{s?.event && describe(s.event, me.id, them)}</p>
          <div className="gin-table">
            <button
              className="pile"
              disabled={!drawing || busy || swapping !== null}
              onClick={() => draw('stock')}
              aria-label={`Draw pile, ${s?.stock} cards left`}
            >
              <span className="card back-of-card" />
              <span>Draw pile ({s?.stock})</span>
            </button>
            <button
              className="pile"
              disabled={!drawing || busy || swapping !== null || locked > 0 || s?.top == null}
              onClick={() => draw('discard')}
              aria-label={s?.top == null ? 'Discards, empty' : `${locked ? 'Locked: ' : 'Take '}the ${cardName(s.top)}`}
            >
              <span className={locked ? 'locked' : undefined}>
                {s?.top == null ? <span className="card no-card" /> : <Card card={s.top} />}
              </span>
              <span>{locked ? `Locked, ${locked} ${locked === 1 ? 'turn' : 'turns'}` : 'Discards'}</span>
            </button>
          </div>

          <div className="vaults">
            {[
              { name: 'Your Vault', side: 'give' as const, shown: vault },
              { name: `${them}’s Vault`, side: 'take' as const, shown: hand?.known ?? [] },
            ].map(({ name, side, shown }) => (
              <section key={side} className="vault" role="group" aria-label={name}>
                <h2>{name}</h2>
                <div>
                  {shown.map((card, at) => (
                    <button
                      key={at}
                      disabled={!swapping || busy}
                      aria-pressed={swapping?.[side] === at}
                      aria-label={`${card === null ? 'Hidden card' : cardName(card)}, ${PLACES[at]}`}
                      onClick={() => setSwap({ ...swap, [side]: at })}
                    >
                      {card === null ? <span className="card back-of-card" /> : <Card card={card} />}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
          {drawing && (
            <div className="button-row">
              {swapping && (
                <button
                  className="button"
                  disabled={busy || swapping.give === undefined || swapping.take === undefined}
                  onClick={cambio}
                >
                  Swap them and end my turn
                </button>
              )}
              <button className="button quiet" disabled={busy} onClick={() => setSwap(swapping ? null : {})}>
                {swapping ? 'Never mind' : 'Call Cambio'}
              </button>
            </div>
          )}

          <div className="gin-hand" role="group" aria-label="Your hand">
            {[...sets, ...(rest.length ? [rest] : [])].map((group, i) => (
              <div key={i} className={i < sets.length ? 'meld' : 'meld loose'}>
                {group.map((card) => (
                  <button
                    key={card}
                    className={[card === chosen ? 'picked' : '', card === hand?.drew && discarding ? 'new' : ''].join(' ')}
                    aria-label={cardName(card)}
                    aria-pressed={card === chosen}
                    disabled={!discarding || !throwable.includes(card)}
                    onClick={() => setPicked(card === picked ? null : card)}
                  >
                    <Card card={card} />
                  </button>
                ))}
              </div>
            ))}
          </div>
          {discarding && (
            <button className="button" disabled={chosen === null || busy} onClick={discard}>
              {discardLabel(chosen, chosen !== null && winsWithout(chosen, cards, vault), them)}
            </button>
          )}
        </>
      )}
    </GameFrame>
  )
}

function discardLabel(card: number | null, wins: boolean, them: string) {
  if (card === null) return 'Pick a card to discard'
  if (wins) return 'Discard, lay down and win'
  if (rankOf(card) === NINE) return `Discard, and see ${them}’s Vault`
  if (rankOf(card) === TWO) return 'Discard, and lock the pile'
  return 'Discard'
}

function describe(event: NonNullable<ElevenState['event']>, me: string, them: string) {
  const mine = event.by === me
  const who = mine ? 'You' : them
  switch (event.did) {
    case 'draw':
      return `${who} drew from the pile.`
    case 'take':
      return `${who} took the ${cardName(event.card)}.`
    case 'cambio':
      return mine
        ? `You called Cambio: your ${PLACES[event.give]} Vault card for ${them}’s ${PLACES[event.take]} one.`
        : `${them} called Cambio: their ${PLACES[event.give]} Vault card for your ${PLACES[event.take]} one.`
    case 'discard': {
      const extra = {
        [TWO]: ' The discards are locked for two turns.',
        [NINE]: mine ? ` You looked in ${them}’s Vault.` : ` ${them} looked in your Vault.`,
      }[rankOf(event.card)]
      return `${who} threw away the ${cardName(event.card)}.${extra ?? ''}`
    }
  }
}

function Shown({ name, cards, vault }: { name: string; cards: number[]; vault: number[] }) {
  const { sets, rest } = groupSets(cards)
  return (
    <section className="hand-result">
      <h2>{name}</h2>
      <div className="gin-hand">
        {sets.map((set) => (
          <Fan key={set[0]} cards={set} />
        ))}
        {rest.length > 0 && <Fan cards={rest} label="Not in a set" />}
        <Fan cards={vault} label="Vault" />
      </div>
    </section>
  )
}

function Rules() {
  return (
    <>
      <p>
        Be the first to have two sets of three in your hand, plus the 11:01: a Jack and an Ace. A set is three of a kind,
        or three in a row of one suit. You each get six cards in your hand and two in your Vault.
      </p>
      <p>On your turn, draw from the pile or take the top discard, then throw one card away.</p>
      <ul>
        <li>11:01: the Jack and Ace can both be in your hand, both in your Vault, or one in each.</li>
        <li>Page 9: discard a 9 to look at both cards in the other Vault.</li>
        <li>Cambio: instead of drawing, swap one of your Vault cards with one of theirs.</li>
        <li>
          Maybe There Was Only 2: discard a 2 to lock the discards. For the next two turns, everyone has to draw from the
          pile.
        </li>
      </ul>
      <h3>Assumptions, where the written rules leave it open</h3>
      <ol>
        <li>The game uses one ordinary 52-card deck, with no jokers.</li>
        <li>You can look at your own Vault whenever you like. It is only hidden from the other player.</li>
        <li>Vault cards count for the Jack and Ace, but never as part of a set of three.</li>
        <li>A Jack or Ace in your hand counts for the 11:01 while also being part of a set.</li>
        <li>In a run, the Ace can be low (Ace, 2, 3) or high (Queen, King, Ace), but can’t go around (King, Ace, 2).</li>
        <li>
          Calling Cambio is your whole turn. You don’t draw or discard. The rules describe it both instead of drawing and
          after drawing, and this follows the first.
        </li>
        <li>
          Whoever calls Cambio picks both cards, seen or not. You both see which places were swapped, and each of you can
          see the card you ended up with.
        </li>
        <li>Cambio is the only way a Vault card can change.</li>
        <li>A 9 is your discard for that turn, and you always get the look. It happens after you have finished playing.</li>
        <li>The site remembers any card you have seen in the other Vault for as long as it stays there.</li>
        <li>
          The two locked turns are the other player’s next turn and your next turn. A Cambio counts as a turn. Another 2
          starts the count again.
        </li>
        <li>If the card turned over at the start is a 2 or a 9, nothing happens.</li>
        <li>You can only take the top discard, and you can’t throw that same card away on the same turn.</li>
        <li>
          To win after drawing, you still throw one card away. The six you keep must be your two sets, and the card you
          threw away doesn’t count as your Jack or Ace.
        </li>
        <li>The site checks for a win after every turn and lays the cards down for you.</li>
        <li>A Cambio can complete either player. If it completes both, whoever called it wins.</li>
        <li>If the draw pile runs out, the discards under the top card are shuffled to make a new one.</li>
        <li>
          Each round is one game in the win stats. Whoever joins goes first, and the first turn switches with every
          rematch.
        </li>
      </ol>
    </>
  )
}
