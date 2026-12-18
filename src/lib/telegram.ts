/**
 * Minimal Telegram Bot API client used from the browser.
 *
 * Flow:
 *  1. The user creates a bot with @BotFather and pastes its token.
 *  2. `getBotInfo` validates the token and tells us the bot's username.
 *  3. `pollForStart` long-polls `getUpdates` until the user sends `/start`,
 *     which reveals their private chat id.
 *  4. `sendTelegramMessage` sends lookup results to that chat.
 */

const API_BASE = 'https://api.telegram.org';
const TOKEN_PATTERN = /^\d+:[A-Za-z0-9_-]{20,}$/;
const MESSAGE_LIMIT = 4096;
const GET_ME_TIMEOUT_MS = 15000;
const SEND_TIMEOUT_MS = 20000;

export type TelegramErrorCode =
  | 'aborted'
  | 'token-format'
  | 'invalid-token'
  | 'webhook'
  | 'chat-not-found'
  | 'blocked'
  | 'deactivated'
  | 'rate-limit'
  | 'network'
  | 'timeout'
  | 'server'
  | 'bad-request'
  | 'request-failed';

export class TelegramError extends Error {
  readonly code: TelegramErrorCode;

  constructor(code: TelegramErrorCode, message: string) {
    super(message);
    this.name = 'TelegramError';
    this.code = code;
  }
}

export interface BotInfo {
  id: number;
  username: string | null;
  name: string | null;
}

export interface StartChat {
  chatId: number;
  chatName: string;
  username: string | null;
}

export interface PollForStartOptions {
  signal?: AbortSignal;
  /** Long-polling timeout in seconds for each getUpdates call. */
  timeoutSeconds?: number;
}

interface TelegramChat {
  id?: number;
  type?: string;
  first_name?: string;
  last_name?: string;
  title?: string;
  username?: string;
}

