export default function Loading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6"
    >
      <span className="sr-only">Loading seller workspace</span>
      <div aria-hidden="true" className="space-y-4 animate-pulse">
        <div className="h-3 w-28 rounded-pill bg-surface-3" />
        <div className="h-9 w-full max-w-md rounded-nested bg-surface-3" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="h-28 rounded-panel bg-surface-2" />
          <div className="h-28 rounded-panel bg-surface-2" />
          <div className="h-28 rounded-panel bg-surface-2" />
        </div>
        <div className="h-64 rounded-panel bg-surface-2" />
      </div>
    </div>
  );
}
