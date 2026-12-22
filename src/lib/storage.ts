import { isReadingFilter } from './filters';
import type {
  AppSettings,
  LibraryDoc,
  LookupModel,
  Prefs,
  ReadingPosition,
  TelegramLink,
} from './types';

const KEYS = {
  library: 'folio.v1.library',
  positions: 'folio.v1.positions',
  prefs: 'folio.v1.prefs',
  settings: 'folio.v1.settings',
} as const;

export const DEFAULT_PREFS: Prefs = {
  zoomMode: 'fit',
  customZoom: 1,
  lastActiveId: null,
  filter: 'normal',
  ocrEnabled: true,
};

export const DEFAULT_TELEGRAM: TelegramLink = {
  token: '',
  botUsername: null,
  botName: null,
  chatId: null,
  chatName: null,
  connectedAt: null,
};

export const DEFAULT_SETTINGS: AppSettings = {
  openrouterKey: '',
  telegram: DEFAULT_TELEGRAM,
  lookupModel: 'fast',
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sortByRecent(docs: LibraryDoc[]): LibraryDoc[] {
  return [...docs].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
}

/* ------------------------------------------------------------------ */
/* Library metadata                                                    */
/* ------------------------------------------------------------------ */

export function loadLibrary(): LibraryDoc[] {
  const raw = readJson<unknown>(KEYS.library, []);
  if (!Array.isArray(raw)) return [];

  const docs = raw.filter((entry): entry is LibraryDoc => {
    if (!entry || typeof entry !== 'object') return false;
    const doc = entry as Partial<LibraryDoc>;
    return (
      typeof doc.id === 'string' &&
      typeof doc.name === 'string' &&
      isFiniteNumber(doc.size) &&
      isFiniteNumber(doc.pageCount) &&
      isFiniteNumber(doc.addedAt) &&
      isFiniteNumber(doc.lastOpenedAt)
    );
  });

  return sortByRecent(docs);
}

export function saveLibrary(docs: LibraryDoc[]): void {
  writeJson(KEYS.library, docs);
}

export function sortLibrary(docs: LibraryDoc[]): LibraryDoc[] {
  return sortByRecent(docs);
}

/* ------------------------------------------------------------------ */
/* Reading positions                                                   */
/* ------------------------------------------------------------------ */

function isReadingPosition(value: unknown): value is ReadingPosition {
  if (!value || typeof value !== 'object') return false;
  const pos = value as Partial<ReadingPosition>;
  return (
    isFiniteNumber(pos.page) &&
    pos.page >= 0 &&
    isFiniteNumber(pos.offset) &&
    isFiniteNumber(pos.progress) &&
    isFiniteNumber(pos.updatedAt)
  );
}

export function loadPositions(): Record<string, ReadingPosition> {
  const raw = readJson<unknown>(KEYS.positions, {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

  const positions: Record<string, ReadingPosition> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (isReadingPosition(value)) positions[id] = value;
  }
  return positions;
}

export function getPosition(id: string): ReadingPosition | null {
  const positions = loadPositions();
  return positions[id] ?? null;
}

export function savePosition(id: string, position: ReadingPosition): void {
  const positions = loadPositions();
  positions[id] = position;

  // Keep local storage bounded if someone reads hundreds of documents.
  const entries = Object.entries(positions);
  if (entries.length > 400) {
    entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    for (const [oldId] of entries.slice(0, entries.length - 400)) {
      delete positions[oldId];
    }
  }

  writeJson(KEYS.positions, positions);
}

export function removePosition(id: string): void {
  const positions = loadPositions();
  if (!(id in positions)) return;
  delete positions[id];
  writeJson(KEYS.positions, positions);
}

export function savePositions(positions: Record<string, ReadingPosition>): void {
  writeJson(KEYS.positions, positions);
}

/* ------------------------------------------------------------------ */
/* Preferences                                                         */
/* ------------------------------------------------------------------ */

export function loadPrefs(): Prefs {
  const raw = readJson<Partial<Prefs>>(KEYS.prefs, {});
  const zoomMode = raw.zoomMode === 'custom' ? 'custom' : 'fit';
  const customZoom =
    isFiniteNumber(raw.customZoom) && raw.customZoom >= 0.25 && raw.customZoom <= 4
      ? raw.customZoom
      : DEFAULT_PREFS.customZoom;
  const lastActiveId = typeof raw.lastActiveId === 'string' ? raw.lastActiveId : null;
  const filter = isReadingFilter(raw.filter) ? raw.filter : DEFAULT_PREFS.filter;
  const ocrEnabled = typeof raw.ocrEnabled === 'boolean' ? raw.ocrEnabled : DEFAULT_PREFS.ocrEnabled;

  return { zoomMode, customZoom, lastActiveId, filter, ocrEnabled };
}

export function updatePrefs(patch: Partial<Prefs>): Prefs {
  const next = { ...loadPrefs(), ...patch };
  writeJson(KEYS.prefs, next);
  return next;
}

/* ------------------------------------------------------------------ */
/* Settings (OpenRouter key + Telegram bot link)                       */
/* ------------------------------------------------------------------ */

function loadTelegramLink(raw: unknown): TelegramLink {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TELEGRAM };
  const value = raw as Partial<TelegramLink>;
  const token = typeof value.token === 'string' ? value.token.trim() : '';
  if (!token) return { ...DEFAULT_TELEGRAM };

  return {
    token,
    botUsername: typeof value.botUsername === 'string' && value.botUsername ? value.botUsername : null,
    botName: typeof value.botName === 'string' && value.botName ? value.botName : null,
    chatId: isFiniteNumber(value.chatId) ? value.chatId : null,
    chatName: typeof value.chatName === 'string' && value.chatName ? value.chatName : null,
    connectedAt: isFiniteNumber(value.connectedAt) ? value.connectedAt : null,
  };
}

export function loadSettings(): AppSettings {
  const raw = readJson<Partial<AppSettings>>(KEYS.settings, {});
  const lookupModel: LookupModel = raw.lookupModel === 'free' ? 'free' : 'fast';
  return {
    openrouterKey: typeof raw.openrouterKey === 'string' ? raw.openrouterKey.trim() : '',
    telegram: loadTelegramLink(raw.telegram),
    lookupModel,
  };
}

export function saveSettings(settings: AppSettings): void {
  writeJson(KEYS.settings, settings);
}
