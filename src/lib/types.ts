export type ZoomMode = 'fit' | 'custom';

export type ReadingFilter = 'normal' | 'reading' | 'inverted' | 'grayscale';

/** Lookup model choice: fast paid DeepSeek Flash vs. the slow free router. */
export type LookupModel = 'fast' | 'free';

export interface LibraryDoc {
  /** SHA-256 fingerprint of the PDF bytes. Also the cache key. */
  id: string;
  name: string;
  size: number;
  /** 0 until the document has been opened and its page count is known. */
  pageCount: number;
  addedAt: number;
  lastOpenedAt: number;
}

export interface ReadingPosition {
  /** Zero-based page index containing the reading anchor. */
  page: number;
  /** 0–1 position of the reading anchor inside that page. */
  offset: number;
  /** 0–1 scroll progress through the whole document. */
  progress: number;
  updatedAt: number;
}

export interface ReadingAnchor {
  page: number;
  offset: number;
}

export interface Prefs {
  zoomMode: ZoomMode;
  customZoom: number;
  lastActiveId: string | null;
  filter: ReadingFilter;
  /** Run local OCR on scanned pages so they can be selected and looked up. */
  ocrEnabled: boolean;
}

export interface PageSize {
  width: number;
  height: number;
}

export interface ActiveSource {
  doc: LibraryDoc;
  bytes: ArrayBuffer;
  /** False when the PDF could only be opened for this session (cache write failed). */
  cached: boolean;
  /** Changes on every explicit open so the reader remounts even for the same file. */
  token: number;
}

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

/** A Telegram bot token plus the chat that sent it `/start`. */
export interface TelegramLink {
  token: string;
  botUsername: string | null;
  botName: string | null;
  chatId: number | null;
  chatName: string | null;
  connectedAt: number | null;
}

export interface AppSettings {
  openrouterKey: string;
  telegram: TelegramLink;
  lookupModel: LookupModel;
}

/** One recognized word, positioned in the page's 100%-scale PDF coordinates. */
export interface OcrWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Cached local OCR result for a single page. */
export interface CachedOcrPage {
  id: string;
  docId: string;
  pageNumber: number;
  width: number;
  height: number;
  text: string;
  words: OcrWord[];
  createdAt: number;
}

export type SettingsSection = 'openrouter' | 'telegram';

export interface LookupResult {
  word: string;
  sentence: string;
  wordMeaning: string;
  sentenceMeaning: string;
  model: string | null;
  cached: boolean;
}
