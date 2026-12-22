import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { FILTER_OPTIONS, getFilterOption } from '../lib/filters';
import { formatBytes, formatZoom, pdfTitle } from '../lib/format';
import { createLoadingTask, loadPdfJs, type PdfJsModule } from '../lib/pdf';
import { getPosition, loadPrefs, savePosition, updatePrefs } from '../lib/storage';
import type {
  ActiveSource,
  AppSettings,
  PageSize,
  ReadingAnchor,
  ReadingFilter,
  ReadingPosition,
  SettingsSection,
  ZoomMode,
} from '../lib/types';
import {
  AlertIcon,
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  FitWidthIcon,
  FolderOpenIcon,
  GearIcon,
  LockIcon,
  MinusIcon,
  PaletteIcon,
  PanelLeftIcon,
  PlusIcon,
  ScanTextIcon,
} from './Icons';
import { LookupLayer } from './LookupLayer';
import { PdfPage } from './PdfPage';

interface ReaderProps {
  source: ActiveSource;
  initialPosition: ReadingPosition | null;
  sidebarOpen: boolean;
  shortcut: string;
  openBusy: boolean;
  settings: AppSettings;
  /** True while the settings modal is open, so reader shortcuts stay quiet. */
  modalOpen: boolean;
  onToggleSidebar: () => void;
  onOpenFile: () => void;
  onOpenSettings: (section: SettingsSection) => void;
  onLoaded: (id: string, pageCount: number) => void;
  onLoadFailed: (id: string, message: string) => void;
  onDismiss: () => void;
  onPositionChange: (id: string, position: ReadingPosition) => void;
}

interface LoadedDocument {
  pdfjs: PdfJsModule;
  doc: PDFDocumentProxy;
  pages: PageSize[];
}

interface PageLayout {
  index: number;
  top: number;
  height: number;
  width: number;
}

interface PasswordRequest {
  submit: (password: string) => void;
  incorrect: boolean;
}

type LoadPhase = 'loading' | 'ready' | 'error';

/** Must match the gap/padding values used by the pages container. */
const PAGE_GAP = 38;
const PAGE_TOP_PADDING = 30;
const PAGE_BOTTOM_PADDING = 64;
/** The reading anchor sits 28% down the viewport. */
const ANCHOR_RATIO = 0.28;
/** How often the sidebar is refreshed with a new reading position while scrolling. */
const NOTIFY_DELAY_MS = 350;
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeAnchor(anchor: ReadingAnchor, pageCount: number): ReadingAnchor {
  if (pageCount <= 0) return { page: 0, offset: 0 };
  const page = Number.isFinite(anchor.page) ? Math.trunc(anchor.page) : 0;
  const offset = Number.isFinite(anchor.offset) ? anchor.offset : 0;
  return {
    page: clamp(page, 0, pageCount - 1),
    offset: clamp(offset, 0, 1),
  };
}

/** Translate the current scroll offset into a zoom-independent reading anchor. */
function findAnchor(layout: PageLayout[], scroller: HTMLDivElement): ReadingAnchor {
  if (layout.length === 0) return { page: 0, offset: 0 };

  const anchorY = scroller.scrollTop + scroller.clientHeight * ANCHOR_RATIO;
  const first = layout[0];
  if (anchorY <= first.top) return { page: first.index, offset: 0 };

  for (const page of layout) {
    if (anchorY < page.top) return { page: page.index, offset: 0 };
    const bottom = page.top + page.height;
    if (anchorY <= bottom) {
      return {
        page: page.index,
        offset: clamp((anchorY - page.top) / page.height, 0, 1),
      };
    }
  }

  const last = layout[layout.length - 1];
  return { page: last.index, offset: 1 };
}

/** Convert a reading anchor back into a scroll offset for the current layout. */
function scrollTopForAnchor(layout: PageLayout[], anchor: ReadingAnchor, viewportHeight: number): number {
  const normalized = normalizeAnchor(anchor, layout.length);
  const page = layout[normalized.page];
  if (!page) return 0;
  return Math.max(0, page.top + normalized.offset * page.height - viewportHeight * ANCHOR_RATIO);
}

