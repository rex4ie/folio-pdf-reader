import { createWorker, OEM, type LoggerMessage, type Page as TesseractPage, type Worker } from 'tesseract.js';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { cacheOcrPage, getCachedOcr } from './db';
import type { CachedOcrPage, OcrWord } from './types';

/**
 * Local OCR for scanned PDF pages.
 *
 * Everything runs in this browser: Tesseract.js (WASM) and the English
 * traineddata are served from /ocr (synced from node_modules by
 * `npm run sync:ocr`), so no page image or recognized text leaves the device.
 * Results are cached in IndexedDB so each scanned page is only recognized once.
 */

export type OcrProgressLabel = 'preparing' | 'recognizing';

export interface OcrProgress {
  label: OcrProgressLabel;
  /** 0–1 */
  percent: number;
}

export interface RequestPageOcrOptions {
  doc: PDFDocumentProxy;
  docId: string;
  pageNumber: number;
  signal?: AbortSignal;
  onProgress?: (progress: OcrProgress) => void;
  /** Called when the page isn't cached and real OCR work has to be queued. */
  onCacheMiss?: () => void;
}

/**
 * Pages with fewer non-whitespace characters than this are treated as scans
 * (an image-only PDF, or one that only has a stray page number / running
 * header embedded). Real text pages hold hundreds of characters or more.
 */
export const MIN_EMBEDDED_CHARS = 48;

export class OcrAbortError extends Error {
  constructor() {
    super('OCR cancelled.');
    this.name = 'OcrAbortError';
  }
}

export function isOcrAbortError(error: unknown): boolean {
  return error instanceof OcrAbortError || (error as { name?: string } | null)?.name === 'OcrAbortError';
}

const CACHE_READ_TIMEOUT_MS = 1500;
/** Aim for roughly 2000 px on the long edge — plenty for body text. */
const TARGET_LONG_EDGE = 2000;

let workerPromise: Promise<Worker> | null = null;
let activeProgress: ((progress: OcrProgress) => void) | null = null;
let queue: Promise<void> = Promise.resolve();

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function localAssetUrl(path: string): string {
  return new URL(path.replace(/^\/+/, ''), document.baseURI).href;
}

function progressFromLog(message: LoggerMessage): OcrProgress {
  return {
    label: /recogni[sz]e|recogni[sz]ing/i.test(message.status) ? 'recognizing' : 'preparing',
    percent: clamp01(message.progress),
  };
}

async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: localAssetUrl('ocr/worker.min.js'),
        corePath: localAssetUrl('ocr/core'),
        langPath: localAssetUrl('ocr/lang'),
        workerBlobURL: false,
        logger: (message: LoggerMessage) => {
          activeProgress?.(progressFromLog(message));
        },
      });

      try {
        await worker.setParameters({ preserve_interword_spaces: '1' });
      } catch (error) {
        console.warn('[folio] Could not set OCR parameters', error);
      }

      return worker;
    })();

    // A failed start (offline, blocked WASM…) must be retryable next time.
    workerPromise.catch(() => {
      workerPromise = null;
    });
  }

  return workerPromise;
}

/* ------------------------------------------------------------------ */
/* Cache helpers                                                        */
/* ------------------------------------------------------------------ */

function readCacheWithTimeout<T>(promise: Promise<T>): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      settled = true;
      resolve(null);
    }, CACHE_READ_TIMEOUT_MS);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function ocrPageId(docId: string, pageNumber: number): string {
  return `${docId}:${pageNumber}`;
}

