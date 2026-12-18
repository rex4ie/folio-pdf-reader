import {
  BookmarkIcon,
  CheckIcon,
  FolderOpenIcon,
  PanelLeftIcon,
  ShieldCheckIcon,
  SparkleIcon,
} from './Icons';

interface EmptyStateProps {
  shortcut: string;
  sidebarOpen: boolean;
  libraryCount: number;
  openBusy: boolean;
  onOpenFile: () => void;
  onToggleSidebar: () => void;
}

export function EmptyState({
  shortcut,
  sidebarOpen,
  libraryCount,
  openBusy,
  onOpenFile,
  onToggleSidebar,
}: EmptyStateProps) {
  const hasLibrary = libraryCount > 0;

  return (
    <section className="empty-state" aria-labelledby="empty-title">
      {!sidebarOpen && (
        <button
          type="button"
          className="sidebar-fab"
          onClick={onToggleSidebar}
          aria-label="Show library"
          title="Show library"
        >
          <PanelLeftIcon size={19} />
        </button>
      )}

      <div className="empty-glow" aria-hidden="true" />
      <div className="empty-dots" aria-hidden="true" />

      <div className="empty-inner">
        <div className="hero-copy">
          <span className="eyebrow">
            <SparkleIcon size={14} />
            A private PDF reading room
          </span>

          <h1 id="empty-title" className="hero-title">
            Make room for
            <em>deep reading.</em>
          </h1>

          <p className="hero-lede">
            {hasLibrary
              ? 'Your library is saved on this device. Pick up where you left off, or bring a new PDF into the room.'
              : 'Open any PDF from your device. Folio keeps it close, remembers exactly where you stopped, and never sends a page to the cloud.'}
          </p>

          <div className="hero-actions">
            <button
              type="button"
              className="button-primary button-large"
              onClick={onOpenFile}
              disabled={openBusy}
            >
              {openBusy ? <span className="mini-spinner is-dark" aria-hidden="true" /> : <FolderOpenIcon size={19} />}
              {openBusy ? 'Opening…' : 'Open a PDF'}
            </button>
            <div className="hero-hint">
              <span>or drop a file anywhere</span>
              <kbd>{shortcut}</kbd>
            </div>
          </div>

          <ul className="feature-list">
            <li>
              <span className="feature-icon" aria-hidden="true">
                <ShieldCheckIcon size={18} />
              </span>
              <div>
                <strong>Stays on this device</strong>
                <p>Cached right in your browser. No accounts, no uploads.</p>
              </div>
            </li>
            <li>
              <span className="feature-icon" aria-hidden="true">
                <BookmarkIcon size={18} />
              </span>
              <div>
                <strong>Picks up where you left off</strong>
                <p>Your page and exact scroll position are waiting when you return.</p>
              </div>
            </li>
          </ul>

          {hasLibrary && (
            <p className="empty-library-note">
              {libraryCount} {libraryCount === 1 ? 'document' : 'documents'} in your library
              {!sidebarOpen && (
                <>
                  {' · '}
                  <button type="button" className="text-link" onClick={onToggleSidebar}>
                    Show library
                  </button>
                </>
              )}
            </p>
          )}
        </div>

        <div className="hero-art" aria-hidden="true">
          <div className="art-blob" />
          <div className="art-ring" />

          <div className="paper-stack">
            <div className="sheet sheet-back" />
            <div className="sheet sheet-mid">
              <span className="mid-line" style={{ width: '36%' }} />
              <span className="mid-line" style={{ width: '72%', height: 10 }} />
              <span className="mid-line" style={{ width: '88%' }} />
              <span className="mid-line" style={{ width: '80%' }} />
              <span className="mid-line" style={{ width: '55%' }} />
            </div>

            <div className="sheet sheet-front">
              <div className="sheet-running">
                <span>Folio Review</span>
                <span>Issue 04</span>
              </div>
              <div className="sheet-title">
                The art of
                <em>reading slowly</em>
              </div>
              <div className="sheet-rule" />
              <div className="sheet-cover">
                <div className="cover-image">
                  <span className="cover-sun" />
                  <span className="cover-hill cover-hill-a" />
                  <span className="cover-hill cover-hill-b" />
                </div>
                <div className="cover-lines">
                  <span style={{ width: '100%' }} />
                  <span style={{ width: '92%' }} />
                  <span style={{ width: '97%' }} />
                  <span style={{ width: '64%' }} />
                  <span className="cover-gap" style={{ width: '100%' }} />
                  <span style={{ width: '88%' }} />
                  <span style={{ width: '94%' }} />
                  <span style={{ width: '52%' }} />
                </div>
              </div>
              <p className="sheet-quote">
                “A reader lives a thousand lives before he dies.”
              </p>
              <div className="sheet-footer">
                <span className="sheet-page">04</span>
                <span>Essays · Practice</span>
              </div>
            </div>
          </div>

          <div className="floating-card saved-card">
            <span className="float-check">
              <CheckIcon size={14} />
            </span>
            <div>
              <strong>Saved locally</strong>
              <span>Private, always</span>
            </div>
          </div>

          <div className="floating-card resume-card">
            <div className="resume-ring">
              <span>42%</span>
            </div>
            <div>
              <span className="float-label">Right where you left off</span>
              <strong>Page 5 of 12</strong>
            </div>
          </div>
        </div>
      </div>

      <p className="empty-footnote">
        <span className="footnote-dot" aria-hidden="true" />
        Everything happens in your browser. Your files never leave your device.
      </p>
    </section>
  );
}