function progressFromScroll(scroller: HTMLDivElement): number {
  const maxScroll = scroller.scrollHeight - scroller.clientHeight;
  if (maxScroll <= 0) return 1;
  return clamp(scroller.scrollTop / maxScroll, 0, 1);
}

function toPosition(anchor: ReadingAnchor, scroller: HTMLDivElement): ReadingPosition {
  return {
    page: anchor.page,
    offset: Math.round(anchor.offset * 10000) / 10000,
    progress: Math.round(progressFromScroll(scroller) * 10000) / 10000,
    updatedAt: Date.now(),
  };
}

function describePdfError(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  switch (name) {
    case 'InvalidPDFException':
      return 'This file looks damaged, or it isn’t a valid PDF.';
    case 'MissingPDFException':
      return 'The PDF data couldn’t be found in the cached file.';
    case 'UnexpectedResponseException':
      return 'The PDF data couldn’t be read.';
    case 'PasswordException':
      return 'This PDF is password protected.';
    default:
      return 'Something went wrong while opening this PDF. Try opening the file again.';
  }
}

async function readPageSizes(doc: PDFDocumentProxy): Promise<PageSize[]> {
  const count = doc.numPages;
  const sizes = new Array<PageSize>(count);
  let cursor = 0;

  const worker = async () => {
    while (cursor < count) {
      const index = cursor;
      cursor += 1;
      const page = await doc.getPage(index + 1);
      const viewport = page.getViewport({ scale: 1 });
      sizes[index] = { width: viewport.width, height: viewport.height };
      page.cleanup();
    }
  };

  await Promise.all(Array.from({ length: Math.min(6, count) }, () => worker()));
  return sizes;
}

