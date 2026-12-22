import { cacheLookup, getCachedLookup } from './db';
import type { LookupModel, LookupResult } from './types';

/**
 * OpenRouter integration for Persian word & sentence lookups.
 *
 * Everything runs directly from the browser: the user's key is read from local
 * settings and never touches a Folio server (there isn't one).
 */

const API_BASE = 'https://openrouter.ai/api/v1';

/**
 * "fast" uses DeepSeek V4.1 Flash through the user's own OpenRouter key
 * (typically 1–3 seconds); "free" uses OpenRouter's free model router, which
 * is rate-limited and can take 10–30 seconds.
 */
export const LOOKUP_MODEL_IDS: Record<LookupModel, string> = {
  fast: 'deepseek/deepseek-v4.1-flash',
  free: 'openrouter/free',
};

export function lookupModelId(model: LookupModel | undefined): string {
  return LOOKUP_MODEL_IDS[model ?? 'fast'] ?? LOOKUP_MODEL_IDS.fast;
}

const KEY_CHECK_TIMEOUT_MS = 15000;
const LOOKUP_TIMEOUT_MS = 45000;
const CACHE_READ_TIMEOUT_MS = 1500;

export type OpenRouterErrorCode =
  | 'aborted'
  | 'missing-key'
  | 'invalid-key'
  | 'forbidden'
  | 'credits'
  | 'rate-limit'
  | 'network'
  | 'timeout'
  | 'bad-response'
  | 'server'
  | 'request-failed';

export class OpenRouterError extends Error {
  readonly code: OpenRouterErrorCode;

  constructor(code: OpenRouterErrorCode, message: string) {
    super(message);
    this.name = 'OpenRouterError';
    this.code = code;
  }
}

export interface OpenRouterKeyInfo {
  label: string | null;
  usage: number | null;
  limit: number | null;
  limitRemaining: number | null;
  isFreeTier: boolean | null;
}

export interface LookupInput {
  word: string;
  sentence: string;
  apiKey: string;
  model?: LookupModel;
  signal?: AbortSignal;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function cleanOpenRouterKey(raw: string): string {
  let value = raw.trim();
  if (/^bearer\s+/i.test(value)) value = value.replace(/^bearer\s+/i, '');
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1);
  }
  return value.trim();
}

export function isOpenRouterError(error: unknown): error is OpenRouterError {
  return error instanceof OpenRouterError;
}

/** Errors that the user can only fix from the Settings panel. */
export function needsSettingsFix(error: OpenRouterError): boolean {
  return (
    error.code === 'missing-key' ||
    error.code === 'invalid-key' ||
    error.code === 'forbidden' ||
    error.code === 'credits'
  );
}

function openRouterHeaders(apiKey: string): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'X-OpenRouter-Title': 'Folio',
  };
}

interface JsonResponse {
  status: number;
  ok: boolean;
  data: unknown;
  text: string;
}

async function requestJson(
  url: string,
  init: RequestInit,
  options: { signal?: AbortSignal; timeoutMs: number },
): Promise<JsonResponse> {
  if (options.signal?.aborted) {
    throw new OpenRouterError('aborted', 'Request cancelled.');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);

  const forwardAbort = () => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    return { status: response.status, ok: response.ok, data, text };
  } catch (error) {
    if (options.signal?.aborted) {
      throw new OpenRouterError('aborted', 'Request cancelled.');
    }
    if (timedOut) {
      throw new OpenRouterError(
        'timeout',
        'OpenRouter took too long to answer. Please try again.',
      );
    }
    if (error instanceof OpenRouterError) throw error;
    throw new OpenRouterError(
      'network',
      'Couldn’t reach OpenRouter. Check your internet connection and try again.',
    );
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

function extractErrorInfo(data: unknown): { message: string | null; code: number | null } {
  if (!data || typeof data !== 'object') return { message: null, code: null };
  const error = (data as { error?: unknown }).error;
  if (typeof error === 'string') return { message: error, code: null };
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; code?: unknown };
    const code =
      typeof record.code === 'number'
        ? record.code
        : typeof record.code === 'string' && /^\d+$/.test(record.code)
          ? Number(record.code)
          : null;
    return {
      message: typeof record.message === 'string' && record.message ? record.message : null,
      code,
    };
  }
  return { message: null, code: null };
}

