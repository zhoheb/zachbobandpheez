import { useState } from 'react'
import { useCouple } from '../auth'
import { useTable } from '../live'
import { supabase } from '../supabase'
import type { Game, GameStats, GameType } from './types'

export const GAMES: Record<GameType, { name: string; path: string }> = {
  connect_four: { name: 'Connect Four', path: '/games/connect-four' },
  gin_rummy: { name: 'Gin Rummy', path: '/games/gin-rummy' },
  monopoly_deal: { name: 'Monopoly Deal', path: '/games/monopoly-deal' },
  mastermind: { name: 'Mastermind', path: '/games/mastermind' },
  eleven_one: { name: '11:01', path: '/games/11-01' },
}
export const GAME_TYPES = Object.keys(GAMES) as GameType[]

/** Every unfinished game: at most one of each kind. */
export function useOpenGames() {
  return useTable('games', async () => {
    const { data } = await supabase.from('games').select('*').neq('status', 'finished').throwOnError()
    return data as Game[]
  })
}

export function useGameStats() {
  return useTable('games', async () => {
    const { data } = await supabase.rpc('game_stats').throwOnError()
    return data as GameStats[]
  })
}

type Turn<State, Hand> = { game: Game<State>; hand: Hand | null }

function isOlder(next: Turn<unknown, unknown> | null, current: Turn<unknown, unknown> | null) {
  if (!next || !current) return false
  return next.game.id === current.game.id
    ? next.game.version < current.game.version
    : next.game.created_at < current.game.created_at && current.game.status !== 'waiting'
}

// Connect Four has its own set of database functions. The others share one.
async function loadGame(type: GameType): Promise<unknown> {
  if (type !== 'connect_four') return (await supabase.rpc('get_game', { game_type: type }).throwOnError()).data
  const { data } = await supabase
    .from('games')
    .select('*')
    .eq('type', type)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
    .throwOnError()
  return data && { game: data, hand: null }
}

/**
 * The latest game of one kind, your own hand in it, and the things you can do.
 * Every action goes to the database, which decides whether it is allowed.
 */
export function useGame<State, Hand = null>(type: GameType) {
  const latest = useTable('games', async () => (await loadGame(type)) as Turn<State, Hand> | null, type, isOlder)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const game = latest.data?.game

  async function call(name: string, args: Record<string, unknown>) {
    setBusy(true)
    setProblem('')
    let { data, error } = await supabase.rpc(name, args)
    if (error?.message === 'out_of_date' && name === 'play_game' && game?.status === 'active' && !game.current_turn) {
      // Either of you could act and you both did at once, such as hiding codes in
      // Mastermind. Neither gets in the other's way, so send it again.
      const now = (await loadGame(type).catch(() => null)) as Turn<State, Hand> | null
      const again = await supabase.rpc(name, { ...args, expected_version: now?.game.version })
      if (!again.error) ({ data, error } = again)
    }
    if (error || type === 'connect_four') await latest.reload()
    else latest.show(data)
    // These two mean this screen was behind. It has just caught up.
    if (error && !['out_of_date', 'not_your_turn'].includes(error.message)) {
      const notReady = name === 'start_game' && error.message === 'not_allowed'
      setProblem(notReady ? 'This game isn’t switched on yet.' : PROBLEMS[error.message] ?? 'That didn’t go through. Try again.')
    }
    setBusy(false)
    return !error
  }

  const own = type === 'connect_four'
  const id = { game_id: game?.id }
  return {
    game,
    hand: latest.data?.hand ?? null,
    loaded: latest.data !== undefined,
    failed: latest.failed,
    reload: latest.reload,
    busy,
    problem,
    start: () => (own ? call('create_connect_four', {}) : call('start_game', { game_type: type })),
    join: () => call(own ? 'join_connect_four' : 'join_game', id),
    rematch: () => call(own ? 'rematch_connect_four' : 'rematch_game', id),
    leave: () => call(own ? 'leave_connect_four' : 'leave_game', id),
    dropDisc: (col: number) => call('play_connect_four', { ...id, col, expected_version: game?.version }),
    move: (action: Record<string, unknown>) => call('play_game', { ...id, expected_version: game?.version, action }),
  }
}
export type GameControls = ReturnType<typeof useGame>

const PROBLEMS: Record<string, string> = {
  column_full: 'That column is full.',
  not_allowed: 'That move isn’t allowed.',
  not_enough: 'That isn’t enough to cover it.',
  too_much_deadwood: 'You need 10 deadwood or less to knock.',
  no_plays_left: 'You’ve used your three plays this turn.',
}

/** Turns a game into one line from the reader's side, such as "Your turn". */
export function useSummarize() {
  const { me, partner } = useCouple()
  const them = partner?.display_name ?? 'The other player'
  return (game: Game<any> | null | undefined): { text: string; yourMove: boolean } => {
    if (!game) return { text: 'No game going right now', yourMove: false }
    if (game.status === 'waiting') {
      return game.created_by === me.id
        ? { text: `Waiting for ${them} to join`, yourMove: false }
        : { text: `${them} wants to play`, yourMove: true }
    }
    if (game.status === 'active') {
      if (game.current_turn === me.id) return { text: 'Your turn', yourMove: true }
      if (game.current_turn) return { text: `${them}’s turn`, yourMove: false }
      return { text: game.type === 'mastermind' ? 'Hide your code' : 'Ready for the next hand', yourMove: true }
    }
    if (!game.winner_id) return { text: 'It’s a draw', yourMove: false }
    const won = game.winner_id === me.id
    if (game.public_state.gave_up) return { text: won ? `${them} gave up. You win!` : `You gave up. ${them} wins`, yourMove: false }
    return { text: won ? 'You won!' : `${them} won`, yourMove: false }
  }
}
