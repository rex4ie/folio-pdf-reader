import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  isOpenRouterError,
  lookupPersianMeaning,
  needsSettingsFix,
} from '../lib/ai';
import { MIN_EMBEDDED_CHARS, loadCachedOcrPage } from '../lib/ocr';
import {
  formatLookupMessage,
  isTelegramError,
  sendTelegramMessage,
  telegramErrorMessage,
  telegramNeedsReconnect,
} from '../lib/telegram';
import { clipWord, extractSentence, tidySelectedText } from '../lib/text';
import type { AppSettings, LookupResult, SettingsSection } from '../lib/types';
import {
  AlertIcon,
  CheckIcon,
  KeyIcon,
  RefreshIcon,
  SendIcon,
  SparkleIcon,
  XIcon,
} from './Icons';

interface LookupLayerProps {
  doc: PDFDocumentProxy;
  /** SHA-256 id of the document — used to read cached OCR text for sentences. */
  docId: string;
  stageRef: RefObject<HTMLDivElement | null>;
  scrollerRef: RefObject<HTMLDivElement | null>;
  settings: AppSettings;
  /** True while a modal is open or the reader should ignore pointer/keyboard input. */
  disabled: boolean;
  /** Changes whenever zoom changes; closes any open popup. */
  resetKey: string | number;
  onOpenSettings: (section: SettingsSection) => void;
}

interface SelectionAnchor {
  /** Horizontal centre of the selection, relative to the reader stage. */
  cx: number;
  top: number;
  bottom: number;
}

type LookupPhase = 'loading' | 'success' | 'error';
type SendPhase = 'idle' | 'sending' | 'sent' | 'error';

interface LookupPopup {
  id: number;
  word: string;
  sentence: string;
  anchor: SelectionAnchor;
  phase: LookupPhase;
  result: LookupResult | null;
  error: { message: string; needsSettings: boolean } | null;
  /** The OpenRouter key used for the current attempt ('' when no key was saved). */
  triedKey: string;
  sendPhase: SendPhase;
  sendError: string | null;
  sendNeedsSettings: boolean;
}

const SHEET_BREAKPOINT = 600;
const POPUP_MAX_WIDTH = 400;
const POPUP_MARGIN = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function elementOf(node: Node): Element | null {
  if (node.nodeType === Node.ELEMENT_NODE) return node as Element;
  return node.parentElement;
}

