import { useCouple } from '../auth'
import { useTable } from '../live'
import { supabase } from '../supabase'
import type { JournalEntry, JournalPrompt } from './types'

/** The most recent prompts, newest first, with whichever answers you may read. */
export function useJournal(limit: number) {
  return useTable(
    'journal_prompts',
    async () => {
      const [today, prompts] = await Promise.all([
        supabase.rpc('song_day').throwOnError(),
        supabase.from('journal_prompts').select('*').order('day', { ascending: false }).limit(limit).throwOnError(),
      ])
      const days = (prompts.data as JournalPrompt[]).map((p) => p.day)
      const { data: entries } = await supabase.from('journal_entries').select('*').in('day', days).throwOnError()
      return { today: today.data as string, prompts: prompts.data as JournalPrompt[], entries: entries as JournalEntry[] }
    },
    limit,
  )
}

/** Where today stands, from the reader's side. */
export function useJournalToday() {
  const { me, partner } = useCouple()
  const { data } = useJournal(2)
  if (!data) return null
  const prompt = data.prompts.find((p) => p.day === data.today)
  // Whoever wrote the last prompt hands over to the other, even after a missed day.
  const last = data.prompts.find((p) => p.day !== data.today)
  const yourTurn = !prompt && last?.author_id !== me.id
  const written = prompt?.written.includes(me.id) ?? false
  return {
    prompt,
    yourTurn,
    written,
    partnerWritten: partner !== null && (prompt?.written.includes(partner.id) ?? false),
    waitingOnYou: prompt ? !written : yourTurn,
  }
}
