/**
 * IndexedDB is used as the binary cache for opened PDFs, the local cache for
 * word lookups, and the cache for local OCR results. localStorage only holds
 * small JSON records (library metadata, reading positions, preferences and
 * settings).
 */

import type { CachedOcrPage } from './types';

export type { CachedOcrPage } from './types';

export interface CachedDocument {
  id: string;
  blob: Blob;
  name: string;
  size: number;
  cachedAt: number;
}

export interface CachedLookup {
  id: string;
  word: string;
  sentence: string;
  wordMeaning: string;
  sentenceMeaning: string;
  model: string | null;
  createdAt: number;
}

const DB_NAME = 'folio-cache';
const DB_VERSION = 3;
const DOCUMENTS = 'documents';
const LOOKUPS = 'lookups';
const OCR = 'ocr';
const MAX_LOOKUPS = 500;
const MAX_OCR_PAGES = 600;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is not available in this browser.'));
  }

  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DOCUMENTS)) {
          db.createObjectStore(DOCUMENTS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(LOOKUPS)) {
          db.createObjectStore(LOOKUPS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(OCR)) {
          const ocrStore = db.createObjectStore(OCR, { keyPath: 'id' });
          ocrStore.createIndex('docId', 'docId', { unique: false });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error('Could not open the local PDF cache.'));
      };

      request.onblocked = () => {
        dbPromise = null;
        reject(new Error('The local PDF cache is blocked by another tab.'));
      };
    });
  }

  return dbPromise;
}

/* ------------------------------------------------------------------ */
/* PDF binary cache                                                    */
/* ------------------------------------------------------------------ */

export async function cacheDocument(record: CachedDocument): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DOCUMENTS, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save the PDF to the local cache.'));
    tx.onabort = () => reject(tx.error ?? new Error('Saving the PDF was aborted — local storage may be full.'));
    tx.objectStore(DOCUMENTS).put(record);
  });
}

export async function getCachedDocument(id: string): Promise<CachedDocument | undefined> {
  const db = await openDb();
  return new Promise<CachedDocument | undefined>((resolve, reject) => {
    const tx = db.transaction(DOCUMENTS, 'readonly');
    const request = tx.objectStore(DOCUMENTS).get(id);
    request.onsuccess = () => resolve(request.result as CachedDocument | undefined);
    request.onerror = () => reject(request.error ?? new Error('Could not read the PDF from the local cache.'));
  });
}

export async function deleteCachedDocument(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DOCUMENTS, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not remove the PDF from the local cache.'));
    tx.objectStore(DOCUMENTS).delete(id);
  });
}

export async function listCachedIds(): Promise<Set<string>> {
  const db = await openDb();
  return new Promise<Set<string>>((resolve, reject) => {
    const tx = db.transaction(DOCUMENTS, 'readonly');
    const request = tx.objectStore(DOCUMENTS).getAllKeys();
    request.onsuccess = () => resolve(new Set(request.result.map(String)));
    request.onerror = () => reject(request.error ?? new Error('Could not read the local PDF cache.'));
  });
}

/* ------------------------------------------------------------------ */
/* Word lookup cache                                                   */
/* ------------------------------------------------------------------ */

export async function getCachedLookup(id: string): Promise<CachedLookup | undefined> {
  const db = await openDb();
  return new Promise<CachedLookup | undefined>((resolve, reject) => {
    const tx = db.transaction(LOOKUPS, 'readonly');
    const request = tx.objectStore(LOOKUPS).get(id);
    request.onsuccess = () => resolve(request.result as CachedLookup | undefined);
    request.onerror = () => reject(request.error ?? new Error('Could not read the lookup from the local cache.'));
  });
}

export async function cacheLookup(record: CachedLookup): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(LOOKUPS, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save the lookup to the local cache.'));
    tx.onabort = () => reject(tx.error ?? new Error('Saving the lookup was aborted.'));
    tx.objectStore(LOOKUPS).put(record);
  });

  // Keep the lookup cache bounded by dropping the oldest records.
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(LOOKUPS, 'readwrite');
      const store = tx.objectStore(LOOKUPS);
      const request = store.getAll();
      request.onsuccess = () => {
        const rows = request.result as CachedLookup[];
        if (rows.length > MAX_LOOKUPS) {
          rows.sort((a, b) => a.createdAt - b.createdAt);
          for (const row of rows.slice(0, rows.length - MAX_LOOKUPS)) {
            store.delete(row.id);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Local OCR page cache                                                 */
/* ------------------------------------------------------------------ */

export async function getCachedOcr(id: string): Promise<CachedOcrPage | undefined> {
  const db = await openDb();
  return new Promise<CachedOcrPage | undefined>((resolve, reject) => {
    const tx = db.transaction(OCR, 'readonly');
    const request = tx.objectStore(OCR).get(id);
    request.onsuccess = () => resolve(request.result as CachedOcrPage | undefined);
    request.onerror = () => reject(request.error ?? new Error('Could not read OCR from the local cache.'));
  });
}

export async function cacheOcrPage(record: CachedOcrPage): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(OCR, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save OCR to the local cache.'));
    tx.onabort = () => reject(tx.error ?? new Error('Saving OCR was aborted — local storage may be full.'));
    tx.objectStore(OCR).put(record);
  });

  // Best-effort: keep the OCR cache bounded without delaying the page.
  void new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(OCR, 'readwrite');
      const store = tx.objectStore(OCR);
      const request = store.getAll();
      request.onsuccess = () => {
        const rows = request.result as CachedOcrPage[];
        if (rows.length > MAX_OCR_PAGES) {
          rows.sort((a, b) => a.createdAt - b.createdAt);
          for (const row of rows.slice(0, rows.length - MAX_OCR_PAGES)) {
            store.delete(row.id);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  }).catch(() => undefined);
}

/** Removes every cached OCR page that belongs to a document. */
export async function deleteOcrForDocument(docId: string): Promise<void> {
  let db: IDBDatabase;
  try {
    db = await openDb();
  } catch {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(OCR, 'readwrite');
      const index = tx.objectStore(OCR).index('docId');
      const request = index.openCursor(IDBKeyRange.only(docId));
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
