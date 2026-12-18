import { memo, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { PDFDocumentProxy, RenderTask, TextLayer } from 'pdfjs-dist';
import type { PdfJsModule } from '../lib/pdf';

interface PdfPageProps {
  pdfjs: PdfJsModule;
  doc: PDFDocumentProxy;
  pageNumber: number;
  /** Rendered CSS width/height at the current zoom. */
  width: number;
  height: number;
  /** CSS scale relative to the PDF's 100% size. */
  scale: number;
  scrollRoot: RefObject<HTMLDivElement | null>;
}

const NEARBY_MARGIN = '1100px 0px 1100px 0px';
const MAX_CANVAS_EDGE = 8192;

function PdfPageComponent({ pdfjs, doc, pageNumber, width, height, scale, scrollRoot }: PdfPageProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);

  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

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

    observer.observe(shell);
    return () => observer.disconnect();
  }, [scrollRoot]);

  useEffect(() => {
    if (!active) {
      setReady(false);
      setFailed(false);
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let textLayer: TextLayer | null = null;
    let canvas: HTMLCanvasElement | null = null;
    let textDiv: HTMLDivElement | null = null;

    setReady(false);
    setFailed(false);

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
      </div>
      <span className="page-label" aria-hidden="true">
        {pageNumber}
      </span>
    </div>
  );
}

/** Memoised so scroll-driven toolbar updates never re-render every page. */
export const PdfPage = memo(PdfPageComponent);