/** Reads one cached OCR page; returns null on a miss or if IndexedDB stalls. */
export async function loadCachedOcrPage(
  docId: string,
  pageNumber: number,
): Promise<CachedOcrPage | null> {
  try {
    const cached = await readCacheWithTimeout(getCachedOcr(ocrPageId(docId, pageNumber)));
    return cached ?? null;
  } catch (error) {
    console.warn('[folio] OCR cache unavailable', error);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Recognition                                                          */
/* ------------------------------------------------------------------ */

function parseTesseractPage(
  data: TesseractPage,
  pageWidth: number,
  pageHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): { text: string; words: OcrWord[] } {
  const sx = canvasWidth > 0 ? pageWidth / canvasWidth : 1;
  const sy = canvasHeight > 0 ? pageHeight / canvasHeight : 1;
  const words: OcrWord[] = [];
  const lines: string[] = [];

  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const lineWords: string[] = [];
        for (const word of line.words ?? []) {
          const text = (word.text ?? '').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          const bbox = word.bbox;
          if (
            !bbox ||
            !Number.isFinite(bbox.x0) ||
            !Number.isFinite(bbox.y0) ||
            !Number.isFinite(bbox.x1) ||
            !Number.isFinite(bbox.y1)
          ) {
            continue;
          }
          const x0 = Math.min(pageWidth, Math.max(0, bbox.x0 * sx));
          const y0 = Math.min(pageHeight, Math.max(0, bbox.y0 * sy));
          const x1 = Math.min(pageWidth, Math.max(0, bbox.x1 * sx));
          const y1 = Math.min(pageHeight, Math.max(0, bbox.y1 * sy));
          if (x1 - x0 < 0.5 || y1 - y0 < 0.5) continue;
          words.push({ text, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
          lineWords.push(text);
        }
        if (lineWords.length > 0) lines.push(lineWords.join(' '));
      }
    }
  }

  const fallback = typeof data.text === 'string' ? data.text.trim() : '';
  return { text: lines.length > 0 ? lines.join('\n') : fallback, words };
}

async function recognizePage(options: RequestPageOcrOptions): Promise<CachedOcrPage> {
  const { doc, docId, pageNumber, signal, onProgress } = options;
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const pageWidth = baseViewport.width;
  const pageHeight = baseViewport.height;

  const longEdge = Math.max(pageWidth, pageHeight, 1);
  const renderScale = Math.min(3, Math.max(1, TARGET_LONG_EDGE / longEdge));
  const viewport = page.getViewport({ scale: renderScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas 2D is required for local OCR.');

  try {
    // PDF.js does not paint a background on its own, so start from white.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);

    onProgress?.({ label: 'preparing', percent: 0 });
    const renderTask = page.render({ canvas, canvasContext: context, viewport });
    await renderTask.promise;

    if (signal?.aborted) throw new OcrAbortError();

    // Report worker startup (core + traineddata) as preparing.
    activeProgress = (progress) => {
      if (!signal?.aborted) onProgress?.(progress);
    };

    const worker = await getWorker();
    if (signal?.aborted) throw new OcrAbortError();

    const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
    const parsed = parseTesseractPage(
      result.data,
      pageWidth,
      pageHeight,
      canvas.width,
      canvas.height,
    );

    const record: CachedOcrPage = {
      id: ocrPageId(docId, pageNumber),
      docId,
      pageNumber,
      width: pageWidth,
      height: pageHeight,
      text: parsed.text,
      words: parsed.words,
      createdAt: Date.now(),
    };

    // Keep a successful page even if the reader scrolled away mid-recognition.
    try {
      await cacheOcrPage(record);
    } catch (error) {
      console.warn('[folio] Could not cache OCR page', error);
    }

    return record;
  } finally {
    activeProgress = null;
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Returns the OCR result for a page, instantly from IndexedDB when cached and
 * otherwise by queueing one Tesseract recognition at a time.
 */
export async function requestPageOcr(options: RequestPageOcrOptions): Promise<CachedOcrPage> {
  const { docId, pageNumber, signal } = options;
  if (signal?.aborted) throw new OcrAbortError();

  const cached = await loadCachedOcrPage(docId, pageNumber);
  if (cached) return cached;
  if (signal?.aborted) throw new OcrAbortError();

  options.onCacheMiss?.();

  const job = queue.then(async () => {
    if (signal?.aborted) throw new OcrAbortError();

    // Another request (or a previous attempt) may have filled the cache while
    // this job waited in line.
    const again = await loadCachedOcrPage(docId, pageNumber);
    if (again) return again;
    if (signal?.aborted) throw new OcrAbortError();

    activeProgress = (progress) => {
      if (!signal?.aborted) options.onProgress?.(progress);
    };
    try {
      return await recognizePage(options);
    } finally {
      activeProgress = null;
    }
  });

  queue = job.then(
    () => undefined,
    () => undefined,
  );
  return job;
}
