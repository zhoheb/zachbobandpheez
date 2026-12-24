export type Note = { id: string; author_id: string; body: string; created_at: string; updated_at: string }

export type Photo = {
  id: string
  uploader_id: string
  storage_path: string
  caption: string | null
  taken_on: string | null
  created_at: string
}

/** A search result: the details that get saved when a song is picked. */
export type Track = {
  track_id: number
  title: string
  artist: string
  album: string | null
  artwork_url: string
  track_url: string
}
export type Song = Track & {
  id: string
  picker_id: string
  song_date: string
  message: string | null
  created_at: string
}

export type JournalPrompt = {
  /** A calendar date. There is one prompt for each. */
  day: string
  author_id: string
  prompt: string
  /** Who has answered, even when you can't read their answer yet. */
  written: string[]
}
export type JournalEntry = { id: string; day: string; author_id: string; body: string }

export type DateIdea = {
  id: string
  author_id: string
  title: string
  details: string | null
  place: 'together' | 'apart'
  done_on: string | null
}

export type LoveScore = {
  person_id: string
  kind: 'taps' | 'visits' | 'journal' | 'notes' | 'photos' | 'songs' | 'dates' | 'games'
  points: number
  this_week: number
}

export type GameType = 'connect_four' | 'gin_rummy' | 'monopoly_deal' | 'mastermind' | 'eleven_one'

export type Game<State = Record<string, unknown>> = {
  id: string
  type: GameType
  status: 'waiting' | 'active' | 'finished'
  created_by: string
  /** Null while a game is going means either of you can act. */
  current_turn: string | null
  winner_id: string | null
  version: number
  created_at: string
  /** Empty until somebody joins. */
  public_state: Partial<State & { players: [string, string]; gave_up: boolean }>
}

export type GameStats = {
  type: GameType
  player_id: string
  played: number
  draws: number
  wins: number
  streak: number
  best_streak: number
}

export type ConnectFourState = {
  players: [string, string]
  /** 42 squares, top row first. 0 is empty, 1 and 2 are the players in order. */
  board: number[]
  moves: number[]
  line?: number[]
}

export type MastermindState = {
  phase: 'setup' | 'play'
  ready: string[]
  guesses: { by: string; code: number[]; exact: number; near: number }[]
  codes?: Record<string, number[]>
}
export type MastermindHand = { code: number[] }

export type GinArrangement = { melds: number[][]; rest: number[]; laid_off: number[]; deadwood: number }
export type GinState = {
  scores: [number, number]
  dealer: 0 | 1
  phase: 'first' | 'draw' | 'discard' | 'over'
  stock: number
  top: number | null
  took?: number
  stock_only?: boolean
  event?: { by: string; did: 'pass' | 'take' | 'draw' | 'discard'; card?: number }
  result?:
    | { kind: 'void' }
    | {
        kind: 'gin' | 'knock' | 'undercut'
        by: string
        winner: string
        points: number
        hands: Record<string, GinArrangement>
      }
}
export type GinHand = { cards: number[]; drew?: number }

export type ElevenState = {
  phase: 'draw' | 'discard'
  stock: number
  top: number | null
  took?: number
  /** Turns left in which nobody can take from the discards. */
  locked: number
  event?:
    | { by: string; did: 'draw' }
    | { by: string; did: 'take' | 'discard'; card: number }
    | { by: string; did: 'cambio'; give: number; take: number }
  result?: Record<string, { cards: number[]; vault: number[] }>
}
export type ElevenHand = {
  cards: number[]
  vault: number[]
  /** What you have seen in the other Vault, by position. */
  known: (number | null)[]
  drew?: number
}

export type Pile = { cards: string[]; buildings: string[] }
export type DealPending = {
  kind: 'rent' | 'debt' | 'birthday' | 'sly' | 'forced' | 'breaker'
  card: string
  from: string
  to: string
  refusals: number
  amount?: number
  color?: string
  doubled?: number
  take?: string
  give?: string
}
export type DealLog = {
  n: number
  by: string
  did: string
  kind?: DealPending['kind']
  card?: string
  color?: string
  count?: number
  amount?: number
  take?: string
  give?: string
}
export type DealState = {
  turn: string
  plays: number
  phase: 'play' | 'respond' | 'discard'
  hands: Record<string, number>
  deck: number
  bank: Record<string, string[]>
  props: Record<string, Record<string, Pile>>
  pending?: DealPending
  log: DealLog[]
}
export type DealHand = { cards: string[] }
