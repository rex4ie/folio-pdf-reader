import { docTone, formatBytes, pdfTitle } from '../lib/format';
import type { LibraryDoc, ReadingPosition } from '../lib/types';
import {
  BookOpenIcon,
  ChevronDownIcon,
  FileTextIcon,
  GearIcon,
  LogoMark,
  PlusIcon,
  ShieldCheckIcon,
  TrashIcon,
  XIcon,
} from './Icons';

interface SidebarProps {
  docs: LibraryDoc[];
  activeId: string | null;
  openingId: string | null;
  openBusy: boolean;
  positions: Record<string, ReadingPosition>;
  shortcut: string;
  onOpenFile: () => void;
  onOpenDoc: (id: string) => void;
  onRequestRemove: (doc: LibraryDoc) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}

interface DocStatus {
  pageLabel: string;
  percentLabel: string;
  width: number;
  finished: boolean;
}

function getDocStatus(
  doc: LibraryDoc,
  position: ReadingPosition | undefined,
  opening: boolean,
): DocStatus {
  if (opening) {
    return { pageLabel: 'Opening…', percentLabel: '', width: 0, finished: false };
  }
  if (!position) {
    return { pageLabel: 'Not opened yet', percentLabel: '', width: 0, finished: false };
  }

  const progress = Math.min(1, Math.max(0, position.progress));
  const percent = Math.round(progress * 100);
  const finished = percent >= 99 && doc.pageCount > 0;
  if (finished) {
    return { pageLabel: 'Finished', percentLabel: '100%', width: 100, finished: true };
  }

  const page = Math.max(1, position.page + 1);
  const pageLabel =
    doc.pageCount > 0
      ? `Page ${Math.min(page, doc.pageCount)} of ${doc.pageCount}`
      : `Page ${page}`;

  return {
    pageLabel,
    percentLabel: percent > 0 ? `${percent}%` : '',
    width: percent,
    finished: false,
  };
}

export function Sidebar({
  docs,
  activeId,
  openingId,
  openBusy,
  positions,
  shortcut,
  onOpenFile,
  onOpenDoc,
  onRequestRemove,
  onOpenSettings,
  onClose,
}: SidebarProps) {
  const busy = openBusy || openingId !== null;

  return (
    <aside className="sidebar" aria-label="Library">
      <div className="sidebar-head">
        <div className="brand">
          <LogoMark size={40} />
          <div className="brand-text">
            <div className="brand-name">
              folio<span>.</span>
            </div>
            <div className="brand-tag">Your reading room</div>
          </div>
        </div>
        <button type="button" className="sidebar-close" onClick={onClose} aria-label="Close library">
          <XIcon size={18} />
        </button>
      </div>

      <button
        type="button"
        className={`sidebar-open-button${openBusy ? ' is-busy' : ''}`}
        onClick={onOpenFile}
        disabled={openBusy}
      >
        <span className="sidebar-open-icon" aria-hidden="true">
          {openBusy ? <span className="mini-spinner" /> : <PlusIcon size={20} />}
        </span>
        <span className="sidebar-open-text">
          <strong>{openBusy ? 'Opening…' : 'Open PDF'}</strong>
          <small>Choose a file from your device</small>
        </span>
        <kbd>{shortcut}</kbd>
      </button>

      <div className="library-head">
        <span className="library-head-title">Library</span>
        {docs.length > 0 && <span className="library-count">{docs.length}</span>}
      </div>

      <div className="library-list">
        {docs.length === 0 ? (
          <div className="library-empty">
            <span className="library-empty-icon" aria-hidden="true">
              <BookOpenIcon size={20} />
            </span>
            <strong>Nothing here yet</strong>
            <p>Open a PDF and it will be kept here, ready for your next visit.</p>
          </div>
        ) : (
          <ul className="doc-list">
            {docs.map((doc) => {
              const isActive = doc.id === activeId;
              const isOpening = doc.id === openingId;
              const position = positions[doc.id];
              const status = getDocStatus(doc, position, isOpening);
              const tone = docTone(doc.id);
              const title = pdfTitle(doc.name);

              return (
                <li
                  key={doc.id}
                  className={[
                    'doc-item',
                    isActive ? 'is-active' : '',
                    isOpening ? 'is-opening' : '',
                    status.finished ? 'is-finished' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <button
                    type="button"
                    className="doc-main"
                    onClick={() => onOpenDoc(doc.id)}
                    disabled={busy && !isActive}
                    aria-current={isActive ? 'page' : undefined}
                    title={doc.name}
                  >
                    <span className={`doc-tile tone-${tone}`} aria-hidden="true">
                      <FileTextIcon size={21} />
                      {isOpening && <span className="doc-tile-spinner mini-spinner" />}
                    </span>
                    <span className="doc-body">
                      <span className="doc-name">{title}</span>
                      <span className="doc-meta">
                        {doc.pageCount > 0
                          ? `${doc.pageCount} ${doc.pageCount === 1 ? 'page' : 'pages'}`
                          : 'PDF document'}
                        <span aria-hidden="true"> · </span>
                        {formatBytes(doc.size)}
                      </span>
                      <span className="doc-progress">
                        <span className="doc-progress-track" aria-hidden="true">
                          <span
                            className="doc-progress-fill"
                            style={{ width: `${status.width}%` }}
                          />
                        </span>
                        <span className="doc-progress-labels">
                          <span>{status.pageLabel}</span>
                          {status.percentLabel && <span>{status.percentLabel}</span>}
                        </span>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="doc-remove"
                    onClick={() => onRequestRemove(doc)}
                    aria-label={`Remove ${title} from library`}
                    title="Remove from library"
                  >
                    <TrashIcon size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="sidebar-bottom">
        <button type="button" className="sidebar-settings" onClick={onOpenSettings}>
          <span className="sidebar-settings-icon" aria-hidden="true">
            <GearIcon size={18} />
          </span>
          <span className="sidebar-settings-text">
            <strong>Settings</strong>
            <small>OpenRouter lookup &amp; Telegram</small>
          </span>
          <ChevronDownIcon size={15} className="sidebar-settings-chevron" />
        </button>

        <footer className="sidebar-foot">
          <span className="sidebar-foot-icon" aria-hidden="true">
            <ShieldCheckIcon size={18} />
          </span>
          <p>
            <strong>Private by design</strong>
            <span>PDFs are cached in this browser. Nothing is ever uploaded.</span>
          </p>
        </footer>
      </div>
    </aside>
  );
}
