import { useState, type ReactNode } from 'react'
import { useCouple } from '../auth'
import { Dialog } from '../components/Dialog'
import { GameFrame } from '../components/GameFrame'
import {
  cardInfo, COLORS, describeCard, fullSets, hasBuilding, isFull, looseCards, rentFor, sizeOf, totalValue,
} from '../lib/deal'
import { useGame } from '../lib/games'
import type { DealHand, DealLog, DealPending, DealState, Pile } from '../lib/types'

type Move = (action: Record<string, unknown>) => Promise<boolean>
type Props = Record<string, Pile>

export function MonopolyDeal() {
  const { me, partner } = useCouple()
  const controls = useGame<DealState, DealHand>('monopoly_deal')
  const { game, hand, busy } = controls
  const [openCard, setOpenCard] = useState<string | null>(null)
  const [extras, setExtras] = useState<string[]>([])
  const s = game?.public_state as DealState | undefined
  const them = partner?.display_name ?? ''

  const active = game?.status === 'active'
  const myMove = active && game.current_turn === me.id
  const playing = myMove && s?.phase === 'play'
  const playsLeft = 3 - (s?.plays ?? 0)
  const cards = hand?.cards ?? []
  const tooMany = myMove && s?.phase === 'discard' ? cards.length - 7 : 0

  const status = !active
    ? undefined
    : s?.phase === 'respond'
      ? myMove
        ? 'You need to answer'
        : `Waiting for ${them} to answer`
      : tooMany
        ? `Discard ${tooMany} to get down to seven`
        : playing
          ? `Your turn: ${playsLeft} ${playsLeft === 1 ? 'play' : 'plays'} left`
          : undefined

  const move: Move = async (action) => {
    const worked = await controls.move(action)
    setOpenCard(null)
    setExtras([])
    return worked
  }

  return (
    <GameFrame
      type="monopoly_deal"
      controls={controls}
      status={status}
      badge={(id) => s?.props && <b className="score">{fullSets(s.props[id])}/3</b>}
      rules={<Rules />}
    >
      {s?.props && partner && (
        <>
          {s.pending && active && (
            <Pending
              key={`${s.pending.card}-${s.pending.refusals}`}
              pending={s.pending}
              myMove={myMove}
              me={me.id}
              them={them}
              hand={cards}
              bank={s.bank[me.id]}
              props={s.props[me.id]}
              busy={busy}
              move={move}
            />
          )}
          <ol className="deal-log" aria-label="What just happened">
            {s.log.slice(-4).map((entry) => (
              <li key={entry.n}>{tell(entry, me.id, them)}</li>
            ))}
          </ol>

          <Table title={`${them}’s table`} bank={s.bank[partner.id]} props={s.props[partner.id]} note={`${s.hands[partner.id]} cards in hand`} />
          <Table
            title="Your table"
            bank={s.bank[me.id]}
            props={s.props[me.id]}
            onWild={playing && !busy ? setOpenCard : undefined}
          />

          <section className="deal-hand">
            <h2>Your hand</h2>
            <div className="deal-cards">
              {cards.map((card) => (
                <button
                  key={card}
                  className={extras.includes(card) ? 'picked' : ''}
                  aria-pressed={tooMany ? extras.includes(card) : undefined}
                  disabled={busy || !active}
                  onClick={() =>
                    tooMany
                      ? setExtras((x) => (x.includes(card) ? x.filter((c) => c !== card) : [...x, card]))
                      : setOpenCard(card)
                  }
                >
                  <DealCard card={card} />
                </button>
              ))}
            </div>
            {tooMany > 0 && (
              <button className="button" disabled={busy || extras.length !== tooMany} onClick={() => move({ do: 'discard', cards: extras })}>
                Discard {extras.length} of {tooMany}
              </button>
            )}
            {playing && (
              <button className={playsLeft ? 'button quiet' : 'button'} disabled={busy} onClick={() => move({ do: 'end' })}>
                End turn
              </button>
            )}
          </section>

          {openCard && (cards.includes(openCard) || Object.values(s.props[me.id]).some((p) => p.cards.includes(openCard))) && (
            <CardSheet
              key={openCard}
              card={openCard}
              inHand={cards.includes(openCard)}
              canPlay={playing && playsLeft > 0}
              canMove={playing}
              playsLeft={playsLeft}
              hand={cards}
              mine={s.props[me.id]}
              theirs={s.props[partner.id]}
              them={them}
              busy={busy}
              move={move}
              onClose={() => setOpenCard(null)}
            />
          )}
        </>
      )}
    </GameFrame>
  )
}

