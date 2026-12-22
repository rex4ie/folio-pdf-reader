import { memo, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { PDFDocumentProxy, RenderTask, TextLayer } from 'pdfjs-dist';
import {
  MIN_EMBEDDED_CHARS,
  isOcrAbortError,
  requestPageOcr,
  type OcrProgress,
} from '../lib/ocr';
import type { PdfJsModule } from '../lib/pdf';
import type { CachedOcrPage } from '../lib/types';

interface PdfPageProps {
  pdfjs: PdfJsModule;
  doc: PDFDocumentProxy;
  /** SHA-256 id of the document — used to key cached OCR pages. */
  docId: string;
  pageNumber: number;
  /** Rendered CSS width/height at the current zoom. */
  width: number;
  height: number;
  /** CSS scale relative to the PDF's 100% size. */
  scale: number;
  scrollRoot: RefObject<HTMLDivElement | null>;
  /** Run local OCR on pages that have no usable embedded text. */
  ocrEnabled: boolean;
}

const NEARBY_MARGIN = '1100px 0px 1100px 0px';
const MAX_CANVAS_EDGE = 8192;
/**
 * A page is OCR'd only once at least ~140 px of it sits inside the reader
 * viewport, so a sliver of the previous page never delays the page the
 * reader is actually looking at. (Pages further out keep their canvas warm
 * through NEARBY_MARGIN, but wait for OCR until they come closer.)
 */
const OCR_VISIBLE_MARGIN = '-140px 0px -140px 0px';

type OcrStatus = 'idle' | 'loading' | 'error';

function countEmbeddedChars(container: HTMLDivElement | null): number {
  const text = container?.textContent ?? '';
  return text.replace(/[\s\u200b\u200c\u200d\ufeff]+/g, '').length;
}

function PdfPageComponent({
  pdfjs,
  doc,
  docId,
  pageNumber,
  width,
  height,
  scale,
  scrollRoot,
  ocrEnabled,
}: PdfPageProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);

  const [active, setActive] = useState(false);
  const [ocrVisible, setOcrVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Local OCR state for scanned pages.
  const [embeddedChars, setEmbeddedChars] = useState<number | null>(null);
  const [ocrData, setOcrData] = useState<CachedOcrPage | null>(null);
  const [ocrStatus, setOcrStatus] = useState<OcrStatus>('idle');
  const [ocrProgress, setOcrProgress] = useState<OcrProgress>({
    label: 'preparing',
    percent: 0,
  });
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [ocrAttempt, setOcrAttempt] = useState(0);

  // Only keep pages near the viewport rendered; far-away pages are plain paper.
  useEffect(() => {
    const shell = shellRef.current;
    const root = scrollRoot.current;
    if (!shell || !root) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setActive(entry.isIntersecting);
      },
      { root, rootMargin: NEARBY_MARGIN, threshold: 0 },
    );

    // A stricter observer decides when a scanned page is close enough to spend
    // worker time on it, so off-screen pages don't get queued ahead of it.
    const ocrObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setOcrVisible(entry.isIntersecting);
      },
      { root, rootMargin: OCR_VISIBLE_MARGIN, threshold: 0 },
    );

    observer.observe(shell);
    ocrObserver.observe(shell);
    return () => {
      observer.disconnect();
      ocrObserver.disconnect();
    };
  }, [scrollRoot]);

  useEffect(() => {
    if (!active) {
      setReady(false);
      setFailed(false);
      setEmbeddedChars(null);
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let textLayer: TextLayer | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let textDiv: HTMLDivElement | null = null;

    setReady(false);
    setFailed(false);
    setEmbeddedChars(null);

    (async () => {
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;

      const viewport = page.getViewport({ scale });
      const maxEdge = Math.max(viewport.width, viewport.height);
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      const outputScale = Math.min(pixelRatio, MAX_CANVAS_EDGE / Math.max(1, maxEdge));

      canvas = canvasRef.current;
      textDiv = textRef.current;
      if (!canvas || !textDiv) return;

      canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
      canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));

      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('Canvas 2D is not available in this browser.');

      textDiv.replaceChildren();
      textDiv.style.setProperty('--total-scale-factor', String(scale));

      renderTask = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
      });
      await renderTask.promise;
      if (cancelled) return;

      setReady(true);

      // The transparent text layer sits above the canvas and makes text selectable.
      try {
        textLayer = new pdfjs.TextLayer({
          textContentSource: page.streamTextContent(),
          container: textDiv,
          viewport,
        });
        await textLayer.render();
      } catch (error) {
        if (!cancelled) {
          const name = (error as { name?: string } | null)?.name;
          if (name !== 'AbortException' && name !== 'RenderingCancelledException') {
            console.warn('[folio] Text layer failed on page', pageNumber, error);
          }
        }
      }

      // Let the OCR effect know how much real text this page contains.
      if (!cancelled) setEmbeddedChars(countEmbeddedChars(textDiv));
    })().catch((error: unknown) => {
      if (cancelled) return;
      const name = (error as { name?: string } | null)?.name;
      if (name === 'RenderingCancelledException' || name === 'AbortException') return;
      console.warn('[folio] Page render failed on page', pageNumber, error);
      setFailed(true);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      if (textDiv) textDiv.replaceChildren();
    };
  }, [active, attempt, doc, pageNumber, pdfjs, scale]);

  // Local OCR runs only for visible scanned pages, one at a time in a shared
  // Tesseract worker, and the result is cached by document + page.
  useEffect(() => {
    if (
      !active ||
      !ocrVisible ||
      !ready ||
      !ocrEnabled ||
      embeddedChars === null ||
      embeddedChars >= MIN_EMBEDDED_CHARS
    ) {
      setOcrStatus('idle');
      setOcrError(null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setOcrStatus('idle');
    setOcrError(null);

    (async () => {
      try {
        const result = await requestPageOcr({
          doc,
          docId,
          pageNumber,
          signal: controller.signal,
          onCacheMiss: () => {
            if (cancelled) return;
            setOcrStatus('loading');
            setOcrProgress({ label: 'preparing', percent: 0 });
          },
          onProgress: (progress) => {
            if (!cancelled) setOcrProgress(progress);
          },
        });
        if (cancelled) return;
        setOcrData(result);
        setOcrStatus('idle');
      } catch (error) {
        if (cancelled || isOcrAbortError(error)) return;
        console.warn('[folio] OCR failed on page', pageNumber, error);
        setOcrStatus('error');
        setOcrError(error instanceof Error ? error.message : null);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [active, ocrVisible, ready, ocrEnabled, embeddedChars, doc, docId, pageNumber, ocrAttempt]);

  const showOcrLayer = ocrEnabled && Boolean(ocrData && ocrData.words.length > 0);
  const percent = Math.round(ocrProgress.percent * 100);
  const ocrLabel =
    ocrProgress.label === 'recognizing'
      ? percent > 0
        ? `OCR ${percent}%`
        : 'OCR…'
      : percent > 0
        ? `OCR setup ${percent}%`
        : 'OCR…';

  return (
    <div
      ref={shellRef}
      className="page-shell"
      data-page={pageNumber}
      style={{ width, height }}
    >
      <div className={`page-paper${ready ? ' is-ready' : ''}${failed ? ' is-failed' : ''}`}>
        <canvas ref={canvasRef} className="page-canvas" aria-label={`Page ${pageNumber}`} />
        <div
          ref={textRef}
          className="textLayer"
          style={{ '--total-scale-factor': scale } as CSSProperties}
        />

        {showOcrLayer && ocrData && (
          <div className="ocrLayer" lang="en" dir="ltr">
            {ocrData.words.map((word, index) => (
              <span
                key={`${index}-${word.x}-${word.y}`}
                className="ocrWord"
                style={
                  {
                    left: `${word.x * scale}px`,
                    top: `${word.y * scale}px`,
                    width: `${Math.max(1, word.w * scale)}px`,
                    height: `${Math.max(1, word.h * scale)}px`,
                    fontSize: `${Math.max(6, word.h * scale * 0.86)}px`,
                  } as CSSProperties
                }
              >
                {word.text}{' '}
              </span>
            ))}
          </div>
        )}

        {!ready && !failed && (
          <div className="page-skeleton" aria-hidden="true">
            <span style={{ width: '34%' }} />
            <span style={{ width: '72%', height: '0.9em' }} />
            <span style={{ width: '92%' }} />
            <span style={{ width: '86%' }} />
            <span style={{ width: '90%' }} />
            <span style={{ width: '48%' }} />
          </div>
        )}

        {failed && (
          <div className="page-error" role="alert">
            <p>This page couldn’t be drawn.</p>
            <button type="button" onClick={() => setAttempt((value) => value + 1)}>
              Try again
            </button>
          </div>
        )}

        {ocrStatus === 'loading' && (
          <div
            className="page-ocr-chip"
            role="status"
            aria-live="polite"
            title="Running local OCR on this scanned page — the image never leaves this device."
          >
            <span className="mini-spinner is-dark" aria-hidden="true" />
            <span>{ocrLabel}</span>
          </div>
        )}

        {ocrStatus === 'error' && (
          <div
            className="page-ocr-chip is-error"
            role="alert"
            title={ocrError ?? 'Local OCR failed on this page.'}
          >
            <span>OCR failed</span>
            <button type="button" onClick={() => setOcrAttempt((value) => value + 1)}>
              Retry
            </button>
          </div>
        )}
      </div>
      <span className="page-label" aria-hidden="true">
        {pageNumber}
      </span>
    </div>
  );
}

/** Memoised so scroll-driven toolbar updates never re-render every page. */
export const PdfPage = memo(PdfPageComponent);
