import { useState } from 'react'

type Props = { label: string; confirm: string; onConfirm: () => void; disabled?: boolean }

/** Asks once more, in place, before doing something that can't be undone. */
export function ConfirmButton({ label, confirm, onConfirm, disabled }: Props) {
  const [asking, setAsking] = useState(false)
  if (!asking) {
    return (
      <button type="button" className="text-button" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    )
  }
  return (
    <span className="confirm">
      <button type="button" className="text-button danger" autoFocus disabled={disabled} onClick={onConfirm}>
        {confirm}
      </button>
      <button type="button" className="text-button" onClick={() => setAsking(false)}>
        Keep it
      </button>
    </span>
  )
}