// ----------------------------------------------------------------- cards

function DealCard({ card }: { card: string }) {
  const info = cardInfo(card)
  const any = card.includes('-any-')
  return (
    <span className={`deal-card ${info.kind}`} style={bands(info.colors)}>
      <span className="band">
        {info.kind === 'wild' ? 'Wild' : info.kind === 'property' || info.kind === 'rent' ? info.name : info.kind === 'money' ? 'Money' : 'Action'}
      </span>
      <span className="deal-text">
        {info.kind === 'action' && info.name}
        {info.kind === 'money' && <b>{info.name}</b>}
        {(info.kind === 'rent' || info.kind === 'wild') &&
          (any ? 'Any color' : info.colors.map((c) => COLORS[c].name).join(' or '))}
        {info.kind === 'property' && `Rent ${COLORS[info.colors[0]].rents.join(', ')}`}
      </span>
      {info.kind !== 'money' && <span className="worth">{info.value ? `${info.value}M` : 'No value'}</span>}
    </span>
  )
}

const bands = (colors: string[]) =>
  ({
    '--band':
      colors.length === 0
        ? undefined
        : colors.length === 1
          ? `var(--deal-${colors[0]})`
          : `linear-gradient(100deg, ${colors
              .map((c, i) => `var(--deal-${c}) ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`)
              .join(', ')})`,
    '--band-text': colors.length === 1 && ['brown', 'red', 'green', 'blue', 'rail'].includes(colors[0]) ? '#fff' : undefined,
  }) as React.CSSProperties

type TableProps = { title: string; bank: string[]; props: Props; note?: string; onWild?: (card: string) => void }

