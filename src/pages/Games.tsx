import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useCouple } from '../auth'
import { LoadFailed } from '../components/LoadFailed'
import { GAME_TYPES, GAMES, useGameStats, useOpenGames, useSummarize } from '../lib/games'
import type { GameType } from '../lib/types'

const PICTURES: Record<GameType, ReactNode> = {
  connect_four: <div className="blank-board" />,
  gin_rummy: (
    <div className="card-fan" aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  ),
  monopoly_deal: (
    <div className="card-fan deeds" aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  ),
  mastermind: (
    <div className="peg-picture" aria-hidden="true">
      {[0, 3, 2, 4, 2, 1, 5, 0].map((color, i) => (
        <span key={i} className={`peg peg-${color}`} />
      ))}
    </div>
  ),
  eleven_one: (
    <div className="clock-face" aria-hidden="true">
      11:01
    </div>
  ),
}

export function Games() {
  const { me, partner } = useCouple()
  const open = useOpenGames()
  const stats = useGameStats()
  const summarize = useSummarize()

  function record(type: GameType) {
    const rows = stats.data?.filter((r) => r.type === type)
    if (!rows?.length || !partner) return null
    const mine = rows.find((r) => r.player_id === me.id)
    const theirs = rows.find((r) => r.player_id === partner.id)
    const streak = Math.max(mine?.streak ?? 0, theirs?.streak ?? 0)
    return (
      <>
        <p>
          Wins: you {mine?.wins ?? 0}, {partner.display_name} {theirs?.wins ?? 0}
        </p>
        {streak > 1 && (
          <p className="streak">
            {mine?.streak ? 'You’ve' : `${partner.display_name} has`} won {streak} in a row
          </p>
        )}
      </>
    )
  }

  return (
    <>
      <h1>Games</h1>
      {open.failed && <LoadFailed retry={open.reload} />}
      <div className="game-list">
        {GAME_TYPES.map((type) => {
          const game = open.data?.find((g) => g.type === type)
          return (
            <Link key={type} to={GAMES[type].path} className="game-tile">
              {PICTURES[type]}
              <div>
                <h2>{GAMES[type].name}</h2>
                {game && <p className="tile-status">{summarize(game).text}</p>}
                {record(type) ?? (!game && <p>Not played yet</p>)}
              </div>
            </Link>
          )
        })}
      </div>
    </>
  )
}
