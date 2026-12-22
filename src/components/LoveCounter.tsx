import { useState } from 'react'
import { useCouple } from '../auth'
import type { LoveScore } from '../lib/types'
import { TABLES, useTable } from '../live'
import { supabase } from '../supabase'

const KINDS: [LoveScore['kind'], string][] = [
  ['taps', '“I love you more”'],
  ['visits', 'Days you came by'],
  ['journal', 'Journal'],
  ['notes', 'Notes'],
  ['photos', 'Photos'],
  ['songs', 'Songs'],
  ['dates', 'Date ideas'],
  ['games', 'Games finished'],
]
const DAILY_TAPS = 10

/** Counts everything you both do here, and settles who loves who more. */
export function LoveCounter() {
  const { me, partner } = useCouple()
  const score = useTable(TABLES, async () => {
    const [rows, today] = await Promise.all([
      supabase.rpc('love_score').throwOnError(),
      supabase.rpc('song_day').throwOnError(),
    ])
    const { data } = await supabase
      .from('love_days')
      .select('taps')
      .eq('person_id', me.id)
      .eq('day', today.data)
      .maybeSingle()
      .throwOnError()
    return { rows: rows.data as LoveScore[], used: (data?.taps as number | undefined) ?? 0 }
  })
  const [hearts, setHearts] = useState(0)
  const [failed, setFailed] = useState(false)
  if (!score.data || !partner) return null

  const { rows, used } = score.data
  const total = (id: string, field: 'points' | 'this_week' = 'points') =>
    rows.filter((r) => r.person_id === id).reduce((sum, r) => sum + r[field], 0)
  const points = (id: string, kind: string) => rows.find((r) => r.person_id === id && r.kind === kind)?.points ?? 0
  const mine = total(me.id)
  const theirs = total(partner.id)
  const lead = Math.abs(mine - theirs)
  const them = partner.display_name

  async function tap() {
    setHearts((n) => n + 1)
    const { error } = await supabase.rpc('love_you_more')
    setFailed(Boolean(error))
    void score.reload()
  }

  return (
    <section className="love" aria-label="Love counter">
      <h2>
        {lead === 0 ? 'You love each other exactly the same' : mine > theirs ? `You love ${them} more` : `${them} loves you more`}
      </h2>
      <p>{lead === 0 ? 'Somebody break the tie.' : `By ${lead} ${lead === 1 ? 'point' : 'points'}, for now.`}</p>
      <div className="love-scores">
        <span>
          You <b>{mine}</b>
        </span>
        <span>
          <b>{theirs}</b> {them}
        </span>
      </div>
      <div className="love-bar" aria-hidden="true">
        <i style={{ width: `${mine + theirs ? (100 * mine) / (mine + theirs) : 50}%` }} />
      </div>
      <div className="love-tap">
        <button className="button" onClick={tap} disabled={used >= DAILY_TAPS}>
          {used >= DAILY_TAPS ? 'That’s all 10 for today' : 'I love you more'}
        </button>
        {hearts > 0 && (
          <span key={hearts} className="heart" aria-hidden="true">
            ♥
          </span>
        )}
      </div>
      {failed && (
        <p className="problem" role="alert">
          That one didn’t count. Try again.
        </p>
      )}
      <details>
        <summary>How it adds up</summary>
        <table>
          <thead>
            <tr>
              <td />
              <th scope="col">You</th>
              <th scope="col">{them}</th>
            </tr>
          </thead>
          <tbody>
            {KINDS.map(([kind, label]) => (
              <tr key={kind}>
                <th scope="row">{label}</th>
                <td>{points(me.id, kind)}</td>
                <td>{points(partner.id, kind)}</td>
              </tr>
            ))}
            <tr className="sum">
              <th scope="row">Last 7 days</th>
              <td>{total(me.id, 'this_week')}</td>
              <td>{total(partner.id, 'this_week')}</td>
            </tr>
          </tbody>
        </table>
        <p>Everything you do here is worth a point. Photos count up to 5 a day, and the button up to 10.</p>
      </details>
    </section>
  )
}
