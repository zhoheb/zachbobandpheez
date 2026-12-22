import { useState } from 'react'

/** An album cover. Asks for the large version, and falls back to the small one Apple lists. */
export function Cover({ url, alt = '', small }: { url: string; alt?: string; small?: boolean }) {
  const [largeFailed, setLargeFailed] = useState(false)
  const large = url.replace('100x100', small ? '300x300' : '600x600')
  return (
    <img
      src={largeFailed ? url : large}
      alt={alt}
      loading={small ? 'lazy' : undefined}
      onError={() => setLargeFailed(true)}
    />
  )
}
