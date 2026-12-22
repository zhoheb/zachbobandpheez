type Props = { artworkUrl?: string; alt?: string }

/** A tilted album cover with its record peeking out. Striped when there is no song. */
export function RecordSleeve({ artworkUrl, alt = '' }: Props) {
  return (
    <div className="record">
      <div className="vinyl" />
      <div className="sleeve">{artworkUrl && <img src={artworkUrl} alt={alt} />}</div>
    </div>
  )
}
