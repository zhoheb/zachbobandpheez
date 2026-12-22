import { RecordSleeve } from '../components/RecordSleeve'

export function Song() {
  return (
    <>
      <h1>Song of the day</h1>
      <div className="empty">
        <RecordSleeve />
        <p>No songs picked yet.</p>
      </div>
    </>
  )
}
