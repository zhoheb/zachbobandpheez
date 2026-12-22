import { useCouple } from '../auth'
import { useGameStats } from '../lib/games'
import type { GameType } from '../lib/types'

/** Wins and streaks for one game. Shows nothing until a game has been finished. */
export function Stats({ type }: { type: GameType }) {
  const { me, partner } = useCouple()
  const stats = useGameStats().data?.filter((row) => row.type === type)
  if (!stats?.length || !partner) return null
  const people = [
    { name: 'You', row: stats.find((r) => r.player_id === me.id) },
    { name: partner.display_name, row: stats.find((r) => r.player_id === partner.id) },
  ]
  const { played, draws } = stats[0]
  return (
    <section className="stats">
      <h2>Win stats</h2>
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">Wins</th>
            <th scope="col">Streak now</th>
            <th scope="col">Best streak</th>
          </tr>
        </thead>
        <tbody>
          {people.map(({ name, row }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{row?.wins ?? 0}</td>
              <td>{row?.streak ?? 0}</td>
              <td>{row?.best_streak ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {played} {played === 1 ? 'game' : 'games'} played{draws > 0 && `, ${draws} ${draws === 1 ? 'draw' : 'draws'}`}
      </p>
    </section>
  )
}