export function LookupLayer({
  doc,
  docId,
  stageRef,
  scrollerRef,
  settings,
  disabled,
  resetKey,
  onOpenSettings,
}: LookupLayerProps) {
  const [popup, setPopup] = useState<LookupPopup | null>(null);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const popupRef = useRef<LookupPopup | null>(null);
  const popupElRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings);
  const disabledRef = useRef(disabled);
  const onOpenSettingsRef = useRef(onOpenSettings);

  popupRef.current = popup;
  settingsRef.current = settings;
  disabledRef.current = disabled;
  onOpenSettingsRef.current = onOpenSettings;

  const requestSeqRef = useRef(0);
  const openSeqRef = useRef(0);
  const lookupAbortRef = useRef<AbortController | null>(null);
  const sendAbortRef = useRef<AbortController | null>(null);
  const pageTextRef = useRef(new Map<string, Promise<string>>());
  const loadingSinceRef = useRef(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pointerDownInReaderRef = useRef(false);
  const interactingWithPopupRef = useRef(false);

  const handlersRef = useRef<{ evaluateSelection: () => void; closePopup: () => void }>({
    evaluateSelection: () => {},
    closePopup: () => {},
  });

  /* ------------------------------ page text ------------------------------- */

  const loadPageText = (pageNumber: number): Promise<string> => {
    const cache = pageTextRef.current;
    const cacheKey = `${docId}:${pageNumber}`;
    const existing = cache.get(cacheKey);
    if (existing) return existing;

    const promise = (async () => {
      let embedded = '';
      try {
        const page = await doc.getPage(pageNumber);
        const content = await page.getTextContent();
        embedded = content.items
          .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
          .join(' ');
      } catch (error) {
        console.warn('[folio] Could not read page text for sentence context', error);
      }

      const embeddedChars = embedded.replace(/\s+/g, '').length;
      // Scanned pages have no embedded text (or only a stray page number);
      // use the local OCR text that powers the selectable overlay instead.
      if (embeddedChars >= MIN_EMBEDDED_CHARS) return embedded;

      try {
        const ocr = await loadCachedOcrPage(docId, pageNumber);
        if (ocr?.text && ocr.text.replace(/\s+/g, '').length > embeddedChars) {
          return ocr.text;
        }
      } catch (error) {
        console.warn('[folio] Could not read OCR text for sentence context', error);
      }
      return embedded;
    })();

    cache.set(cacheKey, promise);
    return promise;
  };

  /* ----------------------------- popup lifecycle -------------------------- */

  const closePopup = () => {
    openSeqRef.current += 1;
    requestSeqRef.current += 1;
    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    sendAbortRef.current?.abort();
    sendAbortRef.current = null;
    if (popupRef.current !== null) {
      popupRef.current = null;
      setPopup(null);
    }
  };

  const startLookup = async (id: number, word: string, sentence: string, key: string) => {
    lookupAbortRef.current?.abort();
    const controller = new AbortController();
    lookupAbortRef.current = controller;
    loadingSinceRef.current = Date.now();

    setPopup((previous) =>
      previous && previous.id === id
        ? {
            ...previous,
            phase: 'loading',
            result: null,
            error: null,
            triedKey: key,
            sendPhase: 'idle',
            sendError: null,
            sendNeedsSettings: false,
          }
        : previous,
    );

    try {
      const result = await lookupPersianMeaning({
        word,
        sentence,
        apiKey: key,
        model: settingsRef.current.lookupModel,
        signal: controller.signal,
      });
      if (controller.signal.aborted || lookupAbortRef.current !== controller) return;
      lookupAbortRef.current = null;
      setPopup((previous) =>
        previous && previous.id === id
          ? { ...previous, phase: 'success', result, error: null }
          : previous,
      );
    } catch (error) {
      if (controller.signal.aborted || lookupAbortRef.current !== controller) return;
      lookupAbortRef.current = null;
      if (isOpenRouterError(error) && error.code === 'aborted') return;

      const info = isOpenRouterError(error)
        ? { message: error.message, needsSettings: needsSettingsFix(error) }
        : {
            message: 'The lookup failed for an unexpected reason. Please try again.',
            needsSettings: false,
          };

      setPopup((previous) =>
        previous && previous.id === id
          ? { ...previous, phase: 'error', result: null, error: info }
          : previous,
      );
    }
  };

  const evaluateSelection = async () => {
    if (disabledRef.current) return;

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;

    const raw = selection.toString();
    if (!raw.trim()) return;

    const range = selection.getRangeAt(0);
    const startEl = elementOf(range.startContainer);
    const endEl = elementOf(range.endContainer);
    const startLayer = startEl?.closest('.textLayer, .ocrLayer');
    const endLayer = endEl?.closest('.textLayer, .ocrLayer');
    // Only selections inside a PDF text layer (or local OCR layer) are looked up.
    if (!startLayer || !endLayer) return;

    const shell = startLayer.closest('.page-shell') as HTMLElement | null;
    const pageNumber = Number(shell?.dataset.page ?? '0');
    const stage = stageRef.current;
    if (!stage) return;

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const stageRect = stage.getBoundingClientRect();
    const anchor: SelectionAnchor = {
      cx: rect.left + rect.width / 2 - stageRect.left,
      top: rect.top - stageRect.top,
      bottom: rect.bottom - stageRect.top,
    };

    const tidy = tidySelectedText(raw);
    if (!tidy) return;
    const word = clipWord(tidy);

    openSeqRef.current += 1;
    const openToken = openSeqRef.current;

    const pageText = pageNumber > 0 ? await loadPageText(pageNumber) : '';
    if (openToken !== openSeqRef.current || disabledRef.current) return;

    const sentence = extractSentence(pageText, tidy);

    // Selecting the exact same text again should not restart the lookup.
    const current = popupRef.current;
    if (
      current &&
      current.word === word &&
      current.sentence === sentence &&
      Math.abs(current.anchor.cx - anchor.cx) < 2 &&
      Math.abs(current.anchor.top - anchor.top) < 2
    ) {
      return;
    }

    requestSeqRef.current += 1;
    const id = requestSeqRef.current;
    const key = settingsRef.current.openrouterKey;

    lookupAbortRef.current?.abort();
    lookupAbortRef.current = null;
    sendAbortRef.current?.abort();
    sendAbortRef.current = null;

    const next: LookupPopup = {
      id,
      word,
      sentence,
      anchor,
      phase: 'loading',
      result: null,
      error: null,
      triedKey: '',
      sendPhase: 'idle',
      sendError: null,
      sendNeedsSettings: false,
    };
    popupRef.current = next;
    setPopup(next);

    if (key) void startLookup(id, word, sentence, key);
  };

  handlersRef.current.evaluateSelection = () => {
    void evaluateSelection();
  };
  handlersRef.current.closePopup = closePopup;

  /* ------------------------------ selection events ------------------------ */

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      const popupEl = popupElRef.current;
      if (popupEl && target && popupEl.contains(target)) {
        interactingWithPopupRef.current = true;
        pointerDownInReaderRef.current = false;
        return;
      }

      interactingWithPopupRef.current = false;
      const scroller = scrollerRef.current;
      const inReader = Boolean(
        target &&
          scroller &&
          scroller.contains(target) &&
          target.closest('.textLayer, .ocrLayer'),
      );
      pointerDownInReaderRef.current = inReader;

      if (!inReader && popupRef.current && !disabledRef.current) {
        handlersRef.current.closePopup();
      }
    };

    const handlePointerUp = () => {
      if (!pointerDownInReaderRef.current) return;
      pointerDownInReaderRef.current = false;
      if (disabledRef.current) return;
      // Let the browser finish updating the selection before reading it.
      window.setTimeout(() => {
        if (!disabledRef.current) handlersRef.current.evaluateSelection();
      }, 0);
    };

    const handlePointerCancel = () => {
      pointerDownInReaderRef.current = false;
    };

    const handleSelectionChange = () => {
      if (interactingWithPopupRef.current) return;
      if (pointerDownInReaderRef.current) return;
      const selection = window.getSelection();
      const collapsed =
        !selection ||
        selection.isCollapsed ||
        selection.rangeCount === 0 ||
        !selection.toString().trim();
      if (collapsed && popupRef.current && !disabledRef.current) {
        handlersRef.current.closePopup();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (disabledRef.current || !event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      window.setTimeout(() => {
        if (!disabledRef.current) handlersRef.current.evaluateSelection();
      }, 0);
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerCancel, true);
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerCancel, true);
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('keyup', handleKeyUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape closes the popup before anything else handles the key.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (disabledRef.current || !popupRef.current) return;
      event.stopPropagation();
      handlersRef.current.closePopup();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  // Scrolling the document moves the anchor away from the popup.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const handleScroll = () => {
      if (popupRef.current && !disabledRef.current) handlersRef.current.closePopup();
    };

    scroller.addEventListener('scroll', handleScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', handleScroll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track the stage size so the popup can hug its selection and flip above it.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const update = () => {
      const rect = stage.getBoundingClientRect();
      const width = Math.round(rect.width * 10) / 10;
      const height = Math.round(rect.height * 10) / 10;
      setStageSize((previous) =>
        Math.abs(previous.width - width) < 1 && Math.abs(previous.height - height) < 1
          ? previous
          : { width, height },
      );
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close the popup when the page layout changes (zoom).
  const resetRef = useRef(resetKey);
  useEffect(() => {
    if (resetRef.current === resetKey) return;
    resetRef.current = resetKey;
    handlersRef.current.closePopup();
  }, [resetKey]);

  // If the key is added, removed or replaced while the popup is open, react
  // immediately: "no key" panels start working as soon as a key is saved, and
  // key errors retry automatically with the new key. Changing the lookup model
  // reruns the open lookup with the newly chosen model.
  const prevKeyRef = useRef(settings.openrouterKey);
  const prevModelRef = useRef(settings.lookupModel);
  useEffect(() => {
    const previousKey = prevKeyRef.current;
    const previousModel = prevModelRef.current;
    prevKeyRef.current = settings.openrouterKey;
    prevModelRef.current = settings.lookupModel;
    const keyChanged = previousKey !== settings.openrouterKey;
    const modelChanged = previousModel !== settings.lookupModel;
    if (!keyChanged && !modelChanged) return;

    const current = popupRef.current;
    if (!current) return;

    if (!settings.openrouterKey) {
      if (!keyChanged) return;
      lookupAbortRef.current?.abort();
      lookupAbortRef.current = null;
      setPopup((previousPopup) =>
        previousPopup && previousPopup.id === current.id
          ? {
              ...previousPopup,
              phase: 'loading',
              result: null,
              error: null,
              triedKey: '',
              sendPhase: 'idle',
              sendError: null,
              sendNeedsSettings: false,
            }
          : previousPopup,
      );
      return;
    }

    if (keyChanged ? current.triedKey !== settings.openrouterKey : modelChanged) {
      void startLookup(current.id, current.word, current.sentence, settings.openrouterKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.openrouterKey, settings.lookupModel]);

  // When the Telegram link is disconnected or changed, clear a stale send
  // error so the panel reflects the new connection state.
  const telegramSignature = `${settings.telegram.token}|${settings.telegram.chatId ?? ''}`;
  const prevTelegramRef = useRef(telegramSignature);
  useEffect(() => {
    if (prevTelegramRef.current === telegramSignature) return;
    prevTelegramRef.current = telegramSignature;

    const current = popupRef.current;
    if (!current || current.sendPhase === 'idle' || current.sendPhase === 'sending') return;
    if (current.sendPhase === 'sent' && settings.telegram.chatId !== null) return;

    sendAbortRef.current?.abort();
    sendAbortRef.current = null;
    setPopup((previous) =>
      previous && previous.id === current.id
        ? { ...previous, sendPhase: 'idle', sendError: null, sendNeedsSettings: false }
        : previous,
    );
  }, [telegramSignature, settings.telegram.chatId]);

  // Abort any in-flight requests when the layer unmounts.
  useEffect(
    () => () => {
      lookupAbortRef.current?.abort();
      sendAbortRef.current?.abort();
    },
    [],
  );

  // Tick a visible counter while a lookup is loading so a slow free model
  // never looks frozen.
  const loadingActive = Boolean(popup && popup.phase === 'loading' && settings.openrouterKey);
  const loadingId = popup?.id ?? 0;
  useEffect(() => {
    if (!loadingActive) return undefined;
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - loadingSinceRef.current) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [loadingActive, loadingId]);

  /* -------------------------------- placement ------------------------------ */

  const sheetMode = stageSize.width > 0 && stageSize.width < SHEET_BREAKPOINT;

  useLayoutEffect(() => {
    const node = popupElRef.current;
    if (!node || !popup) return;

    let frame = 0;

    const position = () => {
      const stage = stageRef.current;
      const el = popupElRef.current;
      if (!stage || !el) return;

      const stageRect = stage.getBoundingClientRect();
      if (stageRect.width < SHEET_BREAKPOINT) {
        el.style.left = '';
        el.style.top = '';
        el.style.width = '';
        el.style.maxHeight = '';
        return;
      }

      const width = Math.min(POPUP_MAX_WIDTH, Math.max(240, stageRect.width - 24));
      const height = el.offsetHeight;
      const maxLeft = Math.max(POPUP_MARGIN, stageRect.width - width - POPUP_MARGIN);
      const left = clamp(popup.anchor.cx - width / 2, POPUP_MARGIN, maxLeft);

      const below = popup.anchor.bottom + 12;
      const above = popup.anchor.top - height - 12;
      let top: number;
      if (below + height <= stageRect.height - 10) {
        top = below;
      } else if (above >= 10) {
        top = above;
      } else {
        top = Math.max(10, Math.min(below, Math.max(10, stageRect.height - height - 10)));
      }

      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
      el.style.width = `${Math.round(width)}px`;
      el.style.maxHeight = `${Math.max(180, Math.round(stageRect.height - 24))}px`;
    };

    position();

    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(position);
    });
    observer.observe(node);

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popup, stageSize.width, stageSize.height]);

  /* -------------------------------- telegram ------------------------------- */

  const telegram = settings.telegram;
  const telegramConnected = Boolean(telegram.token && telegram.chatId !== null);

  const handleSendTelegram = async () => {
    const current = popupRef.current;
    if (!current || current.phase !== 'success' || !current.result) return;

    const link = settingsRef.current.telegram;
    if (!link.token || link.chatId === null) {
      onOpenSettingsRef.current('telegram');
      return;
    }
    if (current.sendPhase === 'sending' || current.sendPhase === 'sent') return;

    const id = current.id;
    sendAbortRef.current?.abort();
    const controller = new AbortController();
    sendAbortRef.current = controller;

    setPopup((previous) =>
      previous && previous.id === id
        ? { ...previous, sendPhase: 'sending', sendError: null, sendNeedsSettings: false }
        : previous,
    );

    try {
      await sendTelegramMessage(
        link.token,
        link.chatId,
        formatLookupMessage(current.result),
        controller.signal,
      );
      if (controller.signal.aborted || sendAbortRef.current !== controller) return;
      sendAbortRef.current = null;
      setPopup((previous) =>
        previous && previous.id === id
          ? { ...previous, sendPhase: 'sent', sendError: null, sendNeedsSettings: false }
          : previous,
      );
    } catch (error) {
      if (controller.signal.aborted || sendAbortRef.current !== controller) return;
      sendAbortRef.current = null;
      if (isTelegramError(error) && error.code === 'aborted') return;
      const needsSettings = telegramNeedsReconnect(error);
      const message = telegramErrorMessage(error);
      setPopup((previous) =>
        previous && previous.id === id
          ? {
              ...previous,
              sendPhase: 'error',
              sendError: message,
              sendNeedsSettings: needsSettings,
            }
          : previous,
      );
    }
  };

  /* --------------------------------- render -------------------------------- */

  if (!popup) return null;

  const noKey = !settings.openrouterKey;
  const result = popup.result;
  const showWord = !noKey || Boolean(popup.word);

  return (
    <div
      ref={popupElRef}
      className={`lookup-pop${sheetMode ? ' is-sheet' : ''}`}
      role="dialog"
      aria-label={`Persian lookup for ${popup.word}`}
    >
      <header className="lookup-head">
        <span className="lookup-eyebrow">
          <SparkleIcon size={13} />
          Persian lookup
        </span>
        <button
          type="button"
          className="lookup-close"
          onClick={closePopup}
          aria-label="Close lookup"
          title="Close"
        >
          <XIcon size={16} />
        </button>
      </header>

      {showWord && (
        <div className="lookup-word-row">
          <h3 className="lookup-word" dir="auto">
            {popup.word}
          </h3>
          {!noKey && popup.phase === 'success' && result?.cached && (
            <span className="lookup-badge" title="Saved from an earlier lookup">
              Cached
            </span>
          )}
        </div>
      )}

      {noKey ? (
        <>
          <div className="lookup-nokey">
            <span className="lookup-nokey-icon" aria-hidden="true">
              <KeyIcon size={20} />
            </span>
            <div>
              <strong>Connect OpenRouter to translate</strong>
              <p>
                Add your API key in Settings to see the Persian meaning of this word and its
                sentence. The key stays in this browser only.
              </p>
            </div>
          </div>
          <div className="lookup-actions-row">
            <button
              type="button"
              className="button-primary lookup-button"
              onClick={() => onOpenSettings('openrouter')}
            >
              <KeyIcon size={16} />
              Open Settings
            </button>
          </div>
          <p className="lookup-hint">
            Folio will look this selection up automatically once the key is saved.
          </p>
        </>
      ) : popup.phase === 'loading' ? (
        <div className="lookup-loading" role="status" aria-live="polite">
          <p className="lookup-loading-line">
            <span className="mini-spinner is-dark" aria-hidden="true" />
            <span>Looking up the word and its sentence…</span>
            {elapsedSec >= 1 && (
              <span className="lookup-timer" aria-hidden="true">
                {elapsedSec}s
              </span>
            )}
          </p>
          <div className="lookup-skeleton" aria-hidden="true">
            <span style={{ width: '82%' }} />
            <span style={{ width: '64%' }} />
            <span style={{ width: '90%' }} />
            <span style={{ width: '72%' }} />
          </div>
          <div className="lookup-loading-foot">
            <p className="lookup-hint">
              {elapsedSec >= 20
                ? settings.lookupModel === 'fast'
                  ? 'The fast model is still thinking — you can cancel and try again.'
                  : 'Free models are busy right now — still trying. You can cancel and try again.'
                : settings.lookupModel === 'fast'
                  ? 'Using DeepSeek V4.1 Flash with your OpenRouter key — usually a few seconds.'
                  : 'Free models can take 10–30 seconds to answer.'}
            </p>
            <button type="button" className="text-link lookup-cancel" onClick={closePopup}>
              Cancel
            </button>
          </div>
        </div>
      ) : popup.phase === 'error' && popup.error ? (
        <div className="lookup-error" role="alert">
          <div className="lookup-error-row">
            <span className="lookup-error-icon" aria-hidden="true">
              <AlertIcon size={17} />
            </span>
            <p>{popup.error.message}</p>
          </div>
          <div className="lookup-actions-row">
            <button
              type="button"
              className="button-secondary button-compact"
              onClick={() => {
                const key = settingsRef.current.openrouterKey;
                if (key) void startLookup(popup.id, popup.word, popup.sentence, key);
              }}
            >
              <RefreshIcon size={15} />
              Try again
            </button>
            {popup.error.needsSettings && (
              <button
                type="button"
                className="button-primary button-compact"
                onClick={() => onOpenSettings('openrouter')}
              >
                <KeyIcon size={15} />
                Open Settings
              </button>
            )}
          </div>
        </div>
      ) : result ? (
        <>
          <div className="lookup-result">
            <section className="lookup-block">
              <span className="lookup-label">Word meaning</span>
              <p className="lookup-fa" lang="fa" dir="rtl">
                {result.wordMeaning}
              </p>
            </section>

            <section className="lookup-block">
              <span className="lookup-label">Sentence</span>
              <p className="lookup-sentence" dir="auto">
                {result.sentence}
              </p>
            </section>

            <section className="lookup-block">
              <span className="lookup-label">Sentence meaning</span>
              <p className="lookup-fa" lang="fa" dir="rtl">
                {result.sentenceMeaning}
              </p>
            </section>
          </div>

          <footer className="lookup-foot">
            <button
              type="button"
              className={`lookup-telegram is-${popup.sendPhase}`}
              onClick={() => void handleSendTelegram()}
              disabled={popup.sendPhase === 'sending' || popup.sendPhase === 'sent'}
            >
              {popup.sendPhase === 'sending' ? (
                <>
                  <span className="mini-spinner" aria-hidden="true" />
                  Sending to Telegram…
                </>
              ) : popup.sendPhase === 'sent' ? (
                <>
                  <CheckIcon size={16} />
                  Sent to your Telegram
                </>
              ) : (
                <>
                  <SendIcon size={16} />
                  Send it to my Telegram
                </>
              )}
            </button>

            {popup.sendPhase === 'error' && popup.sendError && (
              <p className="lookup-send-error" role="alert">
                {popup.sendError}
                {popup.sendNeedsSettings && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => onOpenSettings('telegram')}
                    >
                      Open Settings
                    </button>
                  </>
                )}
              </p>
            )}

            {popup.sendPhase === 'idle' && !telegramConnected && (
              <p className="lookup-send-hint">
                Connect a Telegram bot in Settings to send lookups to yourself.{' '}
                <button
                  type="button"
                  className="text-link"
                  onClick={() => onOpenSettings('telegram')}
                >
                  Connect
                </button>
              </p>
            )}
          </footer>
        </>
      ) : null}
    </div>
  );
}
