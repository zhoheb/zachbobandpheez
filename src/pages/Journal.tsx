import { useState, type FormEvent } from 'react'
import { useCouple } from '../auth'
import { LoadFailed } from '../components/LoadFailed'
import { calendarDay } from '../lib/format'
import { useJournal, useJournalToday } from '../lib/journal'
import { PROMPT_IDEAS } from '../lib/prompts'
import type { JournalEntry, JournalPrompt } from '../lib/types'
import { supabase } from '../supabase'

const PAGE = 10

export function Journal() {
  const [limit, setLimit] = useState(PAGE)
  const journal = useJournal(limit + 1)
  const today = useJournalToday()
  if (journal.failed) return <LoadFailed retry={journal.reload} />
  if (!journal.data || !today) return <h1>Journal</h1>

  const { prompts, entries } = journal.data
  const yesterday = dayBefore(journal.data.today)
  const page = (p: JournalPrompt) => (
    <Page
      key={p.day}
      prompt={p}
      entries={entries.filter((e) => e.day === p.day)}
      label={p.day === journal.data!.today ? 'Today' : p.day === yesterday ? 'Yesterday' : calendarDay(p.day)}
      open={p.day >= yesterday}
      onChanged={journal.reload}
    />
  )
  const past = prompts.slice(0, limit).filter((p) => p.day !== journal.data!.today)

  return (
    <>
      <h1>Journal</h1>
      <div className="journal">
        {today.prompt ? page(today.prompt) : <NewPrompt yourTurn={today.yourTurn} onSaved={journal.reload} />}
        {past.map(page)}
      </div>
      {prompts.length > limit && (
        <button className="button quiet more" onClick={() => setLimit(limit + PAGE)}>
          Show older days
        </button>
      )}
    </>
  )
}

function dayBefore(day: string) {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() - 1)
  return date.toISOString().slice(0, 10)
}

function NewPrompt({ yourTurn, onSaved }: { yourTurn: boolean; onSaved: () => void }) {
  const { partner } = useCouple()
  const [covering, setCovering] = useState(false)
  if (!yourTurn && !covering) {
    return (
      <div className="waiting">
        <p>
          It’s {partner?.display_name}’s day to write the prompt. It will show up here.
        </p>
        <button className="text-button" onClick={() => setCovering(true)}>
          Write today’s for them
        </button>
      </div>
    )
  }
  return (
    <section className="new-prompt">
      <h2>{covering ? `You’re covering for ${partner?.display_name}` : 'You’re writing today’s prompt'}</h2>
      <PromptForm
        button="Set today’s prompt"
        save={(prompt) => supabase.from('journal_prompts').insert({ prompt }).select()}
        onSaved={onSaved}
      />
    </section>
  )
}

