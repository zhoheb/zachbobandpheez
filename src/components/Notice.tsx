import type { ReactNode } from 'react'

type Props = { title: string; children: ReactNode; action?: { label: string; onClick: () => void } }

export function Notice({ title, children, action }: Props) {
  return (
    <main className="notice">
      <h1>{title}</h1>
      <p>{children}</p>
      {action && (
        <button className="button" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </main>
  )
}
