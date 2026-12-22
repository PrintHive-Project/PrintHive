import type { Page } from '@printhive/shared-types';

interface PagerProps {
  page: Page<unknown>;
  onChange: (page: number) => void;
}

export function Pager({ page: { page, pageSize, total }, onChange }: PagerProps) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  if (last === 1 && page === 1) return null;
  return (
    <nav className="row" aria-label="Seiten">
      <button type="button" className="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Zurück
      </button>
      <span>
        Seite {page} von {last}
      </span>
      <button type="button" className="secondary" disabled={page >= last} onClick={() => onChange(page + 1)}>
        Weiter
      </button>
    </nav>
  );
}
