import { supabase } from '../supabase'
import type { Photo } from './types'

const bucket = () => supabase.storage.from('photos')
const DAY = 24 * 60 * 60 * 1000

/** Every photo has a small copy beside it, for grids. */
export const thumbPath = (path: string) => path.replace(/\.jpg$/, '.thumb.jpg')

// ------------------------------------------------------------- shrinking

export class UnreadablePhoto extends Error {}

/**
 * Redraws a photo as a smaller JPEG. This also drops hidden details that
 * cameras save in the file, such as where it was taken.
 */
async function shrink(image: HTMLImageElement, longestSide: number, targetBytes: number): Promise<Blob> {
  let scale = Math.min(1, longestSide / Math.max(image.naturalWidth, image.naturalHeight))
  let quality = 0.85
  for (;;) {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality))
    if (!blob) throw new UnreadablePhoto()
    if (blob.size <= targetBytes || scale < 0.05) return blob
    // Lower the quality a little first, then the size.
    if (quality > 0.65) quality -= 0.1
    else scale *= 0.85
  }
}

export async function uploadPhoto(
  file: File,
  details: { userId: string; caption: string; takenOn: string },
): Promise<void> {
  const source = URL.createObjectURL(file)
  let full: Blob, thumb: Blob
  try {
    const image = new Image()
    image.src = source
    await image.decode().catch(() => {
      throw new UnreadablePhoto()
    })
    full = await shrink(image, 1800, 400_000)
    thumb = await shrink(image, 640, 70_000)
  } finally {
    URL.revokeObjectURL(source)
  }

  const path = `${details.userId}/${crypto.randomUUID()}.jpg`
  const options = { contentType: 'image/jpeg', cacheControl: '31536000' }
  try {
    for (const [name, blob] of [[path, full], [thumbPath(path), thumb]] as const) {
      const { error } = await bucket().upload(name, blob, options)
      if (error) throw error
    }
    const { error } = await supabase
      .from('photos')
      .insert({ storage_path: path, caption: details.caption.trim() || null, taken_on: details.takenOn || null })
    if (error) throw error
  } catch (error) {
    // Don't leave files behind that no photo points to.
    await bucket().remove([path, thumbPath(path)])
    throw error
  }
}

export async function deletePhoto(photo: Photo) {
  const { error } = await supabase.from('photos').delete().eq('id', photo.id)
  if (error) throw error
  await bucket().remove([photo.storage_path, thumbPath(photo.storage_path)])
}

// ----------------------------------------------------------- viewing links
// Files are private, so each needs a signed link. Links are kept on this
// device for a few days: a new link each time would make the browser download
// every photo again and use up the free monthly transfer.

const STORE = 'photo-links'
type Links = Record<string, { url: string; until: number }>

function savedLinks(): Links {
  try {
    const links: Links = JSON.parse(localStorage.getItem(STORE) ?? '{}')
    return Object.fromEntries(Object.entries(links).filter(([, link]) => link.until > Date.now()))
  } catch {
    return {}
  }
}

export async function photoLinks(paths: string[]): Promise<Record<string, string>> {
  const links = savedLinks()
  const missing = paths.filter((path) => !links[path])
  if (missing.length) {
    const { data, error } = await bucket().createSignedUrls(missing, (7 * DAY) / 1000)
    if (error) throw error
    for (const item of data) {
      if (item.path && item.signedUrl) links[item.path] = { url: item.signedUrl, until: Date.now() + 6 * DAY }
    }
    try {
      localStorage.setItem(STORE, JSON.stringify(links))
    } catch {
      // Storage is full or blocked. The links still work for this visit.
    }
  }
  return Object.fromEntries(paths.flatMap((path) => (links[path] ? [[path, links[path].url]] : [])))
}

export const forgetPhotoLinks = () => localStorage.removeItem(STORE)
