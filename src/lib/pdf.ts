import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentLoadingTask } from 'pdfjs-dist';

export type PdfJsModule = typeof import('pdfjs-dist');

let pdfjsPromise: Promise<PdfJsModule> | null = null;

/** Lazily loads PDF.js so the landing screen stays light. */
export function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(workerUrl, document.baseURI).href;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

function assetUrl(folder: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const relative = `${base.endsWith('/') ? base : `${base}/`}pdfjs/${folder}/`;
  // PDF.js fetches these assets from inside its web worker. A relative URL
  // would be resolved against the worker script (e.g. /assets/…), not the
  // page, so always hand PDF.js an absolute URL.
  return new URL(relative, document.baseURI).href;
}

export function createLoadingTask(pdfjs: PdfJsModule, bytes: ArrayBuffer): PDFDocumentLoadingTask {
  return pdfjs.getDocument({
    // PDF.js transfers the buffer to its worker, so always hand it a copy.
    data: new Uint8Array(bytes.slice(0)),
    cMapUrl: assetUrl('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assetUrl('standard_fonts'),
    wasmUrl: assetUrl('wasm'),
    iccUrl: assetUrl('iccs'),
  });
}
