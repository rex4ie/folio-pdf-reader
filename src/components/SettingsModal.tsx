import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  cleanOpenRouterKey,
  isOpenRouterError,
  validateOpenRouterKey,
  type OpenRouterKeyInfo,
} from '../lib/ai';
import { DEFAULT_TELEGRAM } from '../lib/storage';
import {
  cleanTelegramToken,
  getBotInfo,
  isTelegramError,
  isValidTelegramToken,
  pollForStart,
  telegramErrorMessage,
} from '../lib/telegram';
import type { AppSettings, LookupModel, SettingsSection, TelegramLink } from '../lib/types';
import {
  AlertIcon,
  CheckIcon,
  ExternalIcon,
  EyeIcon,
  EyeOffIcon,
  KeyIcon,
  LockIcon,
  SendIcon,
  SparkleIcon,
  XIcon,
} from './Icons';

interface SettingsModalProps {
  settings: AppSettings;
  initialSection: SettingsSection;
  onOpenRouterKeyChange: (key: string) => void;
  onLookupModelChange: (model: LookupModel) => void;
  onTelegramChange: (link: TelegramLink) => void;
  onClose: () => void;
}

type KeyStatus =
  | { phase: 'idle' }
  | { phase: 'checking'; key: string }
  | { phase: 'valid'; key: string; info: OpenRouterKeyInfo }
  | { phase: 'invalid'; key: string; message: string };

type TelegramPhase = 'idle' | 'checking' | 'waiting' | 'linked' | 'error';

function formatUsd(value: number): string {
  if (value <= 0) return '$0.00';
  if (value < 0.01) return '<$0.01';
  return `$${value.toFixed(2)}`;
}

function describeKeyInfo(info: OpenRouterKeyInfo): string {
  const parts: string[] = [];
  if (info.label) parts.push(`Key “${info.label}”`);
  if (info.limitRemaining !== null) parts.push(`${formatUsd(info.limitRemaining)} credit left`);
  else if (info.limit !== null) parts.push(`Credit limit ${formatUsd(info.limit)}`);
  if (info.usage !== null && info.usage > 0) parts.push(`${formatUsd(info.usage)} used`);
  if (parts.length === 0) parts.push('The key is ready for lookups.');
  return parts.join(' · ');
}

