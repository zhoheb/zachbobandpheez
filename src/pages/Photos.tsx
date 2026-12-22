import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useCouple } from '../auth'
import { ConfirmButton } from '../components/ConfirmButton'
import { Dialog } from '../components/Dialog'
import { LoadFailed } from '../components/LoadFailed'
import { calendarDay, when } from '../lib/format'
import { deletePhoto, photoLinks, thumbPath, UnreadablePhoto, uploadPhoto } from '../lib/photos'
import type { Photo } from '../lib/types'
import { useTable } from '../live'
import { supabase } from '../supabase'

const PAGE = 24

export function Photos() {
  const [limit, setLimit] = useState(PAGE)
  const [openId, setOpenId] = useState<string | null>(null)
  const photos = useTable(
    'photos',
    async () => {
      const { data } = await supabase
        .from('photos')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit + 1)
        .throwOnError()
      const list = data as Photo[]
      return { list, links: await photoLinks(list.slice(0, limit).map((p) => thumbPath(p.storage_path))) }
    },
    limit,
  )
  const list = photos.data?.list
  const open = list?.find((photo) => photo.id === openId)

  return (
    <>
      <h1>Photos</h1>
      <Uploader onAdded={photos.reload} />
      {photos.failed && <LoadFailed retry={photos.reload} />}
      {list?.length === 0 && (
        <div className="empty short">
          <div className="polaroid-window" />
          <p>No photos yet. Add the first one.</p>
        </div>
      )}
      <ul className="photo-grid">
        {list?.slice(0, limit).map((photo) => (
          <li key={photo.id}>
            <button className="polaroid" onClick={() => setOpenId(photo.id)}>
              <img
                src={photos.data!.links[thumbPath(photo.storage_path)]}
                alt={photo.caption ?? 'Photo without a caption'}
                loading="lazy"
              />
              {photo.caption && <span className="handwritten">{photo.caption}</span>}
            </button>
          </li>
        ))}
      </ul>
      {list && list.length > limit && (
        <button className="button quiet more" onClick={() => setLimit(limit + PAGE)}>
          Show older photos
        </button>
      )}
      {open && <Viewer key={open.id} photo={open} onClose={() => setOpenId(null)} onChanged={photos.reload} />}
    </>
  )
}

type Draft = { key: string; file: File; preview: string; caption: string; takenOn: string; problem?: string }

function Uploader({ onAdded }: { onAdded: () => void }) {
  const { me } = useCouple()
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [progress, setProgress] = useState('')
  const input = useRef<HTMLInputElement>(null)

  // Give back the memory used by previews when leaving the page.
  const current = useRef(drafts)
  current.current = drafts
  useEffect(() => () => current.current.forEach((d) => URL.revokeObjectURL(d.preview)), [])

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const added = [...(event.target.files ?? [])].map((file) => ({
      key: crypto.randomUUID(),
      file,
      preview: URL.createObjectURL(file),
      caption: '',
      takenOn: '',
    }))
    event.target.value = ''
    setDrafts((d) => [...d, ...added])
  }
  const change = (key: string, part: Partial<Draft>) =>
    setDrafts((d) => d.map((draft) => (draft.key === key ? { ...draft, ...part } : draft)))
  const drop = (draft: Draft) => {
    URL.revokeObjectURL(draft.preview)
    setDrafts((d) => d.filter((other) => other.key !== draft.key))
  }

  async function upload(event: FormEvent) {
    event.preventDefault()
    for (const [i, draft] of drafts.entries()) {
      setProgress(drafts.length > 1 ? `Adding ${i + 1} of ${drafts.length}…` : 'Adding…')
      try {
        await uploadPhoto(draft.file, { userId: me.id, caption: draft.caption, takenOn: draft.takenOn })
        drop(draft)
        onAdded()
      } catch (error) {
        change(draft.key, {
          problem:
            error instanceof UnreadablePhoto
              ? 'This browser can’t open this photo. Save it as a JPEG, or add it from your phone.'
              : 'This one didn’t upload. Try again.',
        })
      }
    }
    setProgress('')
  }

  return (
    <form className="uploader" onSubmit={upload}>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={choose} />
      {drafts.map((draft) => (
        <fieldset key={draft.key} className="draft" disabled={progress !== ''}>
          <img src={draft.preview} alt="" />
          <div>
            <label>
              Caption
              <input
                value={draft.caption}
                maxLength={500}
                onChange={(e) => change(draft.key, { caption: e.target.value })}
              />
            </label>
            <label>
              Date taken (optional)
              <input
                type="date"
                value={draft.takenOn}
                onChange={(e) => change(draft.key, { takenOn: e.target.value })}
              />
            </label>
            {draft.problem && (
              <p className="problem" role="alert">
                {draft.problem}
              </p>
            )}
            <button type="button" className="text-button" onClick={() => drop(draft)}>
              Don’t add this one
            </button>
          </div>
        </fieldset>
      ))}
      <div className="button-row">
        {drafts.length > 0 && (
          <button className="button" disabled={progress !== ''}>
            {progress || (drafts.length === 1 ? 'Add photo' : `Add ${drafts.length} photos`)}
          </button>
        )}
        <button
          type="button"
          className={drafts.length ? 'button quiet' : 'button'}
          disabled={progress !== ''}
          onClick={() => input.current!.click()}
        >
          {drafts.length ? 'Choose more' : 'Choose photos'}
        </button>
      </div>
    </form>
  )
}