export function Reader({
  source,
  initialPosition,
  sidebarOpen,
  shortcut,
  openBusy,
  settings,
  modalOpen,
  onToggleSidebar,
  onOpenFile,
  onOpenSettings,
  onLoaded,
  onLoadFailed,
  onDismiss,
  onPositionChange,
}: ReaderProps) {
  const docId = source.doc.id;
  const [phase, setPhase] = useState<LoadPhase>('loading');
  const [loaded, setLoaded] = useState<LoadedDocument | null>(null);
  const [errorText, setErrorText] = useState('');
  const [loadPercent, setLoadPercent] = useState<number | null>(null);
  const [passwordRequest, setPasswordRequest] = useState<PasswordRequest | null>(null);
  const [passwordInput, setPasswordInput] = useState('');

  const scrollerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const filterWrapRef = useRef<HTMLDivElement>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const filterPopoverRef = useRef<HTMLDivElement>(null);
  const [filterPopoverPos, setFilterPopoverPos] = useState<{ top: number; right: number } | null>(
    null,
  );

  const onLoadedRef = useRef(onLoaded);
  const onLoadFailedRef = useRef(onLoadFailed);
  const onPositionChangeRef = useRef(onPositionChange);
  onLoadedRef.current = onLoaded;
  onLoadFailedRef.current = onLoadFailed;
  onPositionChangeRef.current = onPositionChange;

  /* ---------------------------- document load ---------------------------- */

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;

    setPhase('loading');
    setLoaded(null);
    setErrorText('');
    setLoadPercent(null);
    setPasswordRequest(null);
    setPasswordInput('');

    (async () => {
      try {
        const pdfjs = await loadPdfJs();
        if (cancelled) return;

        task = createLoadingTask(pdfjs, source.bytes);
        const activeTask = task;

        activeTask.onProgress = ({ loaded: loadedBytes, total }: { loaded: number; total: number }) => {
          if (cancelled) return;
          setLoadPercent(total > 0 ? clamp(loadedBytes / total, 0, 1) : null);
        };

        activeTask.onPassword = (updatePassword: (password: string) => void, reason: number) => {
          if (cancelled) return;
          const incorrect = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
          setPasswordInput('');
          setPasswordRequest({
            incorrect,
            submit: (password: string) => {
              if (cancelled) return;
              setPasswordRequest(null);
              updatePassword(password);
            },
          });
        };

        const doc = (await activeTask.promise) as PDFDocumentProxy;
        if (cancelled) return;

        const pages = await readPageSizes(doc);
        if (cancelled) return;

        setLoaded({ pdfjs, doc, pages });
        setPhase('ready');
        onLoadedRef.current(docId, doc.numPages);
      } catch (error) {
        if (cancelled) return;
        // While a password is pending, PDF.js keeps the task alive and onPassword
        // owns the UI. Any rejection here is a genuine open failure.
        const message = describePdfError(error);
        setErrorText(message);
        setPhase('error');
        onLoadFailedRef.current(docId, message);
      }
    })();

    return () => {
      cancelled = true;
      if (task) {
        void task.destroy().catch(() => undefined);
      }
    };
    // The reader is remounted for every open via source.token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, source.token]);

  useEffect(() => {
    if (!passwordRequest) return;
    const input = passwordInputRef.current;
    if (!input) return;
    input.focus();
    if (passwordRequest.incorrect) input.select();
  }, [passwordRequest]);

  const handlePasswordSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!passwordRequest || passwordInput.length === 0) return;
    const submit = passwordRequest.submit;
    submit(passwordInput);
    setPasswordInput('');
  };

  /* ------------------------------- zoom state ----------------------------- */

  const [initialPrefs] = useState(loadPrefs);
  const [zoomMode, setZoomMode] = useState<ZoomMode>(initialPrefs.zoomMode);
  const [customZoom, setCustomZoom] = useState<number>(initialPrefs.customZoom);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [filter, setFilter] = useState<ReadingFilter>(initialPrefs.filter);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [ocrEnabled, setOcrEnabled] = useState(initialPrefs.ocrEnabled);

  const maxPageWidth = useMemo(() => {
    if (!loaded) return 0;
    return loaded.pages.reduce((max, page) => Math.max(max, page.width), 0);
  }, [loaded]);

  const fitInset = viewportWidth < 640 ? 30 : 76;
  const fitZoom =
    viewportWidth > 0 && maxPageWidth > 0
      ? clamp((viewportWidth - fitInset) / maxPageWidth, 0.25, 3)
      : 1;
  const effectiveZoom = zoomMode === 'fit' ? fitZoom : customZoom;

  const layout = useMemo<PageLayout[]>(() => {
    if (!loaded) return [];
    let top = PAGE_TOP_PADDING;
    return loaded.pages.map((page, index) => {
      const height = page.height * effectiveZoom;
      const width = page.width * effectiveZoom;
      const entry: PageLayout = { index, top, height, width };
      top += height + PAGE_GAP;
      return entry;
    });
  }, [loaded, effectiveZoom]);

  /* ------------------------- anchors, scroll & saving --------------------- */

  const [currentPage, setCurrentPage] = useState(initialPosition?.page ?? 0);
  const [progress, setProgress] = useState(initialPosition?.progress ?? 0);

  const layoutRef = useRef<PageLayout[]>(layout);
  const zoomModeRef = useRef<ZoomMode>(zoomMode);
  const restoredRef = useRef(false);
  const pendingAnchorRef = useRef<ReadingAnchor | null>(null);
  const initialPositionRef = useRef(initialPosition);
  const viewportWidthRef = useRef(0);
  const pendingNotifyRef = useRef<ReadingPosition | null>(null);
  const notifyTimerRef = useRef<number | null>(null);
  const scrollFrameRef = useRef<number | null>(null);

  layoutRef.current = layout;
  zoomModeRef.current = zoomMode;

  /** Throttle sidebar refresh; localStorage itself is written on every scroll frame. */
  const scheduleNotify = (position: ReadingPosition) => {
    pendingNotifyRef.current = position;
    if (notifyTimerRef.current !== null) return;
    notifyTimerRef.current = window.setTimeout(() => {
      notifyTimerRef.current = null;
      const pending = pendingNotifyRef.current;
      pendingNotifyRef.current = null;
      if (pending) onPositionChangeRef.current(docId, pending);
    }, NOTIFY_DELAY_MS);
  };

  const handleScroll = () => {
    if (!restoredRef.current || scrollFrameRef.current !== null) return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      const scroller = scrollerRef.current;
      const currentLayout = layoutRef.current;
      if (!scroller || currentLayout.length === 0) return;

      const anchor = findAnchor(currentLayout, scroller);
      const position = toPosition(anchor, scroller);
      // Persist immediately (at most once per frame) so closing the tab or
      // switching documents never loses the reader's place.
      savePosition(docId, position);
      setCurrentPage(anchor.page);
      setProgress(position.progress);
      scheduleNotify(position);
    });
  };

  // Keep `zoomMode` readable from the ResizeObserver without re-subscribing.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const applyWidth = (rawWidth: number) => {
      const width = Math.round(rawWidth * 100) / 100;
      if (Math.abs(width - viewportWidthRef.current) < 0.5) return;
      const hadWidth = viewportWidthRef.current > 0;
      viewportWidthRef.current = width;

      if (
        hadWidth &&
        zoomModeRef.current === 'fit' &&
        restoredRef.current &&
        layoutRef.current.length > 0
      ) {
        pendingAnchorRef.current = findAnchor(layoutRef.current, scroller);
      }
      setViewportWidth(width);
    };

    applyWidth(scroller.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) applyWidth(entry.contentRect.width);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  // Restore the saved anchor once the real layout exists, and keep the same
  // reading point when zoom or available width changes.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!loaded || phase !== 'ready' || !scroller || viewportWidth <= 0 || layout.length === 0) {
      return;
    }

    if (!restoredRef.current) {
      // localStorage is written on every scroll frame, so it is always at least
      // as fresh as the positions map held by the parent component.
      const saved = getPosition(docId) ?? initialPositionRef.current;
      const wanted = normalizeAnchor(
        saved ? { page: saved.page, offset: saved.offset } : { page: 0, offset: 0 },
        layout.length,
      );
      scroller.scrollTop = scrollTopForAnchor(layout, wanted, scroller.clientHeight);
      restoredRef.current = true;
      pendingAnchorRef.current = null;

      const actual = findAnchor(layout, scroller);
      const position = toPosition(actual, scroller);
      savePosition(docId, position);
      setCurrentPage(actual.page);
      setProgress(position.progress);
      onPositionChangeRef.current(docId, position);
      return;
    }

    if (pendingAnchorRef.current) {
      const wanted = normalizeAnchor(pendingAnchorRef.current, layout.length);
      pendingAnchorRef.current = null;
      scroller.scrollTop = scrollTopForAnchor(layout, wanted, scroller.clientHeight);

      const actual = findAnchor(layout, scroller);
      const position = toPosition(actual, scroller);
      savePosition(docId, position);
      setCurrentPage(actual.page);
      setProgress(position.progress);
      scheduleNotify(position);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, loaded, phase, layout, viewportWidth]);

  // Cancel any pending UI timers when the reader closes or switches documents.
  useEffect(
    () => () => {
      if (notifyTimerRef.current !== null) {
        window.clearTimeout(notifyTimerRef.current);
        notifyTimerRef.current = null;
      }
      if (scrollFrameRef.current !== null) {
        window.cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = null;
      }
    },
    [],
  );

  /* ------------------------------ zoom actions ---------------------------- */

  const captureAnchor = (): ReadingAnchor => {
    const scroller = scrollerRef.current;
    if (!scroller || layoutRef.current.length === 0) return { page: 0, offset: 0 };
    return findAnchor(layoutRef.current, scroller);
  };

  const changeZoom = (mode: ZoomMode, nextZoom: number) => {
    if (mode === 'fit') {
      if (zoomMode === 'fit') return;
      pendingAnchorRef.current = captureAnchor();
      setZoomMode('fit');
      updatePrefs({ zoomMode: 'fit' });
      return;
    }

    const rounded = Math.round(clamp(nextZoom, 0.25, 4) * 100) / 100;
    if (zoomMode === 'custom' && Math.abs(customZoom - rounded) < 0.0001) return;
    pendingAnchorRef.current = captureAnchor();
    setZoomMode('custom');
    setCustomZoom(rounded);
    updatePrefs({ zoomMode: 'custom', customZoom: rounded });
  };

  const previousStep = [...ZOOM_STEPS].reverse().find((step) => step < effectiveZoom - 0.01) ?? null;
  const nextStep = ZOOM_STEPS.find((step) => step > effectiveZoom + 0.01) ?? null;

  const zoomIn = () => {
    if (nextStep !== null) changeZoom('custom', nextStep);
  };
  const zoomOut = () => {
    if (previousStep !== null) changeZoom('custom', previousStep);
  };

  /* ------------------------------ page filters ---------------------------- */

  const activeFilter = getFilterOption(filter);

  const changeFilter = (next: ReadingFilter) => {
    setFilter(next);
    setFilterMenuOpen(false);
    updatePrefs({ filter: next });
  };

  const toggleOcr = () => {
    const next = !ocrEnabled;
    setOcrEnabled(next);
    updatePrefs({ ocrEnabled: next });
  };

  // Close the settings modal state (e.g. after opening it from elsewhere) and
  // the filter popover whenever the modal opens.
  useEffect(() => {
    if (modalOpen) setFilterMenuOpen(false);
  }, [modalOpen]);

  // Dismiss the filter popover on an outside press or Escape.
  useEffect(() => {
    if (!filterMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const wrap = filterWrapRef.current;
      const popover = filterPopoverRef.current;
      if (event.target instanceof Node) {
        if (wrap?.contains(event.target) || popover?.contains(event.target)) return;
      }
      setFilterMenuOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setFilterMenuOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [filterMenuOpen]);

  // Anchor the portalled popover under its toolbar button on desktop; on
  // mobile it becomes a bottom sheet positioned entirely by CSS.
  useLayoutEffect(() => {
    if (!filterMenuOpen) {
      setFilterPopoverPos(null);
      return;
    }

    const update = () => {
      if (window.matchMedia('(max-width: 680px)').matches) {
        setFilterPopoverPos(null);
        return;
      }
      const button = filterButtonRef.current;
      if (!button) return;
      const rect = button.getBoundingClientRect();
      setFilterPopoverPos({
        top: Math.round(rect.bottom + 10),
        right: Math.round(Math.max(12, window.innerWidth - rect.right)),
      });
    };

    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [filterMenuOpen]);

  useEffect(() => {
    if (phase !== 'ready') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (modalOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomIn();
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        zoomOut();
      } else if (event.key === '0') {
        event.preventDefault();
        changeZoom('custom', 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, effectiveZoom, zoomMode, customZoom, modalOpen]);

  /* --------------------------------- render ------------------------------- */

  const pageCount = loaded?.pages.length ?? 0;
  const shownPage = pageCount > 0 ? Math.min(currentPage + 1, pageCount) : 1;
  const pagesStyle = {
    '--page-gap': `${PAGE_GAP}px`,
    '--page-top-padding': `${PAGE_TOP_PADDING}px`,
    '--page-bottom-padding': `${PAGE_BOTTOM_PADDING}px`,
  } as CSSProperties;

  return (
    <section className="reader" aria-label={`Reading ${pdfTitle(source.doc.name)}`}>
      <header className="reader-toolbar">
        <button
          type="button"
          className="icon-button toolbar-toggle"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Hide library' : 'Show library'}
          aria-expanded={sidebarOpen}
          title={sidebarOpen ? 'Hide library' : 'Show library'}
        >
          <PanelLeftIcon />
        </button>

        <div className="doc-info">
          <div className="doc-title" title={source.doc.name}>
            {pdfTitle(source.doc.name)}
          </div>
          <div className="doc-sub">
            <span className={`cache-pill${source.cached ? '' : ' is-warning'}`}>
              <span className="cache-dot" aria-hidden="true" />
              {source.cached ? 'Cached locally' : 'This session only'}
            </span>
            <span className="doc-sub-sep" aria-hidden="true">
              ·
            </span>
            <span>{formatBytes(source.doc.size)}</span>
            {pageCount > 0 && (
              <>
                <span className="doc-sub-sep doc-sub-optional" aria-hidden="true">
                  ·
                </span>
                <span className="doc-sub-optional">
                  {pageCount} {pageCount === 1 ? 'page' : 'pages'}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="toolbar-controls">
          <div className="page-pill" aria-label={`Page ${shownPage} of ${pageCount || '…'}`}>
            {phase === 'ready' && pageCount > 0 ? (
              <>
                <span className="page-pill-word">Page</span>
                <strong>{shownPage}</strong>
                <span className="page-pill-total">/ {pageCount}</span>
              </>
            ) : (
              <span className="page-pill-loading">Opening…</span>
            )}
          </div>

          <div className="zoom-group" role="group" aria-label="Zoom">
            <button
              type="button"
              className="zoom-button"
              onClick={zoomOut}
              disabled={previousStep === null || phase !== 'ready'}
              aria-label="Zoom out"
              title="Zoom out (−)"
            >
              <MinusIcon size={17} />
            </button>
            <button
              type="button"
              className="zoom-value"
              onClick={() => changeZoom('custom', 1)}
              disabled={phase !== 'ready'}
              aria-label={`Current zoom ${formatZoom(effectiveZoom)}. Reset to 100%`}
              title="Actual size (100%)"
            >
              {formatZoom(effectiveZoom)}
            </button>
            <button
              type="button"
              className="zoom-button"
              onClick={zoomIn}
              disabled={nextStep === null || phase !== 'ready'}
              aria-label="Zoom in"
              title="Zoom in (+)"
            >
              <PlusIcon size={17} />
            </button>
          </div>

          <button
            type="button"
            className={`fit-button${zoomMode === 'fit' ? ' is-active' : ''}`}
            onClick={() => changeZoom('fit', fitZoom)}
            aria-pressed={zoomMode === 'fit'}
            disabled={phase !== 'ready'}
            title="Fit page width"
          >
            <FitWidthIcon size={17} />
            <span className="fit-label">Fit width</span>
          </button>

          <span className="toolbar-divider" aria-hidden="true" />

          <div className="filter-wrap" ref={filterWrapRef}>
            <button
              ref={filterButtonRef}
              type="button"
              className={`filter-button${filter !== 'normal' ? ' is-active' : ''}`}
              onClick={() => setFilterMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={filterMenuOpen}
              aria-controls="page-filter-menu"
              title={`Page filter: ${activeFilter.label}`}
            >
              <PaletteIcon size={17} />
              <span className="filter-label">{activeFilter.label}</span>
              <ChevronDownIcon size={13} className="filter-caret" />
            </button>
          </div>

          <button
            type="button"
            className={`ocr-toggle${ocrEnabled ? ' is-active' : ''}`}
            onClick={toggleOcr}
            aria-pressed={ocrEnabled}
            aria-label="Local OCR for scanned pages"
            title={
              ocrEnabled
                ? 'Local OCR is on — scanned pages become selectable and can be looked up'
                : 'Turn on local OCR so scanned pages become selectable and can be looked up'
            }
          >
            <ScanTextIcon size={17} />
            <span className="ocr-toggle-label">{ocrEnabled ? 'OCR on' : 'OCR off'}</span>
          </button>

          <button
            type="button"
            className="toolbar-open"
            onClick={onOpenFile}
            disabled={openBusy}
            title={`Open another PDF (${shortcut})`}
          >
            <FolderOpenIcon size={17} />
            <span className="toolbar-open-label">{openBusy ? 'Opening…' : 'Open'}</span>
          </button>
        </div>

        <button
          type="button"
          className="icon-button toolbar-settings"
          onClick={() => onOpenSettings('openrouter')}
          aria-label="Settings"
          title="Settings"
        >
          <GearIcon size={19} />
        </button>
      </header>

      <div className="reader-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${phase === 'ready' ? progress : 0})` }} />
      </div>

      <div ref={stageRef} className="reader-stage" data-filter={filter}>
        <div
          ref={scrollerRef}
          className="reader-viewport"
          onScroll={handleScroll}
          tabIndex={0}
          role="region"
          aria-label="Document pages"
        >
          {loaded && phase === 'ready' && (
            <div className="pages" style={pagesStyle}>
              {layout.map((page) => (
                <PdfPage
                  key={page.index}
                  pdfjs={loaded.pdfjs}
                  doc={loaded.doc}
                  docId={docId}
                  pageNumber={page.index + 1}
                  width={page.width}
                  height={page.height}
                  scale={effectiveZoom}
                  scrollRoot={scrollerRef}
                  ocrEnabled={ocrEnabled}
                />
              ))}
            </div>
          )}
        </div>

        {loaded && phase === 'ready' && (
          <LookupLayer
            doc={loaded.doc}
            docId={docId}
            stageRef={stageRef}
            scrollerRef={scrollerRef}
            settings={settings}
            disabled={modalOpen || filterMenuOpen}
            resetKey={effectiveZoom}
            onOpenSettings={onOpenSettings}
          />
        )}

        {phase !== 'ready' && (
        <div className="reader-overlay">
          {passwordRequest ? (
            <form className="state-card password-card" onSubmit={handlePasswordSubmit}>
              <span className="state-icon" aria-hidden="true">
                <LockIcon size={24} />
              </span>
              <p className="state-eyebrow">Protected document</p>
              <h2>This PDF is locked.</h2>
              <p className="state-copy">
                Enter the password to open <strong>{pdfTitle(source.doc.name)}</strong>. It never
                leaves this browser.
              </p>
              <label className="password-field">
                <span>Password</span>
                <input
                  ref={passwordInputRef}
                  type="password"
                  value={passwordInput}
                  onChange={(event) => setPasswordInput(event.target.value)}
                  placeholder="Document password"
                  autoComplete="off"
                  autoFocus
                  aria-invalid={passwordRequest.incorrect}
                  aria-describedby={passwordRequest.incorrect ? 'password-error' : undefined}
                />
              </label>
              {passwordRequest.incorrect && (
                <p id="password-error" className="password-error" role="alert">
                  That password didn’t work. Try again.
                </p>
              )}
              <div className="state-actions">
                <button type="button" className="button-secondary" onClick={onDismiss}>
                  Cancel
                </button>
                <button type="submit" className="button-primary" disabled={passwordInput.length === 0}>
                  Unlock PDF
                </button>
              </div>
            </form>
          ) : phase === 'error' ? (
            <div className="state-card error-card" role="alert">
              <span className="state-icon is-error" aria-hidden="true">
                <AlertIcon size={24} />
              </span>
              <p className="state-eyebrow">Couldn’t open this file</p>
              <h2>We couldn’t read this PDF.</h2>
              <p className="state-copy">
                {errorText} Your library and reading positions are untouched.
              </p>
              <div className="state-actions">
                <button type="button" className="button-primary" onClick={onDismiss}>
                  <ArrowLeftIcon size={17} />
                  Back to library
                </button>
                <button type="button" className="button-secondary" onClick={onOpenFile}>
                  <FolderOpenIcon size={17} />
                  Open another PDF
                </button>
              </div>
            </div>
          ) : (
            <div className="state-card loading-card" role="status" aria-live="polite">
              <div className="doc-loader" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <p className="state-eyebrow">Opening document</p>
              <h2>{pdfTitle(source.doc.name)}</h2>
              <p className="state-copy">Unpacking pages and getting your place ready.</p>
              <div
                className={`load-bar${loadPercent === null ? ' is-indeterminate' : ''}`}
                aria-hidden="true"
              >
                <span
                  style={
                    loadPercent !== null
                      ? { width: `${Math.max(8, Math.round(loadPercent * 100))}%` }
                      : undefined
                  }
                />
              </div>
            </div>
          )}
        </div>
      )}
      </div>

      {filterMenuOpen &&
        createPortal(
          <>
            <div
              className="filter-scrim"
              aria-hidden="true"
              onClick={() => setFilterMenuOpen(false)}
            />
            <div
              ref={filterPopoverRef}
              className="filter-popover"
              id="page-filter-menu"
              role="menu"
              aria-label="Page filter"
              style={filterPopoverPos ?? undefined}
            >
              <div className="filter-popover-head">
                <strong>Page filter</strong>
                <span>Applied to every page instantly</span>
              </div>
              {FILTER_OPTIONS.map((option) => {
                const selected = option.id === filter;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`filter-option${selected ? ' is-selected' : ''}`}
                    onClick={() => changeFilter(option.id)}
                  >
                    <span
                      className={`filter-swatch filter-swatch-${option.id}`}
                      aria-hidden="true"
                    >
                      <span>Aa</span>
                    </span>
                    <span className="filter-option-text">
                      <strong>{option.label}</strong>
                      <small>{option.description}</small>
                    </span>
                    <span className="filter-option-check" aria-hidden="true">
                      {selected && <CheckIcon size={15} />}
                    </span>
                  </button>
                );
              })}
            </div>
          </>,
          document.body,
        )}
    </section>
  );
}
