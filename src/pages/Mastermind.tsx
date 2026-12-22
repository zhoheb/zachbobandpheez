import { useState } from 'react'
import { useCouple } from '../auth'
import { GameFrame } from '../components/GameFrame'
import { useGame } from '../lib/games'
import type { MastermindHand, MastermindState } from '../lib/types'

// Each color has its own symbol, so they can be told apart without the color.
const PEGS = [
  { name: 'Orange', symbol: '●' },
  { name: 'Brown', symbol: '■' },
  { name: 'Yellow', symbol: '▲' },
  { name: 'Teal', symbol: '✚' },
  { name: 'Berry', symbol: '♥' },
  { name: 'White', symbol: '★' },
]
const GUESSES = 10

export function Mastermind() {
  const { me, partner } = useCouple()
  const controls = useGame<MastermindState, MastermindHand>('mastermind')
  const { game, hand, busy } = controls
  const [draft, setDraft] = useState<number[]>([])
  const { phase, ready = [], guesses = [], codes } = game?.public_state ?? {}
  const them = partner?.display_name ?? ''

  const hiding = phase === 'setup' && !ready.includes(me.id)
  const guessing = phase === 'play' && game?.status === 'active' && game.current_turn === me.id
  const active = game?.status === 'active'
  const mine = guesses.filter((g) => g.by === me.id)
  const theirs = guesses.filter((g) => g.by !== me.id)

  async function submit() {
    if (await controls.move({ do: hiding ? 'hide' : 'guess', code: draft })) setDraft([])
  }

  const status = hiding
    ? `Hide a code for ${them} to crack`
    : phase === 'setup'
      ? `${them} is choosing a code`
      : guessing
        ? theirs.at(-1)?.exact === 4
          ? `${them} cracked your code. One last guess!`
          : `Crack ${them}’s code`
        : undefined

  return (
    <GameFrame
      type="mastermind"
      controls={controls}
      status={status}
      rules={
        <>
          <p>
            You each hide four pegs, in any of six colors, repeats allowed. Take turns guessing the other’s code. You
            get {GUESSES} guesses each.
          </p>
          <p>
            After a guess, a filled dot means a peg is the right color in the right place. An open dot means a right
            color in the wrong place. The dots don’t say which pegs they mean.
          </p>
          <p>The first to crack the code wins. If you both crack it on the same turn, it’s a draw.</p>
        </>
      }
    >
      {(hiding || guessing) && (
        <div className="peg-picker">
          <div className="pegs large">
            {[0, 1, 2, 3].map((i) =>
              draft[i] === undefined ? (
                <span key={i} className="peg empty-peg" />
              ) : (
                <button key={i} aria-label={`Remove ${PEGS[draft[i]].name}`} onClick={() => setDraft(draft.filter((_, at) => at !== i))}>
                  <Peg color={draft[i]} />
                </button>
              ),
            )}
          </div>
          <div className="palette" role="group" aria-label="Colors">
            {PEGS.map((peg, color) => (
              <button key={peg.name} aria-label={peg.name} disabled={draft.length === 4} onClick={() => setDraft([...draft, color])}>
                <Peg color={color} />
              </button>
            ))}
          </div>
          <button className="button" disabled={draft.length < 4 || busy} onClick={submit}>
            {hiding ? 'Hide this code' : 'Guess'}
          </button>
        </div>
      )}

      <div className="guess-boards">
        <section>
          <h2>Your guesses</h2>
          {codes && partner && <Reveal label={`${them}’s code`} code={codes[partner.id]} />}
          <GuessList guesses={mine} empty={active ? 'None yet' : 'None'} />
        </section>
        <section>
          <h2>{them}’s guesses</h2>
          {hand?.code && <Reveal label="Your code" code={hand.code} />}
          <GuessList guesses={theirs} empty={active ? 'None yet' : 'None'} />
        </section>
      </div>
    </GameFrame>
  )
}

const Peg = ({ color }: { color: number }) => (
  <span className={`peg peg-${color}`} aria-hidden="true">
    {PEGS[color].symbol}
  </span>
)

const describe = (code: number[]) => code.map((c) => PEGS[c].name).join(', ')

function Reveal({ label, code }: { label: string; code: number[] }) {
  return (
    <div className="reveal">
      <span>{label}</span>
      <span className="pegs" role="img" aria-label={describe(code)}>
        {code.map((color, i) => (
          <Peg key={i} color={color} />
        ))}
      </span>
    </div>
  )
}

function GuessList({ guesses, empty }: { guesses: MastermindState['guesses']; empty: string }) {
  if (!guesses.length) return <p>{empty}</p>
  return (
    <ol className="guesses">
      {guesses
        .map((guess, i) => (
          <li key={i} value={i + 1}>
            <span className="pegs" role="img" aria-label={describe(guess.code)}>
              {guess.code.map((color, at) => (
                <Peg key={at} color={color} />
              ))}
            </span>
            <span className="dots" role="img" aria-label={`${guess.exact} in place, ${guess.near} in the wrong place`}>
              {[0, 1, 2, 3].map((n) => (
                <i key={n} className={n < guess.exact ? 'exact' : n < guess.exact + guess.near ? 'near' : ''} />
              ))}
            </span>
          </li>
        ))
        .reverse()}
    </ol>
  )
}