function Viewer({ photo, onClose, onChanged }: { photo: Photo; onClose: () => void; onChanged: () => void }) {
  const { me, partner } = useCouple()
  const mine = photo.uploader_id === me.id
  const [src, setSrc] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    photoLinks([photo.storage_path]).then(
      (links) => setSrc(links[photo.storage_path] ?? ''),
      () => setFailed(true),
    )
  }, [photo.storage_path])

  async function run(change: () => Promise<unknown>, then: () => void) {
    setBusy(true)
    setFailed(false)
    try {
      await change()
      then()
      onChanged()
    } catch {
      setFailed(true)
    }
    setBusy(false)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    await run(
      async () =>
        supabase
          .from('photos')
          .update({
            caption: String(form.get('caption')).trim() || null,
            taken_on: String(form.get('taken_on')) || null,
          })
          .eq('id', photo.id)
          .throwOnError(),
      () => setEditing(false),
    )
  }

  return (
    <Dialog label={photo.caption ?? 'Photo'} onClose={onClose}>
      <div className="viewer-photo">{src && <img src={src} alt={photo.caption ?? 'Photo without a caption'} />}</div>
      {editing ? (
        <form className="fields" onSubmit={save}>
          <label>
            Caption
            <input name="caption" defaultValue={photo.caption ?? ''} maxLength={500} />
          </label>
          <label>
            Date taken (optional)
            <input name="taken_on" type="date" defaultValue={photo.taken_on ?? ''} />
          </label>
          <div className="actions">
            <button className="text-button" disabled={busy}>
              Save
            </button>
            <button type="button" className="text-button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <>
          {photo.caption && <p className="handwritten">{photo.caption}</p>}
          <p>
            {photo.taken_on && `Taken ${calendarDay(photo.taken_on)}. `}
            Added by {mine ? 'you' : partner?.display_name}, {when(photo.created_at)}
          </p>
          {mine && (
            <div className="actions">
              <button className="text-button" onClick={() => setEditing(true)}>
                Edit
              </button>
              <ConfirmButton
                label="Delete"
                confirm="Delete photo"
                disabled={busy}
                onConfirm={() => run(() => deletePhoto(photo), onClose)}
              />
            </div>
          )}
        </>
      )}
      {failed && (
        <p className="problem" role="alert">
          That didn’t work. Try again.
        </p>
      )}
    </Dialog>
  )
}