function PromptForm({ start = '', button, save, onSaved, onCancel }: {
  start?: string
  button: string
  save: (prompt: string) => PromiseLike<{ data: unknown[] | null; error: unknown }>
  onSaved: () => void
  onCancel?: () => void
}) {
  const [prompt, setPrompt] = useState(start)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  function suggest() {
    const others = PROMPT_IDEAS.filter((idea) => idea !== prompt)
    setPrompt(others[Math.floor(Math.random() * others.length)])
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!prompt.trim() || busy) return
    setBusy(true)
    const { data, error } = await save(prompt.trim())
    setBusy(false)
    const saved = !error && Boolean(data?.length)
    setFailed(!saved)
    // Refresh either way: the usual reason is that the other person got there first.
    onSaved()
    if (saved) onCancel?.()
  }

  return (
    <form className="fields" onSubmit={submit}>
      <label>
        Question for both of you
        <textarea rows={3} maxLength={300} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      </label>
      {failed && (
        <p className="problem" role="alert">
          That didn’t save. Try again.
        </p>
      )}
      <div className="button-row">
        <button className="button" disabled={busy || !prompt.trim()}>
          {busy ? 'Saving…' : button}
        </button>
        <button type="button" className="button quiet" onClick={suggest}>
          Give me an idea
        </button>
        {onCancel && (
          <button type="button" className="text-button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}

function Page({ prompt, entries, label, open, onChanged }: {
  prompt: JournalPrompt
  entries: JournalEntry[]
  label: string
  /** Whether there is still time to answer. */
  open: boolean
  onChanged: () => void
}) {
  const { me, partner } = useCouple()
  const [editingPrompt, setEditingPrompt] = useState(false)
  const [editing, setEditing] = useState(false)
  const mine = entries.find((e) => e.author_id === me.id)
  const theirs = entries.find((e) => e.author_id !== me.id)
  const theyWrote = partner !== null && prompt.written.includes(partner.id)
  const them = partner?.display_name

  return (
    <article className="journal-day">
      <header>
        <p>
          {label}, {prompt.author_id === me.id ? 'you' : them} asked
        </p>
        {editingPrompt ? (
          <PromptForm
            start={prompt.prompt}
            button="Save"
            save={(text) => supabase.from('journal_prompts').update({ prompt: text }).eq('day', prompt.day).select()}
            onSaved={onChanged}
            onCancel={() => setEditingPrompt(false)}
          />
        ) : (
          <h2>{prompt.prompt}</h2>
        )}
        {open && !editingPrompt && prompt.author_id === me.id && prompt.written.length === 0 && (
          <button className="text-button" onClick={() => setEditingPrompt(true)}>
            Change the question
          </button>
        )}
      </header>
      <div className="answers">
        {mine && !editing ? (
          <Answer by="You" entry={mine}>
            <button className="text-button" onClick={() => setEditing(true)}>
              Edit
            </button>
          </Answer>
        ) : mine || open ? (
          <Writer
            day={prompt.day}
            entry={mine}
            onDone={() => {
              setEditing(false)
              onChanged()
            }}
          />
        ) : (
          <p className="unwritten">You didn’t write this day.</p>
        )}
        {theirs ? (
          <Answer by={them ?? ''} entry={theirs} />
        ) : (
          partner && (
            <p className="unwritten">
              {theyWrote
                ? `${them} has written. You can read it once you’ve written yours.`
                : open
                  ? `${them} hasn’t written yet.`
                  : `${them} didn’t write this day.`}
            </p>
          )
        )}
      </div>
    </article>
  )
}

function Answer({ by, entry, children }: { by: string; entry: JournalEntry; children?: React.ReactNode }) {
  return (
    <section className="answer">
      <h3>{by}</h3>
      <p className="handwritten">{entry.body}</p>
      {children}
    </section>
  )
}

function Writer({ day, entry, onDone }: { day: string; entry?: JournalEntry; onDone: () => void }) {
  const { me } = useCouple()
  // Phones close pages in the background, so unfinished writing is kept on this device.
  const key = `journal-${me.id}-${day}`
  const [body, setBody] = useState(() => localStorage.getItem(key) ?? entry?.body ?? '')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  function change(text: string) {
    setBody(text)
    localStorage.setItem(key, text)
  }

  function finish() {
    localStorage.removeItem(key)
    onDone()
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!body.trim() || busy) return
    setBusy(true)
    const text = { body: body.trim() }
    const { data, error } = entry
      ? await supabase.from('journal_entries').update(text).eq('id', entry.id).select()
      : await supabase.from('journal_entries').insert({ day, ...text }).select()
    setBusy(false)
    const saved = !error && data.length > 0
    setFailed(!saved)
    if (saved) finish()
  }

  return (
    <form className="answer" onSubmit={save}>
      <label>
        <h3>Your answer</h3>
        <textarea rows={7} maxLength={20000} value={body} onChange={(e) => change(e.target.value)} />
      </label>
      {failed && (
        <p className="problem" role="alert">
          That didn’t save. Your writing is still here, so try again.
        </p>
      )}
      <div className="button-row">
        <button className="button" disabled={busy || !body.trim()}>
          {busy ? 'Saving…' : 'Save to journal'}
        </button>
        {entry && (
          <button type="button" className="text-button" onClick={finish}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
