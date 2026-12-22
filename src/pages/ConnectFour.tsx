import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useCouple } from '../auth'
import { ConfirmButton } from '../components/ConfirmButton'
import { LoadFailed } from '../components/LoadFailed'
import { useConnectFour, useGameSummary } from '../lib/games'
import type { ConnectFourState, Game } from '../lib/types'
import { usePartnerHere } from '../live'
import { supabase } from '../supabase'

const COLUMNS = [0, 1, 2, 3, 4, 5, 6]
const ROWS = [0, 1, 2, 3, 4, 5]
const EMPTY: ConnectFourState = { players: ['', ''], board: Array(42).fill(0), moves: [] }

export function ConnectFour() {
  const { me, partner } = useCouple()
  const partnerHere = usePartnerHere()
  const { data: game, failed, reload, show } = useConnectFour()
  const summary = useGameSummary(game)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  if (failed) return <LoadFailed retry={reload} />
  if (game === undefined || !partner) return <h1>Connect Four</h1>

  /** Asks the server to do something to the game, and shows the game it sends back. */
  async function ask(action: string, args: Record<string, unknown> = {}) {
    setBusy(true)
    setProblem('')
    const { data, error } = await supabase.rpc(`${action}_connect_four`, args)
    if (!error && data) show(data as Game)
    else await reload()
    // These two mean the board on screen was behind. It has just been refreshed.
    if (error && !['out_of_date', 'not_your_turn'].includes(error.message)) {
      setProblem(error.message === 'column_full' ? 'That column is full.' : 'That didn’t go through. Try again.')
    }
    setBusy(false)
  }

  const state = game?.public_state.board ? (game.public_state as ConnectFourState) : EMPTY
  const myTurn = game?.status === 'active' && game.current_turn === me.id
  const lastColumn = state.moves.at(-1)
  const lastRow = lastColumn === undefined ? -1 : ROWS.find((r) => state.board[r * 7 + lastColumn] !== 0)
  // Before anyone joins, show who will have which discs: whoever joins goes first.
  const playerOne = state.players[0] || (game ? (game.created_by === me.id ? partner.id : me.id) : me.id)

  return (
    <>
      <Link to="/games" className="back">
        All games
      </Link>
      <h1>Connect Four</h1>

      <div className="players">
        {[me, partner].map((person) => (
          <div key={person.id} className={game?.current_turn === person.id ? 'player turn' : 'player'}>
            <i className={person.id === playerOne ? 'disc one' : 'disc two'} />
            <span>
              <strong>{person.id === me.id ? 'You' : person.display_name}</strong>
              {person.id === partner.id && (
                <span className={partnerHere ? 'here' : 'away'}>{partnerHere ? 'Here now' : 'Away'}</span>
              )}
            </span>
          </div>
        ))}
      </div>

      <p className="game-status" role="status">
        {game ? summary.text : `Play against ${partner.display_name}`}
      </p>

      <div className="board">
        {COLUMNS.map((col) => (
          <button
            key={col}
            aria-label={`Column ${col + 1}`}
            disabled={!myTurn || busy || state.board[col] !== 0}
            onClick={() => ask('play', { game_id: game!.id, col, expected_version: game!.version })}
          >
            {ROWS.map((row) => {
              const square = row * 7 + col
              const owner = state.board[square]
              return (
                <span key={row} className="hole">
                  {owner !== 0 && (
                    <i
                      className={[
                        'disc',
                        owner === 1 ? 'one' : 'two',
                        col === lastColumn && row === lastRow ? 'last' : '',
                        state.line?.includes(square) ? 'winning' : '',
                      ].join(' ')}
                      style={{ '--row': row } as React.CSSProperties}
                    />
                  )}
                </span>
              )
            })}
          </button>
        ))}
      </div>

      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}

      <div className="button-row">
        {!game && (
          <button className="button" disabled={busy} onClick={() => ask('create')}>
            Start a game
          </button>
        )}
        {game?.status === 'waiting' && game.created_by !== me.id && (
          <button className="button" disabled={busy} onClick={() => ask('join', { game_id: game.id })}>
            Join, and go first
          </button>
        )}
        {game?.status === 'waiting' && game.created_by === me.id && (
          <button className="button quiet" disabled={busy} onClick={() => ask('leave', { game_id: game.id })}>
            Cancel this game
          </button>
        )}
        {game?.status === 'finished' && (
          <button className="button" disabled={busy} onClick={() => ask('rematch', { game_id: game.id })}>
            Rematch
          </button>
        )}
        {game?.status === 'active' && (
          <ConfirmButton
            key={game.id}
            label="Give up"
            confirm={`Give ${partner.display_name} the win`}
            disabled={busy}
            onConfirm={() => ask('leave', { game_id: game.id })}
          />
        )}
      </div>
    </>
  )
}
