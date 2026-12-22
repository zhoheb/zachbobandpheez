export function LoadFailed({ retry }: { retry: () => void }) {
  return (
    <div className="load-failed" role="alert">
      <p>This didn’t load.</p>
      <button className="button" onClick={retry}>
        Try again
      </button>
    </div>
  )
}
