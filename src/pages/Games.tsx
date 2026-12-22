import { Link } from 'react-router-dom'
import { useCouple } from '../auth'
import { LoadFailed } from '../components/LoadFailed'
import { useConnectFour, useGameSummary } from '../lib/games'
import { useTable } from '../live'
import { supabase } from '../supabase'

export function Games() {
  const { me, partner } = useCouple()
  const game = useConnectFour()
  const summary = useGameSummary(game.data)
  const wins = useTable('games', async () => {
    const { data } = await supabase
      .from('games')
      .select('winner_id')
      .eq('type', 'connect_four')
      .eq('status', 'finished')
      .throwOnError()
    return data as { winner_id: string | null }[]
  })
  const count = (id?: string) => wins.data?.filter((g) => g.winner_id === id).length ?? 0

  return (
    <>
      <h1>Games</h1>
      {game.failed && <LoadFailed retry={game.reload} />}
      <div className="game-list">
        <Link to="/games/connect-four" className="game-tile">
          <div className="blank-board" />
          <div>
            <h2>Connect Four</h2>
            <p>{summary.text}</p>
            {wins.data && wins.data.length > 0 && partner && (
              <p>
                Wins: you {count(me.id)}, {partner.display_name} {count(partner.id)}
              </p>
            )}
          </div>
        </Link>
        <div className="game-tile soon">
          <div className="card-fan" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          <div>
            <h2>Gin rummy</h2>
            <p>Coming soon</p>
          </div>
        </div>
      </div>
    </>
  )
}
