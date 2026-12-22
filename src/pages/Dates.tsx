import { useState, type FormEvent } from 'react'
import { useCouple } from '../auth'
import { ConfirmButton } from '../components/ConfirmButton'
import { LoadFailed } from '../components/LoadFailed'
import { calendarDay } from '../lib/format'
import type { DateIdea } from '../lib/types'
import { useTable } from '../live'
import { supabase } from '../supabase'

const PLACES = { together: 'In person', apart: 'Long distance' }
type Draft = Pick<DateIdea, 'title' | 'details' | 'place'>

export function Dates() {
  const ideas = useTable('date_ideas', async () => {
    const { data } = await supabase
      .from('date_ideas')
      .select('*')
      .order('created_at', { ascending: false })
      .throwOnError()
    return data as DateIdea[]
  })
  const [place, setPlace] = useState<DateIdea['place'] | 'all'>('all')
  const [pickedId, setPickedId] = useState<string | null>(null)

  const shown = ideas.data?.filter((idea) => place === 'all' || idea.place === place) ?? []
  const todo = shown.filter((idea) => !idea.done_on)
  const done = shown.filter((idea) => idea.done_on).sort((x, y) => y.done_on!.localeCompare(x.done_on!))
  const picked = todo.find((idea) => idea.id === pickedId)
  const card = (idea: DateIdea) => <Idea key={idea.id} idea={idea} onChanged={ideas.reload} />

  function pickOne() {
    const others = todo.filter((idea) => idea.id !== pickedId)
    setPickedId((others.length ? others : todo)[Math.floor(Math.random() * (others.length || todo.length))].id)
  }

  return (
    <>
      <h1>Date ideas</h1>
      <IdeaForm
        className="new-idea"
        button="Add idea"
        save={(idea) => supabase.from('date_ideas').insert(idea).select()}
        onSaved={ideas.reload}
      />
      {ideas.failed && <LoadFailed retry={ideas.reload} />}
      {ideas.data && ideas.data.length > 0 && (
        <>
          <div className="choices" role="group" aria-label="Show">
            {(['all', 'together', 'apart'] as const).map((p) => (
              <button key={p} aria-pressed={place === p} onClick={() => setPlace(p)}>
                {p === 'all' ? 'All' : PLACES[p]}
              </button>
            ))}
          </div>
          {todo.length > 1 && (
            <button className="button quiet" onClick={pickOne}>
              {picked ? 'Pick another' : 'Pick one for us'}
            </button>
          )}
          {picked && (
            <p className="picked-idea" role="status">
              {picked.title}
            </p>
          )}
        </>
      )}
      {ideas.data && todo.length === 0 && (
        <p className="unwritten">{done.length ? 'You’ve done them all. Add another?' : 'No ideas here yet. Add the first one.'}</p>
      )}
      <ul className="ideas">{todo.map(card)}</ul>
      {done.length > 0 && (
        <section>
          <h2 className="wall-title">Dates we’ve been on</h2>
          <ul className="ideas">{done.map(card)}</ul>
        </section>
      )}
    </>
  )
}

function IdeaForm({ start, button, className = '', save, onSaved, onCancel }: {
  start?: Draft
  button: string
  className?: string
  save: (idea: Draft) => PromiseLike<{ data: unknown[] | null; error: unknown }>
  onSaved: () => void
  onCancel?: () => void
}) {
  const [title, setTitle] = useState(start?.title ?? '')
  const [details, setDetails] = useState(start?.details ?? '')
  const [place, setPlace] = useState<DateIdea['place']>(start?.place ?? 'together')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    const { data, error } = await save({ title: title.trim(), details: details.trim() || null, place })
    setBusy(false)
    const saved = !error && Boolean(data?.length)
    setFailed(!saved)
    if (!saved) return
    setTitle('')
    setDetails('')
    onSaved()
    onCancel?.()
  }

  return (
    <form className={`fields ${className}`} onSubmit={submit}>
      <label>
        Date idea
        <input maxLength={200} autoComplete="off" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      {(title.trim() || start) && (
        <>
          <label>
            Details (optional)
            <textarea rows={2} maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} />
          </label>
          <div className="choices" role="group" aria-label="Where">
            {(['together', 'apart'] as const).map((p) => (
              <button key={p} type="button" aria-pressed={place === p} onClick={() => setPlace(p)}>
                {PLACES[p]}
              </button>
            ))}
          </div>
        </>
      )}
      {failed && (
        <p className="problem" role="alert">
          That didn’t save. Try again.
        </p>
      )}
      <div className="button-row">
        <button className="button" disabled={busy || !title.trim()}>
          {busy ? 'Saving…' : button}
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

function Idea({ idea, onChanged }: { idea: DateIdea; onChanged: () => void }) {
  const { me, partner } = useCouple()
  const mine = idea.author_id === me.id
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const row = () => supabase.from('date_ideas')

  async function run(change: PromiseLike<{ error: unknown }>) {
    setBusy(true)
    const { error } = await change
    setBusy(false)
    setFailed(Boolean(error))
    onChanged()
  }

  if (editing) {
    return (
      <li className="idea">
        <IdeaForm
          start={idea}
          button="Save"
          save={(changed) => row().update(changed).eq('id', idea.id).select()}
          onSaved={onChanged}
          onCancel={() => setEditing(false)}
        />
      </li>
    )
  }
  return (
    <li className={idea.done_on ? 'idea done' : 'idea'}>
      <h3>{idea.title}</h3>
      {idea.details && <p className="idea-details">{idea.details}</p>}
      <p className="byline">
        {PLACES[idea.place]}, {mine ? 'your' : `${partner?.display_name}’s`} idea
        {idea.done_on && `, done ${calendarDay(idea.done_on)}`}
      </p>
      <div className="actions">
        <button
          className="text-button"
          disabled={busy}
          onClick={() => run(row().update({ done_on: idea.done_on ? null : localToday() }).eq('id', idea.id))}
        >
          {idea.done_on ? 'Not done yet' : 'We did it'}
        </button>
        <button className="text-button" onClick={() => setEditing(true)}>
          Edit
        </button>
        {mine && (
          <ConfirmButton
            label="Delete"
            confirm="Delete idea"
            disabled={busy}
            onConfirm={() => run(row().delete().eq('id', idea.id))}
          />
        )}
      </div>
      {failed && (
        <p className="problem" role="alert">
          That didn’t save. Try again.
        </p>
      )}
    </li>
  )
}

function localToday() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}
