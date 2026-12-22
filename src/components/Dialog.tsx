import { useEffect, useRef, type ReactNode } from 'react'

type Props = { label: string; onClose: () => void; children: ReactNode }

export function Dialog({ label, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      // The dialog's own box is only ever the target when the backdrop is tapped.
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="dialog-body">
        <button className="text-button dialog-close" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    </dialog>
  )
}
