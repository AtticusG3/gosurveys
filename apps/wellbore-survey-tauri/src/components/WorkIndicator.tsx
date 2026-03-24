/** Blocking overlay (CSV load) vs compact header hint (live survey recalculation). */

export function BlockingOverlay(props: { message: string }): JSX.Element {
  return (
    <div className="app-busy-overlay" role="status" aria-live="polite" aria-busy="true">
      <div className="app-busy-card">
        <div className="app-busy-spinner app-busy-spinner-lg" aria-hidden />
        <p className="app-busy-text">{props.message}</p>
      </div>
    </div>
  );
}

export function HeaderWorkBadge(props: { active: boolean; label: string }): JSX.Element | null {
  if (!props.active) {
    return null;
  }
  return (
    <div className="header-work-badge" role="status" aria-live="polite">
      <span className="app-busy-spinner app-busy-spinner-sm" aria-hidden />
      <span>{props.label}</span>
    </div>
  );
}