function mapStatusError(status: number, info: { message: string | null }): OpenRouterError {
  const detail = info.message ? ` (${info.message})` : '';
  if (status === 401) {
    return new OpenRouterError(
      'invalid-key',
      'OpenRouter rejected this API key. Check it in Settings and try again.',
    );
  }
  if (status === 402) {
    return new OpenRouterError(
      'credits',
      'OpenRouter says this key has reached its credit limit. Check your OpenRouter credits or use a different key.',
    );
  }
  if (status === 403) {
    return new OpenRouterError(
      'forbidden',
      'OpenRouter refused this request for your key. Check the key’s permissions in Settings.',
    );
  }
  if (status === 408 || status === 504) {
    return new OpenRouterError('timeout', 'OpenRouter took too long to answer. Please try again.');
  }
  if (status === 429) {
    return new OpenRouterError(
      'rate-limit',
      'OpenRouter is rate-limiting requests right now. Wait a moment and try again.',
    );
  }
  if (status >= 500) {
    return new OpenRouterError(
      'server',
      'OpenRouter had a temporary problem. Please try again in a moment.',
    );
  }
  return new OpenRouterError(
    'request-failed',
    `OpenRouter couldn’t complete the request${detail || ` (error ${status})`}.`,
  );
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/* ------------------------------------------------------------------ */
/* Key validation                                                      */
/* ------------------------------------------------------------------ */

export async function validateOpenRouterKey(
  apiKey: string,
  signal?: AbortSignal,
): Promise<OpenRouterKeyInfo> {
  const key = cleanOpenRouterKey(apiKey);
  if (!key) {
    throw new OpenRouterError('missing-key', 'Add your OpenRouter API key first.');
  }

  const response = await requestJson(
    `${API_BASE}/key`,
    { method: 'GET', headers: openRouterHeaders(key) },
    { signal, timeoutMs: KEY_CHECK_TIMEOUT_MS },
  );

  if (!response.ok) {
    throw mapStatusError(response.status, extractErrorInfo(response.data));
  }

  const payload = response.data as { data?: unknown } | null;
  const info =
    payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object'
      ? (payload.data as Record<string, unknown>)
      : {};

  return {
    label: typeof info.label === 'string' && info.label ? info.label : null,
    usage: numberOrNull(info.usage),
    limit: numberOrNull(info.limit),
    limitRemaining: numberOrNull(info.limit_remaining),
    isFreeTier: typeof info.is_free_tier === 'boolean' ? info.is_free_tier : null,
  };
}

/* ------------------------------------------------------------------ */
/* Lookup cache                                                        */
/* ------------------------------------------------------------------ */

function hashString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}${input.length.toString(36)}`;
}

export function lookupCacheId(word: string, sentence: string): string {
  return hashString(
    `${word.trim().toLowerCase()}\u0000${sentence.trim().toLowerCase()}`,
  );
}

/**
 * IndexedDB can stall indefinitely (for example when another tab holds an old
 * database version open). A cache read must never keep the lookup spinner
 * stuck, so give up on the cache after a short wait and go to the network.
 */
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

/* ------------------------------------------------------------------ */
/* Prompt + response parsing                                           */
/* ------------------------------------------------------------------ */

const SYSTEM_PROMPT = [
  'You are a precise bilingual dictionary and translation assistant for Persian (Farsi) speakers who are reading a document.',
  'You receive a WORD (a word or short phrase selected from the document) and the SENTENCE that contains it.',
  'Reply with a single JSON object and nothing else, using exactly these keys:',
  '{"wordMeaning": "...", "sentenceMeaning": "..."}',
  'wordMeaning: the meaning of the selected word or phrase as it is used in this sentence, written concisely in Persian script (Farsi). If useful, add the part of speech or a short synonym in Persian.',
  'sentenceMeaning: a natural, accurate translation of the whole sentence into Persian (Farsi), written in Persian script.',
  'If the word or sentence is already Persian, explain the word and rephrase the sentence in simple Persian instead.',
  'Always write both values in Persian script. Do not add notes, explanations, or Markdown outside the JSON.',
].join('\n');

function buildUserPrompt(word: string, sentence: string): string {
  return `WORD:\n${word}\n\nSENTENCE:\n${sentence}\n\nRespond with the JSON object only.`;
}

function extractContent(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0] as { message?: { content?: unknown } } | null;
  const content = first?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const text = (part as { text?: unknown }).text;
          if (typeof text === 'string') return text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

function firstNonEmptyString(record: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

function readMeanings(value: unknown, depth = 0): { wordMeaning: string; sentenceMeaning: string } | null {
  if (depth > 3 || value === null || typeof value !== 'object') return null;

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = readMeanings(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  const normalized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(record)) {
    normalized[key.toLowerCase().replace(/[\s_-]+/g, '')] = val;
  }

  const wordMeaning = firstNonEmptyString(normalized, [
    'wordmeaning',
    'persianmeaning',
    'meaningoftheword',
    'wordtranslation',
    'meaning',
  ]);
  const sentenceMeaning = firstNonEmptyString(normalized, [
    'sentencemeaning',
    'sentencetranslation',
    'persianmeaningofthesentence',
    'meaningofthesentence',
    'translationofthesentence',
    'translation',
  ]);

  if (wordMeaning && sentenceMeaning) return { wordMeaning, sentenceMeaning };

  for (const val of Object.values(record)) {
    if (val && typeof val === 'object') {
      const found = readMeanings(val, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function parseLookupJson(raw: string): { wordMeaning: string; sentenceMeaning: string } | null {
  const cleaned = raw.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return null;

  const candidates: string[] = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fence && fence[1]) candidates.push(fence[1].trim());
  candidates.push(cleaned);

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      const found = readMeanings(parsed);
      if (found) return found;
    } catch {
      // Try the next candidate slice.
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Lookup                                                              */
/* ------------------------------------------------------------------ */

export async function lookupPersianMeaning({
  word,
  sentence,
  apiKey,
  model = 'fast',
  signal,
}: LookupInput): Promise<LookupResult> {
  const key = cleanOpenRouterKey(apiKey);
  if (!key) {
    throw new OpenRouterError(
      'missing-key',
      'Add your OpenRouter API key in Settings to see Persian meanings.',
    );
  }

  const cacheId = lookupCacheId(word, sentence);
  try {
    const cached = await readCacheWithTimeout(getCachedLookup(cacheId));
    if (cached?.wordMeaning && cached?.sentenceMeaning) {
      return {
        word,
        sentence,
        wordMeaning: cached.wordMeaning,
        sentenceMeaning: cached.sentenceMeaning,
        model: cached.model,
        cached: true,
      };
    }
  } catch (error) {
    // A cache miss is never fatal — fall through to the network request.
    console.warn('[folio] Lookup cache unavailable', error);
  }

  const body = JSON.stringify({
    model: lookupModelId(model),
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(word, sentence) },
    ],
    temperature: 0.2,
    max_tokens: 1400,
  });

  const maxAttempts = 2;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      throw new OpenRouterError('aborted', 'Request cancelled.');
    }

    let retryable = false;
    try {
      const response = await requestJson(
        `${API_BASE}/chat/completions`,
        { method: 'POST', headers: openRouterHeaders(key), body },
        { signal, timeoutMs: LOOKUP_TIMEOUT_MS },
      );

      if (!response.ok) {
        throw mapStatusError(response.status, extractErrorInfo(response.data));
      }

      const payload =
        response.data && typeof response.data === 'object'
          ? (response.data as Record<string, unknown>)
          : null;

      // OpenRouter can surface an upstream failure inside a 200 response.
      if (payload && payload.error && !Array.isArray(payload.choices)) {
        const info = extractErrorInfo(response.data);
        const embedded = info.code ?? 502;
        const mapped = mapStatusError(embedded, info);
        // Some upstream providers report rate limits as 429 in the body.
        if (embedded >= 500) {
          retryable = true;
        }
        throw mapped;
      }

      const content = extractContent(response.data);
      if (!content.trim()) {
        retryable = true;
        throw new OpenRouterError(
          'bad-response',
          'The model returned an empty answer. Please try again.',
        );
      }

      const meanings = parseLookupJson(content);
      if (!meanings) {
        retryable = true;
        throw new OpenRouterError(
          'bad-response',
          'The model’s answer couldn’t be read. Please try again.',
        );
      }

      const model =
        payload && typeof payload.model === 'string' && payload.model ? payload.model : null;

      const result: LookupResult = {
        word,
        sentence,
        wordMeaning: meanings.wordMeaning,
        sentenceMeaning: meanings.sentenceMeaning,
        model,
        cached: false,
      };

      // Saving to the cache is best-effort and must never delay the answer.
      void cacheLookup({
        id: cacheId,
        word,
        sentence,
        wordMeaning: result.wordMeaning,
        sentenceMeaning: result.sentenceMeaning,
        model,
        createdAt: Date.now(),
      }).catch((error: unknown) => {
        console.warn('[folio] Could not cache lookup', error);
      });

      return result;
    } catch (error) {
      const mapped = isOpenRouterError(error)
        ? error
        : new OpenRouterError(
            'request-failed',
            'The lookup failed for an unexpected reason. Please try again.',
          );

      if (mapped.code === 'aborted') throw mapped;
      // Connection drops (common on unstable networks) are cheap to retry once.
      if (
        mapped.code === 'server' ||
        mapped.code === 'bad-response' ||
        mapped.code === 'network'
      ) {
        retryable = true;
      }

      if (attempt < maxAttempts && retryable) continue;
      throw mapped;
    }
  }

  throw new OpenRouterError('request-failed', 'The lookup failed. Please try again.');
}
