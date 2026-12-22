import { useCouple } from '../auth'
import { GameFrame } from '../components/GameFrame'
import { useGame } from '../lib/games'
import type { ConnectFourState } from '../lib/types'

const COLUMNS = [0, 1, 2, 3, 4, 5, 6]
const ROWS = [0, 1, 2, 3, 4, 5]
const EMPTY_BOARD: number[] = Array(42).fill(0)

export function ConnectFour() {
  const { me, partner } = useCouple()
  const controls = useGame<ConnectFourState>('connect_four')
  const { game, busy } = controls
  const { board = EMPTY_BOARD, moves = [], line, players } = game?.public_state ?? {}

  const myTurn = game?.status === 'active' && game.current_turn === me.id
  const lastColumn = moves.at(-1)
  const lastRow = lastColumn === undefined ? -1 : ROWS.find((r) => board[r * 7 + lastColumn] !== 0)
  // Before anyone joins, show who will have which discs: whoever joins goes first.
  const playerOne = players?.[0] ?? (game && game.created_by === me.id ? partner?.id : me.id)

  return (
    <GameFrame
      type="connect_four"
      controls={controls}
      showEmpty
      badge={(id) => <i className={id === playerOne ? 'disc one' : 'disc two'} />}
      rules={<p>Take turns dropping a disc into a column. Four of yours in a row wins: across, up or diagonal.</p>}
    >
      <div className="board">
        {COLUMNS.map((col) => (
          <button
            key={col}
            aria-label={`Column ${col + 1}`}
            disabled={!myTurn || busy || board[col] !== 0}
            onClick={() => controls.dropDisc(col)}
          >
            {ROWS.map((row) => {
              const square = row * 7 + col
              const owner = board[square]
              return (
                <span key={row} className="hole">
                  {owner !== 0 && (
                    <i
                      className={[
                        'disc',
                        owner === 1 ? 'one' : 'two',
                        col === lastColumn && row === lastRow ? 'last' : '',
                        line?.includes(square) ? 'winning' : '',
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
    </GameFrame>
  )
}
