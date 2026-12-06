/** Shown while a workspace page loads. It stays invisible for the first 150ms, so fast navigations never flash. */
export default function Loading() {
  return (
    <div className="loading-pane" role="status" aria-label="Loading">
      <div className="list-pane hidden md:flex" aria-hidden>
        <div className="pane-header"><span className="sk" style={{ width: 56, height: 14 }} /></div>
        <div className="px-3 pb-2"><span className="sk block" style={{ height: 32, borderRadius: 8 }} /></div>
        <div className="flex flex-col gap-1 px-3 pt-1">
          {[0, 1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="flex items-start gap-3 p-2.5" style={{ opacity: 1 - row * 0.12 }}>
              <span className="sk shrink-0" style={{ width: 32, height: 32, borderRadius: 9999 }} />
              <span className="flex min-w-0 flex-1 flex-col gap-2 pt-0.5">
                <span className="sk" style={{ width: `${48 + ((row * 17) % 30)}%`, height: 11 }} />
                <span className="sk" style={{ width: `${70 - ((row * 11) % 25)}%`, height: 9 }} />
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col bg-white" aria-hidden>
        <div className="detail-header"><span className="sk" style={{ width: 120, height: 14 }} /></div>
      </div>
    </div>
  )
}
