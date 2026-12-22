import { useCouple } from '../auth'
import { useTable } from '../live'
import { supabase } from '../supabase'
import type { Game } from './types'

/** The current Connect Four game, or the last one if none is open. */
export function useConnectFour() {
  return useTable('games', async () => {
    const { data } = await supabase
      .from('games')
      .select('*')
      .eq('type', 'connect_four')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .throwOnError()
    return data as Game | null
  })
}

/** Where a game stands, in one line, from the reader's side. */
export function useGameSummary(game: Game | null | undefined) {
  const { me, partner } = useCouple()
  const them = partner?.display_name ?? 'The other player'
  if (!game) return { text: 'No game going right now', yourMove: false }
  if (game.status === 'waiting') {
    return game.created_by === me.id
      ? { text: `Waiting for ${them} to join`, yourMove: false }
      : { text: `${them} wants to play`, yourMove: true }
  }
  if (game.status === 'active') {
    return game.current_turn === me.id
      ? { text: 'Your turn', yourMove: true }
      : { text: `${them}’s turn`, yourMove: false }
  }
  if (!game.winner_id) return { text: 'It’s a draw', yourMove: false }
  const won = game.winner_id === me.id
  if (game.public_state.gave_up) return { text: won ? `${them} gave up. You win!` : `You gave up. ${them} wins`, yourMove: false }
  return { text: won ? 'You won!' : `${them} won`, yourMove: false }
}
