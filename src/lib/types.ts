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

export type Game = {
  id: string
  type: 'connect_four' | 'gin_rummy'
  status: 'waiting' | 'active' | 'finished'
  created_by: string
  current_turn: string | null
  winner_id: string | null
  version: number
  updated_at: string
  /** Empty until somebody joins. */
  public_state: Partial<ConnectFourState>
}
export type ConnectFourState = {
  players: [string, string]
  /** 42 squares, top row first. 0 is empty, 1 and 2 are the players in order. */
  board: number[]
  moves: number[]
  line?: number[]
  gave_up?: boolean
}
