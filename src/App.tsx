import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { EmptyState } from './components/EmptyState';
import {
  AlertIcon,
  CheckIcon,
  FileTextIcon,
  InfoIcon,
  LogoMark,
  TrashIcon,
  UploadIcon,
  XIcon,
} from './components/Icons';
import { Reader } from './components/Reader';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import {
  cacheDocument,
  deleteCachedDocument,
  deleteOcrForDocument,
  getCachedDocument,
  listCachedIds,
} from './lib/db';
import { fingerprintPdf, looksLikePdf } from './lib/file';
import { pdfTitle, shortcutLabel } from './lib/format';
import {
  loadLibrary,
  loadPositions,
  loadPrefs,
  loadSettings,
  removePosition,
  saveLibrary,
  saveSettings,
  sortLibrary,
  updatePrefs,
} from './lib/storage';
import type {
  ActiveSource,
  AppSettings,
  LibraryDoc,
  ReadingPosition,
  SettingsSection,
  TelegramLink,
  ToastItem,
  ToastTone,
} from './lib/types';

const DESKTOP_QUERY = '(min-width: 901px)';
const TOAST_LIFETIME_MS = 5200;

function isDesktopViewport(): boolean {
  return window.matchMedia(DESKTOP_QUERY).matches;
}

function toastIcon(tone: ToastTone) {
  if (tone === 'error') return <AlertIcon size={17} />;
  if (tone === 'success') return <CheckIcon size={17} />;
  return <InfoIcon size={17} />;
}

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [booting, setBooting] = useState(true);

  const [library, setLibrary] = useState<LibraryDoc[]>([]);
  const [positions, setPositions] = useState<Record<string, ReadingPosition>>({});
  const [active, setActive] = useState<ActiveSource | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => isDesktopViewport());
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openBusy, setOpenBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<LibraryDoc | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('openrouter');

  const inputRef = useRef<HTMLInputElement>(null);
  const fileBusyRef = useRef(false);
  const tokenRef = useRef(0);
  const toastSeqRef = useRef(0);

  const shortcut = useMemo(shortcutLabel, []);

  /* --------------------------------- toasts -------------------------------- */

  const dismissToast = useCallback((id: number) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const addToast = useCallback((message: string, tone: ToastTone = 'info') => {
    toastSeqRef.current += 1;
    const id = toastSeqRef.current;
    setToasts((previous) => [...previous.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((toast) => toast.id !== id));
    }, TOAST_LIFETIME_MS);
  }, []);

  /* ------------------------------- first boot ------------------------------ */

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const storedLibrary = loadLibrary();
      const storedPositions = loadPositions();
      const prefs = loadPrefs();

      let usableLibrary = storedLibrary;
      try {
        const cachedIds = await listCachedIds();
        usableLibrary = storedLibrary.filter((doc) => cachedIds.has(doc.id));
        if (usableLibrary.length !== storedLibrary.length) saveLibrary(usableLibrary);
      } catch (error) {
        // Without IndexedDB we can still show the library and let an explicit
        // open surface a useful error message.
        console.warn('[folio] Local PDF cache unavailable during startup', error);
      }

      if (cancelled) return;

      let resumed: ActiveSource | null = null;
      const target = prefs.lastActiveId
        ? usableLibrary.find((doc) => doc.id === prefs.lastActiveId)
        : undefined;

      if (target) {
        try {
          const record = await getCachedDocument(target.id);
          if (record?.blob) {
            const bytes = await record.blob.arrayBuffer();
            if (!cancelled) {
              tokenRef.current += 1;
              resumed = { doc: target, bytes, cached: true, token: tokenRef.current };
            }
          }
        } catch (error) {
          console.warn('[folio] Could not resume the last document', error);
        }
      }

      if (cancelled) return;

      setPositions(storedPositions);
      setLibrary(usableLibrary);
      if (resumed) setActive(resumed);
      setHydrated(true);
      setBooting(false);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Persist the small library index in localStorage whenever it changes.
  useEffect(() => {
    if (!hydrated) return;
    saveLibrary(library);
  }, [hydrated, library]);

  // Remember which document to resume next time.
  useEffect(() => {
    if (!hydrated) return;
    updatePrefs({ lastActiveId: active?.doc.id ?? null });
  }, [hydrated, active?.doc.id]);

  // Persist API keys and the Telegram link in localStorage.
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  /* -------------------------------- settings ------------------------------- */

  const handleOpenSettings = useCallback((section: SettingsSection) => {
    setSettingsSection(section);
    setSettingsOpen(true);
    if (!isDesktopViewport()) setSidebarOpen(false);
  }, []);

  const handleCloseSettings = useCallback(() => setSettingsOpen(false), []);

  const handleOpenRouterKeyChange = useCallback((key: string) => {
    setSettings((previous) => ({ ...previous, openrouterKey: key }));
  }, []);

  const handleLookupModelChange = useCallback((lookupModel: AppSettings['lookupModel']) => {
    setSettings((previous) => ({ ...previous, lookupModel }));
  }, []);

  const handleTelegramChange = useCallback((link: TelegramLink) => {
    setSettings((previous) => ({ ...previous, telegram: link }));
  }, []);

  /* ---------------------------- responsive drawer -------------------------- */

  useEffect(() => {
    const query = window.matchMedia(DESKTOP_QUERY);
    const handleChange = (event: MediaQueryListEvent) => setSidebarOpen(event.matches);
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  const handleToggleSidebar = useCallback(() => setSidebarOpen((open) => !open), []);
  const handleCloseSidebar = useCallback(() => setSidebarOpen(false), []);

  /* ------------------------------- opening files --------------------------- */

  const handleOpenDoc = useCallback(
    async (id: string) => {
      if (fileBusyRef.current) return;

      if (active?.doc.id === id) {
        if (!isDesktopViewport()) setSidebarOpen(false);
        return;
      }

      const meta = library.find((doc) => doc.id === id);
      if (!meta) return;

      fileBusyRef.current = true;
      setOpeningId(id);
      if (!isDesktopViewport()) setSidebarOpen(false);

      try {
        const record = await getCachedDocument(id);
        if (!record?.blob) {
          setLibrary((previous) => previous.filter((doc) => doc.id !== id));
          removePosition(id);
          setPositions((previous) => {
            if (!(id in previous)) return previous;
            const next = { ...previous };
            delete next[id];
            return next;
          });
          addToast(
            `“${pdfTitle(meta.name)}” is no longer in the local cache. Open the file again to add it back.`,
            'error',
          );
          return;
        }

        const bytes = await record.blob.arrayBuffer();
        const now = Date.now();
        const updated: LibraryDoc = {
          ...meta,
          name: record.name || meta.name,
          size: record.size || meta.size,
          lastOpenedAt: now,
        };

        tokenRef.current += 1;
        setLibrary((previous) =>
          sortLibrary([updated, ...previous.filter((doc) => doc.id !== id)]),
        );
        setActive({ doc: updated, bytes, cached: true, token: tokenRef.current });
      } catch (error) {
        console.error('[folio] Could not open the cached PDF', error);
        addToast(
          'That PDF couldn’t be read from the local cache. Try opening the file from your device again.',
          'error',
        );
      } finally {
        fileBusyRef.current = false;
        setOpeningId(null);
      }
    },
    [active?.doc.id, addToast, library],
  );

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0 || fileBusyRef.current) return;

      fileBusyRef.current = true;
      setOpenBusy(true);

      if (files.length > 1) {
        addToast('Opening the first PDF. One document at a time for now.', 'info');
      }

      const file = files[0];

      try {
        const bytes = await file.arrayBuffer();
        if (!looksLikePdf(bytes)) {
          addToast(`“${file.name}” doesn’t look like a PDF. Choose a .pdf file.`, 'error');
          return;
        }

        const id = await fingerprintPdf(bytes);
        const now = Date.now();
        const existing = library.find((doc) => doc.id === id);

        const doc: LibraryDoc = {
          id,
          name: file.name,
          size: file.size,
          pageCount: existing?.pageCount ?? 0,
          addedAt: existing?.addedAt ?? now,
          lastOpenedAt: now,
        };

        let cached = true;
        try {
          await cacheDocument({
            id,
            blob: new Blob([bytes], { type: 'application/pdf' }),
            name: file.name,
            size: file.size,
            cachedAt: now,
          });
        } catch (error) {
          cached = false;
          console.warn('[folio] Could not cache the PDF in IndexedDB', error);
        }

        const savedToLibrary = cached || Boolean(existing);
        if (savedToLibrary) {
          setLibrary((previous) =>
            sortLibrary([doc, ...previous.filter((item) => item.id !== id)]),
          );
        }
        if (!cached) {
          addToast(
            savedToLibrary
              ? 'The cache couldn’t be refreshed, so the previously saved copy will be used next time.'
              : 'This PDF couldn’t be cached, so it will only be available for this session.',
            'error',
          );
        }

        tokenRef.current += 1;
        setActive({ doc, bytes, cached: savedToLibrary, token: tokenRef.current });

        if (!isDesktopViewport()) setSidebarOpen(false);
      } catch (error) {
        console.error('[folio] Could not read the selected file', error);
        addToast('That file couldn’t be read from your device. Please try again.', 'error');
      } finally {
        fileBusyRef.current = false;
        setOpenBusy(false);
      }
    },
    [addToast, library],
  );

  const handleOpenFile = useCallback(() => {
    if (fileBusyRef.current) return;
    inputRef.current?.click();
  }, []);

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.currentTarget.files ? Array.from(event.currentTarget.files) : [];
    event.currentTarget.value = '';
    if (files.length > 0) void handleFiles(files);
  };

  /* ------------------------------ reader callbacks ------------------------- */

  const handleLoaded = useCallback((id: string, pageCount: number) => {
    setLibrary((previous) => {
      let changed = false;
      const next = previous.map((doc) => {
        if (doc.id !== id || doc.pageCount === pageCount) return doc;
        changed = true;
        return { ...doc, pageCount };
      });
      return changed ? next : previous;
    });
    setActive((previous) =>
      previous && previous.doc.id === id && previous.doc.pageCount !== pageCount
        ? { ...previous, doc: { ...previous.doc, pageCount } }
        : previous,
    );
  }, []);

  const handleLoadFailed = useCallback(
    (id: string, message: string) => {
      addToast(message, 'error');

      const target = library.find((doc) => doc.id === id);
      if (!target || target.pageCount > 0) return;

      // A newly cached file that cannot be parsed is not useful in the library.
      setLibrary((previous) =>
        previous.filter((doc) => !(doc.id === id && doc.pageCount === 0)),
      );
      removePosition(id);
      setPositions((previous) => {
        if (!(id in previous)) return previous;
        const next = { ...previous };
        delete next[id];
        return next;
      });
      void deleteCachedDocument(id).catch(() => undefined);
      void deleteOcrForDocument(id).catch(() => undefined);
    },
    [addToast, library],
  );

  const handleDismissReader = useCallback(() => {
    setActive(null);
    if (!isDesktopViewport()) setSidebarOpen(true);
  }, []);

  const handlePositionChange = useCallback((id: string, position: ReadingPosition) => {
    setPositions((previous) => ({ ...previous, [id]: position }));
  }, []);

  /* ------------------------------- removing docs --------------------------- */

  const handleConfirmRemove = useCallback(async () => {
    const doc = confirmRemove;
    if (!doc) return;
    setConfirmRemove(null);

    try {
      await deleteCachedDocument(doc.id);
    } catch (error) {
      console.warn('[folio] Could not delete the cached binary', error);
    }
    void deleteOcrForDocument(doc.id).catch(() => undefined);

    setLibrary((previous) => previous.filter((item) => item.id !== doc.id));
    removePosition(doc.id);
    setPositions((previous) => {
      if (!(doc.id in previous)) return previous;
      const next = { ...previous };
      delete next[doc.id];
      return next;
    });
    if (active?.doc.id === doc.id) setActive(null);
    addToast(`“${pdfTitle(doc.name)}” was removed from your library.`, 'success');
  }, [active?.doc.id, addToast, confirmRemove]);

  /* ----------------------------- global listeners -------------------------- */

  // Ctrl/Cmd + O opens the file picker from anywhere in the app.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'o') return;
      if (confirmRemove || settingsOpen) return;
      event.preventDefault();
      if (!fileBusyRef.current) inputRef.current?.click();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmRemove, settingsOpen]);

  // Escape closes the confirmation dialog first, then Settings, then the mobile drawer.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (confirmRemove) {
        setConfirmRemove(null);
      } else if (settingsOpen) {
        setSettingsOpen(false);
      } else if (!isDesktopViewport() && sidebarOpen) {
        setSidebarOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmRemove, settingsOpen, sidebarOpen]);

  // Drag a PDF anywhere onto the window to open it.
  useEffect(() => {
    let depth = 0;

    const carriesFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const handleDragEnter = (event: DragEvent) => {
      if (settingsOpen || !carriesFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDragging(true);
    };

    const handleDragOver = (event: DragEvent) => {
      if (settingsOpen || !carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };

    const handleDragLeave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };

    const handleDrop = (event: DragEvent) => {
      if (settingsOpen || !carriesFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
      if (files.length > 0) void handleFiles(files);
    };

    const handleBlur = () => {
      depth = 0;
      setDragging(false);
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    window.addEventListener('blur', handleBlur);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
      window.removeEventListener('blur', handleBlur);
    };
  }, [handleFiles, settingsOpen]);

  // Dropping a file while Settings is open should not leave a stuck overlay.
  useEffect(() => {
    if (settingsOpen) setDragging(false);
  }, [settingsOpen]);

  /* ---------------------------------- render ------------------------------- */

  return (
    <div className={`app${sidebarOpen ? ' sidebar-open' : ''}`}>
      <Sidebar
        docs={library}
        activeId={active?.doc.id ?? null}
        openingId={openingId}
        openBusy={openBusy}
        positions={positions}
        shortcut={shortcut}
        onOpenFile={handleOpenFile}
        onOpenDoc={(id) => void handleOpenDoc(id)}
        onRequestRemove={setConfirmRemove}
        onOpenSettings={() => handleOpenSettings('openrouter')}
        onClose={handleCloseSidebar}
      />

      <button
        type="button"
        className="sidebar-scrim"
        aria-label="Close library"
        onClick={handleCloseSidebar}
        tabIndex={sidebarOpen ? 0 : -1}
      />

      <main className="main">
        {booting ? (
          <div className="boot-screen" role="status" aria-live="polite">
            <LogoMark size={46} />
            <span className="boot-spinner" aria-hidden="true" />
            <p>Opening your reading room…</p>
          </div>
        ) : active ? (
          <Reader
            key={`${active.doc.id}-${active.token}`}
            source={active}
            initialPosition={positions[active.doc.id] ?? null}
            sidebarOpen={sidebarOpen}
            shortcut={shortcut}
            openBusy={openBusy}
            settings={settings}
            modalOpen={settingsOpen}
            onToggleSidebar={handleToggleSidebar}
            onOpenFile={handleOpenFile}
            onOpenSettings={handleOpenSettings}
            onLoaded={handleLoaded}
            onLoadFailed={handleLoadFailed}
            onDismiss={handleDismissReader}
            onPositionChange={handlePositionChange}
          />
        ) : (
          <EmptyState
            shortcut={shortcut}
            sidebarOpen={sidebarOpen}
            libraryCount={library.length}
            openBusy={openBusy}
            onOpenFile={handleOpenFile}
            onToggleSidebar={handleToggleSidebar}
          />
        )}
      </main>

      <input
        ref={inputRef}
        className="visually-hidden"
        type="file"
        accept="application/pdf,.pdf"
        tabIndex={-1}
        aria-label="Choose a PDF file"
        onChange={handleInputChange}
      />

      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <span className="drop-icon">
              <UploadIcon size={34} />
            </span>
            <h2>Drop your PDF here</h2>
            <p>Release to open it and tuck it into your library.</p>
            <span className="drop-file-chip">
              <FileTextIcon size={15} />
              PDF files only
            </span>
          </div>
        </div>
      )}

      {confirmRemove && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmRemove(null);
          }}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="remove-title"
            aria-describedby="remove-desc"
          >
            <span className="modal-icon" aria-hidden="true">
              <TrashIcon size={22} />
            </span>
            <h2 id="remove-title">Remove this PDF?</h2>
            <p id="remove-desc">
              <strong>{pdfTitle(confirmRemove.name)}</strong> will be removed from your library,
              along with its cached copy and reading position. The original file on your device
              won’t be touched.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() => setConfirmRemove(null)}
                autoFocus
              >
                Keep it
              </button>
              <button
                type="button"
                className="button-danger"
                onClick={() => void handleConfirmRemove()}
              >
                <TrashIcon size={16} />
                Remove PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          initialSection={settingsSection}
          onOpenRouterKeyChange={handleOpenRouterKeyChange}
          onLookupModelChange={handleLookupModelChange}
          onTelegramChange={handleTelegramChange}
          onClose={handleCloseSettings}
        />
      )}

      <div className="toast-region">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`toast toast-${toast.tone}`}
            role={toast.tone === 'error' ? 'alert' : 'status'}
          >
            <span className="toast-icon" aria-hidden="true">
              {toastIcon(toast.tone)}
            </span>
            <p>{toast.message}</p>
            <button
              type="button"
              className="toast-dismiss"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
            >
              <XIcon size={15} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