export function SettingsModal({
  settings,
  initialSection,
  onOpenRouterKeyChange,
  onLookupModelChange,
  onTelegramChange,
  onClose,
}: SettingsModalProps) {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  /* ------------------------------ OpenRouter ------------------------------ */

  const [keyDraft, setKeyDraft] = useState(settings.openrouterKey);
  const [showKey, setShowKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<KeyStatus>({ phase: 'idle' });
  const keyAbortRef = useRef<AbortController | null>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);

  const trimmedDraft = cleanOpenRouterKey(keyDraft);
  const dirty = trimmedDraft !== settings.openrouterKey;
  const hasSavedKey = Boolean(settings.openrouterKey);

  async function runKeyCheck(rawKey: string): Promise<void> {
    keyAbortRef.current?.abort();
    const key = cleanOpenRouterKey(rawKey);
    if (!key) {
      keyAbortRef.current = null;
      setKeyStatus({ phase: 'idle' });
      return;
    }

    const controller = new AbortController();
    keyAbortRef.current = controller;
    setKeyStatus({ phase: 'checking', key });

    try {
      const info = await validateOpenRouterKey(key, controller.signal);
      if (controller.signal.aborted || keyAbortRef.current !== controller) return;
      keyAbortRef.current = null;
      setKeyStatus({ phase: 'valid', key, info });
    } catch (error) {
      if (controller.signal.aborted || keyAbortRef.current !== controller) return;
      keyAbortRef.current = null;
      if (isOpenRouterError(error) && error.code === 'aborted') return;
      const message =
        isOpenRouterError(error) && error.code !== 'missing-key'
          ? error.message
          : 'Couldn’t verify this key right now. Check your connection and try again.';
      setKeyStatus({ phase: 'invalid', key, message });
    }
  }

  const handleSaveKey = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const key = cleanOpenRouterKey(keyDraft);
    if (!key) return;
    onOpenRouterKeyChange(key);
    setKeyDraft(key);
    void runKeyCheck(key);
  };

  const handleRemoveKey = () => {
    keyAbortRef.current?.abort();
    keyAbortRef.current = null;
    onOpenRouterKeyChange('');
    setKeyDraft('');
    setKeyStatus({ phase: 'idle' });
  };

  /* ------------------------------- Telegram ------------------------------- */

  const telegram = settings.telegram;
  const connected = Boolean(telegram.token && telegram.chatId !== null);

  const [tgPhase, setTgPhase] = useState<TelegramPhase>(() =>
    telegram.token && telegram.chatId === null ? 'waiting' : 'idle',
  );
  const [tgError, setTgError] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState(() =>
    telegram.chatId === null ? telegram.token : '',
  );
  const [showToken, setShowToken] = useState(false);
  const tgAbortRef = useRef<AbortController | null>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const telegramCardRef = useRef<HTMLElement>(null);

  async function startWaiting(
    token: string,
    botUsername: string | null,
    botName: string | null,
  ): Promise<void> {
    tgAbortRef.current?.abort();
    const controller = new AbortController();
    tgAbortRef.current = controller;
    setTgError(null);
    setTgPhase('waiting');

    try {
      const chat = await pollForStart(token, { signal: controller.signal });
      if (controller.signal.aborted || tgAbortRef.current !== controller) return;
      tgAbortRef.current = null;
      onTelegramChange({
        token,
        botUsername,
        botName,
        chatId: chat.chatId,
        chatName: chat.chatName,
        connectedAt: Date.now(),
      });
      setTgPhase('linked');
    } catch (error) {
      if (controller.signal.aborted || tgAbortRef.current !== controller) return;
      tgAbortRef.current = null;
      if (isTelegramError(error) && error.code === 'aborted') return;
      // Polling failed for good (webhook set, revoked token, network error…).
      // Drop the pending link so it is not resumed on every reopen; the token
      // stays in the draft field so the user can simply press Connect again.
      onTelegramChange({ ...DEFAULT_TELEGRAM });
      setTgError(telegramErrorMessage(error));
      setTgPhase('error');
    }
  }

  const handleConnectTelegram = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const token = cleanTelegramToken(tokenDraft);
    if (!token) return;

    tgAbortRef.current?.abort();
    tgAbortRef.current = null;
    setTgError(null);

    if (!isValidTelegramToken(token)) {
      setTgError(
        'That doesn’t look like a bot token. It should look like 123456789:ABCdef… — copy the full token from @BotFather.',
      );
      setTgPhase('error');
      return;
    }

    const controller = new AbortController();
    tgAbortRef.current = controller;
    setTgPhase('checking');

    try {
      const bot = await getBotInfo(token, controller.signal);
      if (controller.signal.aborted || tgAbortRef.current !== controller) return;
      onTelegramChange({
        token,
        botUsername: bot.username,
        botName: bot.name,
        chatId: null,
        chatName: null,
        connectedAt: null,
      });
      setTokenDraft(token);
      void startWaiting(token, bot.username, bot.name);
    } catch (error) {
      if (controller.signal.aborted || tgAbortRef.current !== controller) return;
      tgAbortRef.current = null;
      if (isTelegramError(error) && error.code === 'aborted') return;
      setTgError(telegramErrorMessage(error));
      setTgPhase('error');
    }
  };

  const handleCancelWaiting = () => {
    tgAbortRef.current?.abort();
    tgAbortRef.current = null;
    setTgPhase('idle');
    setTgError(null);
    onTelegramChange({ ...DEFAULT_TELEGRAM });
    setTokenDraft('');
  };

  const handleDisconnect = () => {
    tgAbortRef.current?.abort();
    tgAbortRef.current = null;
    setTgPhase('idle');
    setTgError(null);
    setTokenDraft('');
    onTelegramChange({ ...DEFAULT_TELEGRAM });
  };

  /* ----------------------------- mount effects ---------------------------- */

  // Verify the saved OpenRouter key when the panel opens.
  useEffect(() => {
    const savedKey = settingsRef.current.openrouterKey;
    if (savedKey) void runKeyCheck(savedKey);
    return () => {
      keyAbortRef.current?.abort();
      keyAbortRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resume waiting for /start if a bot was verified earlier but never linked.
  useEffect(() => {
    const link = settingsRef.current.telegram;
    if (link.token && link.chatId === null) {
      void startWaiting(link.token, link.botUsername, link.botName);
    }
    return () => {
      tgAbortRef.current?.abort();
      tgAbortRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Jump to the requested section and put the cursor where the user will type.
  useEffect(() => {
    if (initialSection === 'telegram') {
      let frame = 0;
      let timer = 0;
      const revealTelegram = () => telegramCardRef.current?.scrollIntoView({ block: 'start' });
      frame = window.requestAnimationFrame(() => {
        revealTelegram();
        const link = settingsRef.current.telegram;
        if (!link.token && link.chatId === null) {
          tokenInputRef.current?.focus({ preventScroll: true });
        }
      });
      // Re-run once the opening animation has finished: measuring the card
      // while the dialog is still scaling gives a short scroll offset.
      timer = window.setTimeout(revealTelegram, 260);
      return () => {
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
      };
    }
    if (!settingsRef.current.openrouterKey) {
      keyInputRef.current?.focus({ preventScroll: true });
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* --------------------------------- render ------------------------------- */

  const tokenDraftClean = cleanTelegramToken(tokenDraft);
  const keyChecking = keyStatus.phase === 'checking';
  const tgChecking = tgPhase === 'checking';

  return (
    <div
      className="modal-backdrop settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="settings-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <header className="settings-head">
          <div className="settings-head-text">
            <p className="settings-eyebrow">Folio preferences</p>
            <h2 id="settings-title">Settings</h2>
            <p className="settings-sub">
              Connect OpenRouter for Persian lookups and a Telegram bot to send them to yourself.
            </p>
          </div>
          <button
            type="button"
            className="icon-button settings-close"
            onClick={onClose}
            aria-label="Close settings"
            title="Close"
          >
            <XIcon size={18} />
          </button>
        </header>

        <div className="settings-body">
          {/* ---------------------------- OpenRouter ---------------------------- */}
          <section
            id="settings-openrouter"
            className="settings-section"
            aria-labelledby="settings-openrouter-title"
          >
            <div className="settings-section-head">
              <span className="settings-section-icon is-orange" aria-hidden="true">
                <SparkleIcon size={19} />
              </span>
              <div>
                <h3 id="settings-openrouter-title">OpenRouter API key</h3>
                <p>
                  Select any word in a PDF to see its Persian meaning and a Persian translation of
                  the whole sentence.
                </p>
              </div>
            </div>

            <form className="settings-form" onSubmit={handleSaveKey} noValidate>
              <label className="settings-label" htmlFor="openrouter-key">
                API key
              </label>
              <div className="settings-field-row">
                <div className="secret-input">
                  <span className="secret-input-icon" aria-hidden="true">
                    <KeyIcon size={17} />
                  </span>
                  <input
                    ref={keyInputRef}
                    id="openrouter-key"
                    type={showKey ? 'text' : 'password'}
                    value={keyDraft}
                    onChange={(event) => setKeyDraft(event.target.value)}
                    placeholder="sk-or-v1-…"
                    autoComplete="off"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    dir="ltr"
                  />
                  <button
                    type="button"
                    className="secret-toggle"
                    onClick={() => setShowKey((value) => !value)}
                    aria-label={showKey ? 'Hide API key' : 'Show API key'}
                    title={showKey ? 'Hide key' : 'Show key'}
                  >
                    {showKey ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
                  </button>
                </div>
                <button
                  type="submit"
                  className="button-primary settings-save"
                  disabled={!dirty || !trimmedDraft}
                >
                  {dirty ? 'Save key' : hasSavedKey ? 'Saved' : 'Save key'}
                </button>
              </div>

              {keyStatus.phase !== 'idle' && (
                <div
                  className={`settings-status ${
                    keyStatus.phase === 'valid'
                      ? 'is-success'
                      : keyStatus.phase === 'invalid'
                        ? 'is-error'
                        : 'is-pending'
                  }`}
                  role={keyStatus.phase === 'invalid' ? 'alert' : 'status'}
                  aria-live="polite"
                >
                  <span className="settings-status-icon" aria-hidden="true">
                    {keyStatus.phase === 'checking' ? (
                      <span className="mini-spinner is-dark" />
                    ) : keyStatus.phase === 'valid' ? (
                      <CheckIcon size={15} />
                    ) : (
                      <AlertIcon size={15} />
                    )}
                  </span>
                  <div className="settings-status-text">
                    {keyStatus.phase === 'checking' && (
                      <p>Checking your key with OpenRouter…</p>
                    )}
                    {keyStatus.phase === 'valid' && (
                      <>
                        <p>
                          <strong>Key verified.</strong> {describeKeyInfo(keyStatus.info)}
                        </p>
                      </>
                    )}
                    {keyStatus.phase === 'invalid' && <p>{keyStatus.message}</p>}
                  </div>
                </div>
              )}

              {dirty && trimmedDraft && !keyChecking && (
                <p className="settings-hint">Save the new key to use it for lookups.</p>
              )}
            </form>

            <div className="settings-model">
              <div className="settings-model-head">
                <span className="settings-label">Lookup model</span>
                <p className="settings-model-note">
                  Fast uses DeepSeek V4.1 Flash through your OpenRouter credit and usually answers
                  in a few seconds. Free uses OpenRouter’s free router and can take 10–30 seconds.
                </p>
              </div>
              <div className="model-options" role="radiogroup" aria-label="Lookup model">
                <button
                  type="button"
                  role="radio"
                  aria-checked={settings.lookupModel === 'fast'}
                  className={`model-option${settings.lookupModel === 'fast' ? ' is-selected' : ''}`}
                  onClick={() => onLookupModelChange('fast')}
                >
                  <span className="model-option-title">
                    <strong>Fast</strong>
                    <span className="model-option-badge">DeepSeek V4.1 Flash</span>
                  </span>
                  <span className="model-option-detail">
                    Usually 1–3 seconds · billed to your OpenRouter credit
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={settings.lookupModel === 'free'}
                  className={`model-option${settings.lookupModel === 'free' ? ' is-selected' : ''}`}
                  onClick={() => onLookupModelChange('free')}
                >
                  <span className="model-option-title">
                    <strong>Free</strong>
                    <span className="model-option-badge">openrouter/free</span>
                  </span>
                  <span className="model-option-detail">
                    No model charge · slower, can take 10–30 seconds
                  </span>
                </button>
              </div>
            </div>

            <div className="settings-section-foot">
              <p className="settings-note">
                <LockIcon size={14} />
                <span>
                  Create a key at{' '}
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    openrouter.ai/keys <ExternalIcon size={11} />
                  </a>
                  . Lookups go straight from this browser to OpenRouter using the model selected
                  above.
                </span>
              </p>
              {hasSavedKey && (
                <button type="button" className="text-button-danger" onClick={handleRemoveKey}>
                  Remove key
                </button>
              )}
            </div>
          </section>

          {/* ----------------------------- Telegram ----------------------------- */}
          <section
            ref={telegramCardRef}
            id="settings-telegram"
            className="settings-section"
            aria-labelledby="settings-telegram-title"
          >
            <div className="settings-section-head">
              <span className="settings-section-icon is-blue" aria-hidden="true">
                <SendIcon size={19} />
              </span>
              <div>
                <h3 id="settings-telegram-title">Telegram bot</h3>
                <p>
                  Send a lookup — the word, its sentence and both Persian meanings — to your own
                  Telegram chat.
                </p>
              </div>
            </div>

            {connected ? (
              <div className="tg-connected">
                <span className="tg-connected-icon" aria-hidden="true">
                  <CheckIcon size={18} />
                </span>
                <div className="tg-connected-text">
                  <strong>
                    {telegram.chatName
                      ? `Connected to ${telegram.chatName}`
                      : 'Telegram is connected'}
                  </strong>
                  <span>
                    {telegram.botUsername
                      ? `Messages arrive through @${telegram.botUsername}`
                      : telegram.botName
                        ? `Messages arrive through ${telegram.botName}`
                        : 'Your bot is linked to this browser.'}
                  </span>
                </div>
                <button
                  type="button"
                  className="button-secondary settings-small-button"
                  onClick={handleDisconnect}
                >
                  Disconnect
                </button>
              </div>
            ) : tgPhase === 'waiting' ? (
              <div className="tg-waiting" role="status" aria-live="polite">
                <div className="tg-bot">
                  <span className="tg-bot-avatar" aria-hidden="true">
                    {telegram.botName ? telegram.botName.slice(0, 1).toUpperCase() : 'B'}
                  </span>
                  <div className="tg-bot-text">
                    <strong>{telegram.botName ?? 'Your Telegram bot'}</strong>
                    <span>
                      {telegram.botUsername ? `@${telegram.botUsername}` : 'Bot verified'}
                    </span>
                  </div>
                </div>

                <p className="tg-wait-line">
                  <span className="mini-spinner is-dark" aria-hidden="true" />
                  <span>
                    Waiting for you to send <code>/start</code> to the bot…
                  </span>
                </p>

                <ol className="tg-steps">
                  <li>
                    Open the bot’s chat in Telegram
                    {telegram.botUsername ? (
                      <>
                        {' '}
                        with the button below, or search for{' '}
                        <strong>@{telegram.botUsername}</strong>
                      </>
                    ) : null}
                    .
                  </li>
                  <li>
                    Press <strong>Start</strong> (or send <code>/start</code>).
                  </li>
                  <li>Folio links your chat automatically as soon as Telegram delivers it.</li>
                </ol>

                <div className="tg-actions">
                  {telegram.botUsername && (
                    <a
                      className="button-primary tg-open-link"
                      href={`https://t.me/${telegram.botUsername}`}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      <SendIcon size={16} />
                      Open @{telegram.botUsername}
                    </a>
                  )}
                  <button type="button" className="button-secondary" onClick={handleCancelWaiting}>
                    Cancel
                  </button>
                </div>

                <p className="settings-hint">
                  You can close Settings while waiting — Folio will pick up where it left off when
                  you come back.
                </p>
              </div>
            ) : (
              <form className="settings-form" onSubmit={handleConnectTelegram} noValidate>
                <label className="settings-label" htmlFor="telegram-token">
                  Bot token
                </label>
                <div className="settings-field-row">
                  <div className="secret-input">
                    <span className="secret-input-icon" aria-hidden="true">
                      <SendIcon size={17} />
                    </span>
                    <input
                      ref={tokenInputRef}
                      id="telegram-token"
                      type={showToken ? 'text' : 'password'}
                      value={tokenDraft}
                      onChange={(event) => {
                        setTokenDraft(event.target.value);
                        if (tgPhase === 'error') {
                          setTgPhase('idle');
                          setTgError(null);
                        }
                      }}
                      placeholder="123456789:ABCdef…"
                      autoComplete="off"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      dir="ltr"
                      disabled={tgChecking}
                    />
                    <button
                      type="button"
                      className="secret-toggle"
                      onClick={() => setShowToken((value) => !value)}
                      aria-label={showToken ? 'Hide bot token' : 'Show bot token'}
                      title={showToken ? 'Hide token' : 'Show token'}
                    >
                      {showToken ? <EyeOffIcon size={17} /> : <EyeIcon size={17} />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    className="button-primary settings-save"
                    disabled={!tokenDraftClean || tgChecking}
                  >
                    {tgChecking ? (
                      <>
                        <span className="mini-spinner" aria-hidden="true" />
                        Checking…
                      </>
                    ) : (
                      'Connect'
                    )}
                  </button>
                </div>

                {tgError && (
                  <div className="settings-status is-error" role="alert">
                    <span className="settings-status-icon" aria-hidden="true">
                      <AlertIcon size={15} />
                    </span>
                    <div className="settings-status-text">
                      <p>{tgError}</p>
                    </div>
                  </div>
                )}

                <ol className="tg-steps">
                  <li>
                    Open{' '}
                    <a href="https://t.me/BotFather" target="_blank" rel="noreferrer noopener">
                      @BotFather <ExternalIcon size={11} />
                    </a>{' '}
                    in Telegram and send <code>/newbot</code>.
                  </li>
                  <li>
                    Follow the prompts, then copy the token it gives you (it looks like{' '}
                    <code>123456789:ABCdef…</code>).
                  </li>
                  <li>
                    Paste it above and press <strong>Connect</strong>, then send <code>/start</code>{' '}
                    to your new bot so Folio can learn your chat.
                  </li>
                </ol>
              </form>
            )}

            <div className="settings-section-foot">
              <p className="settings-note">
                <LockIcon size={14} />
                <span>
                  The token and your chat id are stored only in this browser. Lookups are sent from
                  this browser directly to Telegram.
                </span>
              </p>
            </div>
          </section>
        </div>

        <footer className="settings-foot">
          <p>
            <LockIcon size={14} />
            Keys stay in this browser’s local storage.
          </p>
          <button type="button" className="button-secondary settings-done" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
