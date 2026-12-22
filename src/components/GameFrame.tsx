import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useCouple } from '../auth'
import { GAMES, useSummarize, type GameControls } from '../lib/games'
import type { GameType } from '../lib/types'
import { usePartnerHere } from '../live'
import { ConfirmButton } from './ConfirmButton'
import { LoadFailed } from './LoadFailed'
import { Stats } from './Stats'

type Props = {
  type: GameType
  controls: Omit<GameControls, 'game' | 'hand'> & { game?: GameControls['game'] }
  /** Replaces "Your turn" with something more exact. */
  status?: string
  /** Beside each player: their disc, score or card count. */
  badge?: (playerId: string) => ReactNode
  rules: ReactNode
  /** The board. Left out until somebody has joined, unless showEmpty is set. */
  children: ReactNode
  showEmpty?: boolean
}

/** Everything around a board that all the games share. */
export function GameFrame({ type, controls, status, badge, rules, children, showEmpty }: Props) {
  const { me, partner } = useCouple()
  const partnerHere = usePartnerHere()
  const summarize = useSummarize()
  const { game, busy, problem } = controls
  const title = GAMES[type].name

  if (controls.failed) return <LoadFailed retry={controls.reload} />
  if (!controls.loaded || !partner) return <h1>{title}</h1>

  const playing = game && game.status !== 'waiting'
  return (
    <>
      <Link to="/games" className="back">
        All games
      </Link>
      <h1>{title}</h1>

      <div className="players">
        {[me, partner].map((person) => (
          <div key={person.id} className={game?.current_turn === person.id ? 'player turn' : 'player'}>
            {badge?.(person.id)}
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
        {game ? ((game.status === 'active' && status) || summarize(game).text) : `Play against ${partner.display_name}`}
      </p>

      {(playing || showEmpty) && children}

      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}

      <div className="button-row game-actions">
        {!game && (
          <button className="button" disabled={busy} onClick={controls.start}>
            Start a game
          </button>
        )}
        {game?.status === 'waiting' && game.created_by !== me.id && (
          <button className="button" disabled={busy} onClick={controls.join}>
            Join, and go first
          </button>
        )}
        {game?.status === 'waiting' && game.created_by === me.id && (
          <button className="button quiet" disabled={busy} onClick={controls.leave}>
            Cancel this game
          </button>
        )}
        {game?.status === 'finished' && (
          <button className="button" disabled={busy} onClick={controls.rematch}>
            Rematch
          </button>
        )}
      </div>

      <Stats type={type} />
      <details className="rules">
        <summary>How to play</summary>
        {rules}
      </details>
      {game?.status === 'active' && (
        <ConfirmButton
          key={game.id}
          label="Give up this game"
          confirm={`Give ${partner.display_name} the win`}
          disabled={busy}
          onConfirm={controls.leave}
        />
      )}
    </>
  )
}