interface TelegramUser {
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramMessage {
  chat?: TelegramChat;
  from?: TelegramUser;
  text?: string;
}

interface TelegramUpdate {
  update_id?: number;
  message?: TelegramMessage;
}

interface TelegramResponse<T> {
  ok?: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function cleanTelegramToken(raw: string): string {
  let value = raw.trim();
  value = value.replace(/^https?:\/\/api\.telegram\.org\/bot/i, '');
  value = value.replace(/^bot(?=\d+:)/i, '');
  value = value.replace(/\/+$/, '');
  return value.trim();
}

export function isValidTelegramToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export function isTelegramError(error: unknown): error is TelegramError {
  return error instanceof TelegramError;
}

/** True when sending failed because the bot link itself is broken. */
export function telegramNeedsReconnect(error: unknown): boolean {
  return (
    isTelegramError(error) &&
    (error.code === 'invalid-token' ||
      error.code === 'chat-not-found' ||
      error.code === 'blocked' ||
      error.code === 'deactivated' ||
      error.code === 'webhook')
  );
}

export function telegramErrorMessage(error: unknown): string {
  if (isTelegramError(error)) return error.message;
  return 'Something went wrong while talking to Telegram. Please try again.';
}

interface JsonResponse {
  status: number;
  ok: boolean;
  data: unknown;
}

async function requestJson(
  url: string,
  init: RequestInit,
  options: { signal?: AbortSignal; timeoutMs: number },
): Promise<JsonResponse> {
  if (options.signal?.aborted) {
    throw new TelegramError('aborted', 'Request cancelled.');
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
    return { status: response.status, ok: response.ok, data };
  } catch (error) {
    if (options.signal?.aborted) {
      throw new TelegramError('aborted', 'Request cancelled.');
    }
    if (timedOut) {
      throw new TelegramError(
        'timeout',
        'Telegram didn’t respond in time. Check your connection and try again.',
      );
    }
    if (error instanceof TelegramError) throw error;
    throw new TelegramError(
      'network',
      'Couldn’t reach Telegram. Check your internet connection and try again.',
    );
  } finally {
    window.clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

function mapTelegramError(
  code: number,
  description: string,
  retryAfter?: number,
): TelegramError {
  const detail = description.toLowerCase();

  if (code === 401 || code === 404) {
    return new TelegramError(
      'invalid-token',
      'Telegram didn’t recognize this bot token. Check that you copied the whole token from @BotFather and try again.',
    );
  }
  if (code === 409 || detail.includes('webhook')) {
    return new TelegramError(
      'webhook',
      'This bot has a webhook set, so Folio can’t read its messages. Remove the webhook in BotFather or create a new bot, then try again.',
    );
  }
  if (detail.includes('chat not found')) {
    return new TelegramError(
      'chat-not-found',
      'Telegram couldn’t find your chat. Reconnect the bot in Settings and send /start again.',
    );
  }
  if (detail.includes('bot was blocked by the user')) {
    return new TelegramError(
      'blocked',
      'You have blocked this bot in Telegram. Unblock it in the bot’s chat, then send /start again.',
    );
  }
  if (detail.includes('user is deactivated')) {
    return new TelegramError(
      'deactivated',
      'That Telegram account is no longer active. Reconnect with an active account.',
    );
  }
  if (code === 429) {
    const wait = retryAfter && retryAfter > 0 ? ` Try again in ${retryAfter} seconds.` : ' Try again in a moment.';
    return new TelegramError('rate-limit', `Telegram is rate-limiting requests right now.${wait}`);
  }
  if (code >= 500) {
    return new TelegramError(
      'server',
      'Telegram had a temporary problem. Please try again in a moment.',
    );
  }
  if (code === 400) {
    return new TelegramError(
      'bad-request',
      `Telegram couldn’t complete that request${description ? ` (${description})` : ''}.`,
    );
  }
  return new TelegramError(
    'request-failed',
    `Telegram couldn’t complete that request${description ? ` (${description})` : ` (error ${code})`}.`,
  );
}

async function callTelegram<T>(
  token: string,
  method: string,
  params: Record<string, unknown> | undefined,
  options: { signal?: AbortSignal; timeoutMs: number },
): Promise<T> {
  const response = await requestJson(
    `${API_BASE}/bot${token}/${method}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params ?? {}),
    },
    options,
  );

  const payload =
    response.data && typeof response.data === 'object'
      ? (response.data as TelegramResponse<T>)
      : null;

  if (response.ok && payload && payload.ok === true) {
    return payload.result as T;
  }

  // getMe on a malformed token answers 404 with an empty body.
  const code = typeof payload?.error_code === 'number' ? payload.error_code : response.status;
  if (response.status === 404 && !payload?.description) {
    throw mapTelegramError(401, '');
  }
  throw mapTelegramError(code, payload?.description ?? '', payload?.parameters?.retry_after);
}

function joinName(parts: Array<string | undefined | null>): string | null {
  const name = parts
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' ');
  return name || null;
}

function describeChat(chat: TelegramChat, from: TelegramUser | undefined): string {
  if (chat.type && chat.type !== 'private') {
    const title = joinName([chat.title]);
    if (title) return title;
  }
  const person =
    joinName([from?.first_name, from?.last_name]) ?? joinName([chat.first_name, chat.last_name]);
  if (person) return person;
  if (chat.title && chat.title.trim()) return chat.title.trim();
  if (chat.username) return `@${chat.username}`;
  return 'your Telegram chat';
}

/* ------------------------------------------------------------------ */
/* API methods                                                         */
/* ------------------------------------------------------------------ */

export async function getBotInfo(token: string, signal?: AbortSignal): Promise<BotInfo> {
  const me = await callTelegram<{
    id?: number;
    is_bot?: boolean;
    first_name?: string;
    username?: string;
  }>(token, 'getMe', undefined, { signal, timeoutMs: GET_ME_TIMEOUT_MS });

  if (!me || typeof me.id !== 'number') {
    throw new TelegramError(
      'invalid-token',
      'Telegram didn’t recognize this bot token. Check that you copied the whole token from @BotFather.',
    );
  }
  if (me.is_bot === false) {
    throw new TelegramError('invalid-token', 'That token doesn’t belong to a Telegram bot.');
  }

  return {
    id: me.id,
    username: typeof me.username === 'string' && me.username ? me.username : null,
    name: typeof me.first_name === 'string' && me.first_name ? me.first_name : null,
  };
}

function isStartCommand(text: string): boolean {
  const match = /^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s|$)/.exec(text);
  return Boolean(match && match[1].toLowerCase() === 'start');
}

/**
 * Long-polls Telegram until a chat sends `/start` to the bot.
 * Rejects with a TelegramError (code `aborted`) when `signal` is aborted.
 */
export async function pollForStart(
  token: string,
  options: PollForStartOptions = {},
): Promise<StartChat> {
  const { signal, timeoutSeconds = 25 } = options;
  let offset: number | undefined;

  for (;;) {
    if (signal?.aborted) {
      throw new TelegramError('aborted', 'Cancelled.');
    }

    const params: Record<string, unknown> = {
      timeout: timeoutSeconds,
      limit: 100,
      allowed_updates: ['message'],
    };
    if (offset !== undefined) params.offset = offset;

    const updates = await callTelegram<TelegramUpdate[]>(token, 'getUpdates', params, {
      signal,
      timeoutMs: (timeoutSeconds + 20) * 1000,
    });

    if (!Array.isArray(updates)) continue;

    for (const update of updates) {
      if (typeof update.update_id === 'number') {
        offset = Math.max(offset ?? 0, update.update_id + 1);
      }
      const message = update.message;
      const chat = message?.chat;
      if (!message || !chat || typeof chat.id !== 'number') continue;
      const text = typeof message.text === 'string' ? message.text.trim() : '';
      if (!isStartCommand(text)) continue;

      return {
        chatId: chat.id,
        chatName: describeChat(chat, message.from),
        username: chat.username ?? message.from?.username ?? null,
      };
    }
  }
}

export async function sendTelegramMessage(
  token: string,
  chatId: number,
  text: string,
  signal?: AbortSignal,
): Promise<{ messageId: number | null }> {
  const safeText =
    text.length > MESSAGE_LIMIT ? `${text.slice(0, MESSAGE_LIMIT - 1).trimEnd()}…` : text;

  const result = await callTelegram<{ message_id?: number }>(
    token,
    'sendMessage',
    {
      chat_id: chatId,
      text: safeText,
      link_preview_options: { is_disabled: true },
    },
    { signal, timeoutMs: SEND_TIMEOUT_MS },
  );

  return { messageId: typeof result?.message_id === 'number' ? result.message_id : null };
}

/* ------------------------------------------------------------------ */
/* Message formatting                                                  */
/* ------------------------------------------------------------------ */

export function formatLookupMessage(lookup: {
  word: string;
  sentence: string;
  wordMeaning: string;
  sentenceMeaning: string;
}): string {
  return [
    '📖 Folio',
    '',
    'واژه:',
    lookup.word,
    '',
    'معنی واژه:',
    lookup.wordMeaning,
    '',
    'جمله:',
    lookup.sentence,
    '',
    'ترجمه جمله:',
    lookup.sentenceMeaning,
  ].join('\n');
}