function Table({ title, bank, props, note, onWild }: TableProps) {
  const piles = Object.entries(props).sort(([a], [b]) => Object.keys(COLORS).indexOf(a) - Object.keys(COLORS).indexOf(b))
  return (
    <section className="deal-table" aria-label={title}>
      <header>
        <h2>{title}</h2>
        {note && <span>{note}</span>}
      </header>
      <p>
        Bank: <strong>{totalValue(bank)}M</strong>
        {bank.length > 0 && ` (${[...bank].map((c) => cardInfo(c).value).sort((a, b) => b - a).join(', ')})`}
      </p>
      {piles.length === 0 && <p>No properties yet</p>}
      <ul className="piles">
        {piles.map(([color, pile]) => (
          <li key={color} className={isFull(pile, color) ? 'pile-card full' : 'pile-card'} style={bands([color])}>
            <span className="band">
              {COLORS[color].name} {pile.cards.length}/{sizeOf(color)}
            </span>
            <span className="pile-notes">
              Rent {rentFor(pile, color)}M
              {pile.buildings.map((b) => (
                <span key={b}>{cardInfo(b).name}</span>
              ))}
              {pile.cards
                .filter((card) => card.startsWith('w-'))
                .map((card) =>
                  onWild ? (
                    <button key={card} className="text-button" onClick={() => onWild(card)}>
                      Move wild
                    </button>
                  ) : (
                    <span key={card}>Wild</span>
                  ),
                )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A property as a choice to tap, for deals and payments. */
function Choice({ card, note, chosen, onClick }: { card: string; note?: string; chosen: boolean; onClick: () => void }) {
  return (
    <button type="button" className={chosen ? 'picked' : ''} aria-pressed={chosen} onClick={onClick}>
      <DealCard card={card} />
      {note && <small>{note}</small>}
    </button>
  )
}

// ----------------------------------------------- what you can do with a card

type SheetProps = {
  card: string
  inHand: boolean
  canPlay: boolean
  canMove: boolean
  playsLeft: number
  hand: string[]
  mine: Props
  theirs: Props
  them: string
  busy: boolean
  move: Move
  onClose: () => void
}

function CardSheet(props: SheetProps) {
  const { card, inHand, canPlay, canMove, playsLeft, hand, mine, theirs, them, busy, move, onClose } = props
  const info = cardInfo(card)
  const [take, setTake] = useState('')
  const [give, setGive] = useState('')
  const [doubles, setDoubles] = useState<string[]>([])

  const Do = ({ action, children, quiet }: { action: Record<string, unknown>; children: ReactNode; quiet?: boolean }) => (
    <button className={quiet ? 'button quiet' : 'button'} disabled={busy} onClick={() => move({ card, ...action })}>
      {children}
    </button>
  )

  function options(): ReactNode {
    if (!inHand) {
      const now = Object.keys(mine).find((color) => mine[color].cards.includes(card))
      return canMove && info.colors.filter((c) => c !== now).map((color) => (
        <Do key={color} action={{ do: 'move', color }}>
          Count it as {COLORS[color].name}
        </Do>
      ))
    }
    if (!canPlay) return <p>{canMove ? 'You’ve used your three plays this turn.' : 'You can play this on your turn.'}</p>
    if (info.kind === 'property') return <Do action={{ do: 'property', color: info.colors[0] }}>Put it down</Do>
    if (info.kind === 'wild') {
      return info.colors.map((color) => (
        <Do key={color} action={{ do: 'property', color }}>
          Put down as {COLORS[color].name}
        </Do>
      ))
    }
    if (info.kind === 'money') return null
    if (info.kind === 'rent') {
      const chargeable = info.colors.filter((color) => rentFor(mine[color], color) > 0)
      const held = hand.filter((c) => c.startsWith('a-double-')).slice(0, playsLeft - 1)
      if (!chargeable.length) return <p>You don’t have a property to charge this rent on.</p>
      return (
        <>
          {held.map((double, i) => (
            <label key={double} className="check">
              <input
                type="checkbox"
                checked={doubles.includes(double)}
                onChange={(e) => setDoubles(e.target.checked ? [...doubles, double] : doubles.filter((d) => d !== double))}
              />
              {i ? 'Double it again' : 'Double the rent (uses one more play)'}
            </label>
          ))}
          {chargeable.map((color) => (
            <Do key={color} action={{ do: 'rent', color, doubles }}>
              Charge {rentFor(mine[color], color) * 2 ** doubles.length}M for {COLORS[color].name}
            </Do>
          ))}
        </>
      )
    }
    switch (info.action) {
      case 'go':
        return <Do action={{ do: 'go' }}>Draw two cards</Do>
      case 'debt':
      case 'birthday':
        return <Do action={{ do: info.action }}>Ask {them} for {info.action === 'debt' ? 5 : 2}M</Do>
      case 'sly':
      case 'forced': {
        const wanted = looseCards(theirs)
        const spare = looseCards(mine)
        const swap = info.action === 'forced'
        if (!wanted.length) return <p>{them} has no property you can take right now.</p>
        if (swap && !spare.length) return <p>You have no property to swap.</p>
        return (
          <>
            <h3>Take from {them}</h3>
            <div className="deal-cards">
              {wanted.map((c) => <Choice key={c} card={c} chosen={c === take} onClick={() => setTake(c)} />)}
            </div>
            {swap && (
              <>
                <h3>Give in return</h3>
                <div className="deal-cards">
                  {spare.map((c) => <Choice key={c} card={c} chosen={c === give} onClick={() => setGive(c)} />)}
                </div>
              </>
            )}
            <button
              className="button"
              disabled={busy || !take || (swap && !give)}
              onClick={() => move({ card, do: info.action, take, ...(swap && { give }) })}
            >
              {swap ? 'Swap them' : 'Take it'}
            </button>
          </>
        )
      }
      case 'breaker': {
        const sets = Object.keys(theirs).filter((color) => isFull(theirs[color], color))
        if (!sets.length) return <p>{them} has no full set to take.</p>
        return sets.map((color) => (
          <Do key={color} action={{ do: 'breaker', color }}>
            Take the {COLORS[color].name} set
          </Do>
        ))
      }
      case 'house':
      case 'hotel': {
        const kind = info.action
        const sets = Object.keys(mine).filter(
          (color) =>
            isFull(mine[color], color) && color !== 'rail' && color !== 'utility' && !hasBuilding(mine[color], kind) &&
            (kind === 'house' || hasBuilding(mine[color], 'house')),
        )
        if (!sets.length) return <p>You don’t have a set this can go on.</p>
        return sets.map((color) => (
          <Do key={color} action={{ do: 'build', color }}>
            Build on {COLORS[color].name}
          </Do>
        ))
      }
      default:
        return null
    }
  }

  return (
    <Dialog label={describeCard(card)} onClose={onClose}>
      <div className="sheet">
        <DealCard card={card} />
        <div>
          <h2>{describeCard(card)}</h2>
          {info.does && <p>{info.does}</p>}
        </div>
      </div>
      <div className="sheet-options">
        {options()}
        {inHand && canPlay && ['money', 'rent', 'action'].includes(info.kind) && (
          <Do action={{ do: 'bank' }} quiet={info.kind !== 'money'}>
            Bank it as {info.value}M
          </Do>
        )}
      </div>
    </Dialog>
  )
}

// ------------------------------------------------------ answering an action

type PendingProps = {
  pending: DealPending
  myMove: boolean
  me: string
  them: string
  hand: string[]
  bank: string[]
  props: Props
  busy: boolean
  move: Move
}

function Pending({ pending, myMove, me, them, hand, bank, props, busy, move }: PendingProps) {
  const [paying, setPaying] = useState<string[]>([])
  const refused = pending.refusals % 2 === 1
  const actor = pending.from === me ? 'You' : them
  const what = ask(pending, pending.from === me, them)
  const no = hand.find((card) => card.startsWith('a-no-'))

  const properties = Object.entries(props).flatMap(([color, pile]) => [...pile.cards, ...pile.buildings].map((card) => ({ card, color })))
  const payable = [...bank.map((card) => ({ card, color: '' })), ...properties].filter(({ card }) => cardInfo(card).value > 0)
  const owned = totalValue(payable.map((p) => p.card))
  const due = Math.min(pending.amount ?? 0, owned)
  const total = totalValue(paying)
  const mustPay = myMove && !refused && pending.amount !== undefined

  return (
    <section className="pending" aria-live="polite">
      <h2>
        {actor} {what}
      </h2>
      {pending.refusals > 0 && (
        <p>
          <strong>{refused === (pending.from === me) ? them : 'You'} said no!</strong>
        </p>
      )}
      {!myMove && <p>{them} is deciding what to do.</p>}
      {mustPay && (
        <>
          <p>
            {payable.length === 0
              ? 'You have nothing to pay with, so you don’t have to.'
              : owned < pending.amount!
                ? `You only have ${owned}M on the table, so all of it goes.`
                : 'Pick cards to pay with. You don’t get change.'}
          </p>
          <div className="deal-cards">
            {payable.map(({ card, color }) => (
              <Choice
                key={card}
                card={card}
                note={color ? `From ${COLORS[color].name}` : 'Bank'}
                chosen={paying.includes(card)}
                onClick={() => setPaying((p) => (p.includes(card) ? p.filter((c) => c !== card) : [...p, card]))}
              />
            ))}
          </div>
        </>
      )}
      {myMove && (
        <div className="button-row">
          {mustPay ? (
            <button className="button" disabled={busy || total < due} onClick={() => move({ do: 'pay', cards: paying })}>
              {due === 0 ? 'Continue' : total < due ? `Picked ${total}M of ${due}M` : `Pay ${total}M`}
            </button>
          ) : (
            <button className="button" disabled={busy} onClick={() => move({ do: 'accept' })}>
              {refused ? 'Let it go' : 'OK, take it'}
            </button>
          )}
          {no && (
            <button className="button quiet" disabled={busy} onClick={() => move({ do: 'no', card: no })}>
              Just Say No
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** The rest of a sentence that starts with "You" or their name. */
function ask(p: DealPending | DealLog, mine: boolean, them: string) {
  const verb = (you: string, they: string) => (mine ? you : they)
  const whom = mine ? them : 'you'
  switch (p.kind) {
    case 'rent':
      return `${verb('charge', 'charges')} ${whom} ${p.amount}M rent for ${COLORS[p.color!].name}`
    case 'debt':
      return `${verb('ask', 'asks')} ${whom} for ${p.amount}M`
    case 'birthday':
      return `${verb('have', 'has')} a birthday, so ${mine ? `${them} owes` : 'you owe'} ${p.amount}M`
    case 'sly':
      return `${verb('want', 'wants')} to take ${mine ? `${them}’s` : 'your'} ${describeCard(p.take!)}`
    case 'forced':
      return `${verb('want', 'wants')} to swap ${mine ? 'your' : 'their'} ${describeCard(p.give!)} for ${mine ? `${them}’s` : 'your'} ${describeCard(p.take!)}`
    case 'breaker':
      return `${verb('want', 'wants')} to take ${mine ? `${them}’s` : 'your'} whole ${COLORS[p.color!].name} set`
    default:
      return ''
  }
}

function tell(entry: DealLog, me: string, them: string): string {
  const mine = entry.by === me
  const who = mine ? 'You' : them
  const card = entry.card ? describeCard(entry.card) : ''
  switch (entry.did) {
    case 'draw':
      return `${who} drew ${entry.count} cards.`
    case 'bank':
      return `${who} banked ${cardInfo(entry.card!).value}M.`
    case 'property':
      return `${who} put down ${COLORS[entry.color!].name}${entry.card!.startsWith('w-') ? ' (wild)' : ''}.`
    case 'move':
      return `${who} moved a wild to ${COLORS[entry.color!].name}.`
    case 'build':
      return `${who} built a ${card.toLowerCase()} on ${COLORS[entry.color!].name}.`
    case 'go':
      return `${who} passed Go and drew two more.`
    case 'ask':
      return `${who} ${ask(entry, mine, them)}.`
    case 'no':
      return `${who} said no!`
    case 'blocked':
      return `${who} let it go.`
    case 'got':
      return entry.kind === 'forced'
        ? `${who} made the swap.`
        : `${who} took ${entry.kind === 'breaker' ? `the whole ${COLORS[entry.color!].name} set` : describeCard(entry.take!)}.`
    case 'pay':
      return entry.amount ? `${who} paid ${entry.amount}M.` : `${who} had nothing to pay with.`
    case 'discard':
      return `${who} discarded ${entry.count}.`
    default:
      return ''
  }
}

function Rules() {
  return (
    <>
      <p>
        Be the first to have three full sets in different colors. You can only win on your own turn, so a third set you
        get on the other player’s turn counts when yours begins.
      </p>
      <p>
        You draw two cards at the start of your turn, or five if your hand is empty. Then play up to three: put down
        properties, bank money or action cards, or use actions. Finish with seven cards or fewer.
      </p>
      <ul>
        <li>Payments come from the bank and properties on the table, never your hand, and there’s no change.</li>
        <li>Banked action cards only count as money.</li>
        <li>Wild properties can change color on your turn for free. The any-color wild has no value and earns no rent on its own.</li>
        <li>Just Say No blocks an action, and can be blocked by another one. It doesn’t use up a play.</li>
        <li>If a set with a house gets broken up, the house waits there until the set is full again.</li>
      </ul>
    </>
  )
}
