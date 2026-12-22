const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const shortDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const fullDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

const dayOf = (date: Date) => (date.getFullYear() === new Date().getFullYear() ? shortDay : fullDay).format(date)

/** "Today, 3:45 PM", "Yesterday, 9:10 AM" or "Dec 3, 8:00 PM", in the reader's own time. */
export function when(timestamp: string) {
  const date = new Date(timestamp)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const day =
    date.toDateString() === new Date().toDateString()
      ? 'Today'
      : date.toDateString() === yesterday.toDateString()
        ? 'Yesterday'
        : dayOf(date)
  return `${day}, ${time.format(date)}`
}

/** A plain calendar date such as "2026-12-03", which has no time zone to convert. */
export function calendarDay(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  return dayOf(new Date(year, month - 1, day))
}
