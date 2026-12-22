import { useState, type FormEvent } from 'react'
import { useCouple } from '../auth'
import { ConfirmButton } from '../components/ConfirmButton'
import { LoadFailed } from '../components/LoadFailed'
import { when } from '../lib/format'
import type { Note } from '../lib/types'
import { useTable } from '../live'
import { supabase } from '../supabase'

const PAGE = 30
const MAX = 5000

export function Notes() {
  const { partner } = useCouple()
  const [limit, setLimit] = useState(PAGE)
  const notes = useTable(
    'notes',
    async () => {
      // One extra tells us whether there are older notes to show.
      const { data } = await supabase
        .from('notes')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit + 1)
        .throwOnError()
      return data as Note[]
    },
    limit,
  )

  return (
    <>
      <h1>Notes</h1>
      <Composer onSent={notes.reload} placeholder={partner ? `Write to ${partner.display_name}…` : 'Write a note…'} />
      {notes.failed && <LoadFailed retry={notes.reload} />}
      {notes.data?.length === 0 && (
        <div className="empty short">
          <div className="blank-note" />
          <p>No notes yet. Leave the first one.</p>
        </div>
      )}
      <ul className="note-list">
        {notes.data?.slice(0, limit).map((note) => <NoteCard key={note.id} note={note} onChanged={notes.reload} />)}
      </ul>
      {notes.data && notes.data.length > limit && (
        <button className="button quiet more" onClick={() => setLimit(limit + PAGE)}>
          Show older notes
        </button>
      )}
    </>
  )
}

function Composer({ onSent, placeholder }: { onSent: () => void; placeholder: string }) {
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function send(event: FormEvent) {
    event.preventDefault()
    if (!body.trim() || busy) return
    setBusy(true)
    const { error } = await supabase.from('notes').insert({ body: body.trim() })
    setBusy(false)
    setFailed(Boolean(error))
    if (error) return
    setBody('')
    onSent()
  }

  return (
    <form className="composer" onSubmit={send}>
      <textarea
        aria-label="New note"
        placeholder={placeholder}
        rows={3}
        maxLength={MAX}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      {failed && (
        <p className="problem" role="alert">
          That didn’t send. Your note is still here, so try again.
        </p>
      )}
      <button className="button" disabled={busy || !body.trim()}>
        {busy ? 'Leaving note…' : 'Leave note'}
      </button>
    </form>
  )
}

function NoteCard({ note, onChanged }: { note: Note; onChanged: () => void }) {
  const { me, partner } = useCouple()
  const mine = note.author_id === me.id
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function run(change: PromiseLike<{ error: unknown }>) {
    setBusy(true)
    const { error } = await change
    setBusy(false)
    setFailed(Boolean(error))
    if (error) return
    setDraft(null)
    onChanged()
  }

  return (
    <li className={mine ? 'paper mine' : 'paper'}>
      {draft === null ? (
        <p className="handwritten">{note.body}</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (draft.trim()) void run(supabase.from('notes').update({ body: draft.trim() }).eq('id', note.id))
          }}
        >
          <textarea
            aria-label="Edit note"
            autoFocus
            rows={4}
            maxLength={MAX}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="actions">
            <button className="text-button" disabled={busy || !draft.trim()}>
              Save
            </button>
            <button type="button" className="text-button" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      <footer>
        <span>
          {mine ? 'You' : partner?.display_name}, <time dateTime={note.created_at}>{when(note.created_at)}</time>
          {note.updated_at !== note.created_at && ' (edited)'}
        </span>
        {mine && draft === null && (
          <span className="actions">
            <button className="text-button" onClick={() => setDraft(note.body)}>
              Edit
            </button>
            <ConfirmButton
              label="Delete"
              confirm="Delete note"
              disabled={busy}
              onConfirm={() => run(supabase.from('notes').delete().eq('id', note.id))}
            />
          </span>
        )}
      </footer>
      {failed && (
        <p className="problem" role="alert">
          That didn’t save. Try again.
        </p>
      )}
    </li>
  )
}
