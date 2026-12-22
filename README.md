# Folio — a local-first PDF reader

Folio is a private, local-first web PDF reader. Open a PDF from your device, keep it in the
browser's local cache, and come back to the exact place you stopped reading — even after closing
the tab or restarting the browser.

There is no Folio backend, no account, and no upload. Your PDFs never leave your device; the only
network traffic is optional: Persian lookups sent from your browser directly to OpenRouter, and
messages sent directly to Telegram when you ask Folio to. Scanned pages are recognized locally by
OCR running in the browser, so page images are never sent anywhere.

## What's included

- **Open any local PDF** with the file picker, `Ctrl+O` / `⌘O`, or by dragging a file anywhere onto
  the window.
- **Local cache** — the PDF binary is stored in IndexedDB, keyed by a SHA-256 fingerprint of its
  contents. Opening the same file again reuses the cached copy and its reading position.
- **Reading-position memory** — Folio stores a zoom-independent anchor (page + position within that
  page) and restores it on reload, on switching documents, and when the last document is
  auto-resumed at launch.
- **Library sidebar** — every cached document with page count, size, page progress, and a progress
  bar. Documents can be removed (cached binary, metadata, and reading position together) after a
  confirmation.
- **Comfortable reading** — continuous scrolling, lazily rendered pages, a selectable text layer,
  fit-width mode, zoom presets, and `+` / `-` / `0` keyboard shortcuts.
- **Reading colour filters** — Original, Reading (warm yellow paper), Inverted, and Grayscale,
  applied to the page with CSS and remembered between sessions. On narrow screens the picker opens
  as a bottom sheet.
- **Local OCR for scanned PDFs** — image-only pages are recognized in the browser with Tesseract.js
  (WASM). Recognized words become a transparent, selectable layer over the page so they can be
  highlighted and looked up, and the OCR text is used as sentence context. Toggle it with **OCR
  on/off** in the reader toolbar. No page image leaves the device.
- **Persian word & sentence lookup** — with an OpenRouter API key, select any word in a PDF and a
  popup shows the Persian meaning of the word as used in its sentence, the original sentence, and
  a Persian translation of the whole sentence. Pick **Fast** (DeepSeek V4.1 Flash through your
  OpenRouter credit; usually 1–3 seconds) or **Free** (`openrouter/free`; slower) in Settings.
- **Lookup cache** — answers are cached in IndexedDB, so looking up the same word in the same
  sentence again is instant, costs no request, and is marked "Cached".
- **Send to Telegram** — connect your own Telegram bot and press **Send it to my Telegram** in the
  lookup popup to receive the word, its meaning, the sentence, and its Persian translation in your
  chat.
- **Thoughtful edge cases** — password-protected PDFs, damaged files, files that fail to cache,
  drag-and-drop overlay, toasts, responsive mobile drawer, OCR progress/retry states, and inline
  help for API and bot-token problems.

## Getting started

Requirements: Node.js 20.19+ (or 22.12+) and npm.

```bash
npm install
npm run dev
```

Open the URL printed by Vite (by default <http://localhost:5173>).

| Script              | Purpose                                                            |
| ------------------- | ------------------------------------------------------------------ |
| `npm run dev`       | Start the Vite dev server with HMR                                 |
| `npm run build`     | Sync OCR assets, type-check, and build the production bundle       |
| `npm run preview`   | Serve the production build locally                                 |
| `npm run typecheck` | Run TypeScript in `--noEmit` mode                                  |
| `npm run sync:ocr`  | Copy Tesseract worker, WASM cores, and English data into `public/` |

`npm run build` runs `sync:ocr` automatically through npm's `prebuild` hook, so a fresh checkout
and Vercel both get the OCR assets without extra steps. Run `npm run sync:ocr` manually after
upgrading `tesseract.js`, `tesseract.js-core`, or `@tesseract.js-data/eng`.

The production build uses relative asset URLs, so `dist/` can be served from any sub-path by a
static file server. It cannot be opened directly with `file://` because browsers block ES modules
on that protocol.

## Reading colour filters

The filter button in the reader toolbar (or the colour control on mobile) switches between:

| Filter        | Effect                                                                 |
| ------------- | ---------------------------------------------------------------------- |
| **Original**  | No change                                                              |
| **Reading**   | Warm yellow-paper tint with slightly softer contrast for long reading  |
| **Inverted**  | Light text on a dark background                                        |
| **Grayscale** | Removes colour                                                         |

The chosen filter is stored in `localStorage` (`folio.v1.prefs.filter`) and restored on the next
visit. PDF page rendering is untouched — only a CSS `filter` and a stage backdrop are used, so
selection, lookup popups, and zoom continue to work with every filter.

## Scanned PDFs and local OCR

Image-only (“scanned”) PDFs have no embedded text for PDF.js to expose, so Folio adds a local OCR
pass for those pages:

1. After a page renders, Folio counts the non-whitespace characters in its PDF.js text layer. Pages
   with fewer than 48 characters (a pure scan, or a scan with only a stray page number or header)
   are treated as scanned.
2. When such a page is actually in view (at least ~140 px inside the reader viewport) and **OCR
   on** is active, Folio renders it to a temporary offscreen canvas at roughly 2000 px on the long
   edge and queues it for Tesseract.js. One shared worker recognizes pages one at a time, so
   scrolling quickly never starts several WASM workers at once.
3. Tesseract returns word boxes in canvas coordinates. Folio scales them back to the page's 100%
   PDF coordinates and caches `{ text, words }` per document + page in IndexedDB (`ocr` store).
   Later visits read the cache instantly and recognize each page only once.
4. The page shows a transparent `.ocrLayer` of positioned word spans above the canvas. Dragging
   over them gives normal browser selection with an orange highlight, works with `Shift` +
   arrow keys, and feeds the same lookup popup. The lookup layer also falls back to the cached OCR
   text when it needs the sentence containing a selected word.

Details:

- The **OCR on / OCR off** toolbar button toggles local OCR. The choice is saved in
  `folio.v1.prefs.ocrEnabled`. Turning it off hides the OCR overlay and stops new recognition;
  cached results stay in IndexedDB for when it is turned back on.
- A small chip on the page shows setup/recognition progress. If recognition fails (for example a
  missing asset or the browser blocks WASM), the chip explains that OCR failed and offers
  **Retry**.
- Everything is served from this site: `public/ocr/` contains the Tesseract worker, the LSTM WASM
  cores, and the English traineddata (copied from `node_modules` by `npm run sync:ocr`). There is
  no CDN dependency and the page image never leaves the browser.
- OCR currently recognizes **English** only. Very small print, unusual fonts, or low-quality scans
  may be misread; re-scanning at a higher resolution gives better word boxes. Pages that contain
  nothing recognizable are cached with no words and show no overlay.

## Persian lookups with OpenRouter

1. Create a free API key at <https://openrouter.ai/keys>.
2. Open **Settings** (gear button in the reader toolbar, or the Settings entry at the bottom of the
   library sidebar), paste the key under **OpenRouter API key**, and choose a **Lookup model**:
   **Fast** (default) or **Free** (see the table below).
3. Press **Save key**. The key is saved in this browser immediately and verified in the background
   with `GET /api/v1/key`; the panel reports the key label and usage, or a clear error.
4. In a PDF, select a word with the mouse or by keyboard. Folio extracts the containing sentence
   from the page's text layer (or from cached OCR text on a scanned page) and opens a lookup popup.

| Model              | OpenRouter model id            | Typical time  | Cost and limits                                                                                                                |
| ------------------ | ------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Fast** (default) | `deepseek/deepseek-v4.1-flash` | 1–3 seconds   | Billed to your OpenRouter credit — fractions of a cent per lookup. The Settings key panel shows your remaining credit.          |
| **Free**           | `openrouter/free`              | 10–30 seconds | No model charge, but free models are slower and can be busy. OpenRouter's free tier allows roughly 20 requests/min and 50/day for accounts with under $10 in credits. |

How it works:

- Requests go from the browser to `https://openrouter.ai/api/v1/chat/completions` with the selected
  model id. No proxy or server is involved.
- The model is asked for a strict JSON answer (`wordMeaning`, `sentenceMeaning`) in Persian. Some
  models wrap JSON in Markdown fences or drift on key names, so parsing is lenient.
- Transient errors (connection drops, server errors, embedded provider errors, empty or unreadable
  answers) are retried once automatically. A live timer shows how long the request has been
  running, and a 45-second timeout guards genuinely stuck requests; **Cancel**, closing the popup,
  pressing `Escape`, scrolling, or zooming cancels the in-flight request. The loading copy reflects
  the selected model (Fast: a few seconds; Free: 10–30 seconds).
- Successful answers are cached in IndexedDB keyed by the normalised word + sentence, independent
  of the model. Cached entries are marked **Cached** and never call OpenRouter again, even if you
  switch between Fast and Free.
- Error states explain what happened and link straight to Settings when the key is the problem.
  If the key is replaced or added while a popup is open, the lookup re-runs automatically; changing
  the lookup model also re-runs an open lookup that is not already cached.

Good to know:

- **Fast** uses your OpenRouter credit. If the key runs out of credit you will see OpenRouter's
  credit-limit message in the popup and can switch to **Free** or top up.
- **Free** uses OpenRouter's free model router, which is subject to the free-tier rate limits above
  and can take 10–30 seconds.
- The key is kept in `localStorage` on this device and is sent only to `openrouter.ai`. Remove it
  at any time with **Remove key** in Settings.

## Sending lookups to Telegram

Folio talks to the Telegram Bot API directly from the browser using your own bot.

1. Open [@BotFather](https://t.me/BotFather) in Telegram and send `/newbot`. Follow the prompts and
   copy the token it gives you (it looks like `123456789:ABCdef…`).
2. In Folio, open **Settings → Telegram bot**, paste the token, and press **Connect**.
3. Folio calls `getMe` to check the token and shows the bot's name and username. It then **waits for
   you to send `/start` to the bot**: open the bot's chat with the button in Settings (or search
   for `@your_bot`), press **Start** or send `/start`.
4. Folio long-polls `getUpdates` until that `/start` arrives, learns your private chat id and name,
   and shows **Connected to …**. You can close Settings while waiting — Folio resumes polling when
   you open Settings again, and a pending link survives a page reload.
5. With a lookup popup open, press **Send it to my Telegram**. The bot sends a plain-text message
   containing the word, its Persian meaning, the original sentence, and the Persian translation.

Notes:

- Only messages that are the `/start` command (including `/start@your_bot`) are used to link a
  chat; nothing else is read or stored.
- The bot must not have a webhook set, because Telegram refuses `getUpdates` for webhook bots.
  Folio detects this and explains how to fix it.
- Errors such as a blocked bot, missing chat, revoked token, rate limit, or network failure are
  shown inline, with a shortcut to reconnect in Settings when needed.
- **Disconnect** removes the token and chat id from this browser. **Cancel** while waiting clears
  the pending link.

## How reading position works

Saving raw `scrollTop` would break as soon as the zoom level or sidebar width changes. Instead,
Folio saves an **anchor**:

```ts
interface ReadingPosition {
  page: number;      // zero-based page index containing the anchor
  offset: number;    // 0–1 position of the anchor inside that page
  progress: number;  // 0–1 scroll progress through the whole document
  updatedAt: number;
}
```

- The reading anchor is the point **28% down the viewport**.
- On every scroll animation frame, the anchor is recomputed and written to `localStorage`
  immediately, so closing the tab or switching documents never loses the reader's place. The
  sidebar UI is refreshed on a 350 ms throttle to avoid re-rendering during scrolling.
- On load, the page layout is rebuilt from each page's natural size and the current zoom, then the
  scroll offset that puts the saved anchor back at 28% of the viewport is calculated.
- Changing zoom, toggling fit-width, opening/closing the sidebar, or resizing the window captures the
  current anchor before the layout changes and restores the same anchor afterwards.

## Where data lives

| Storage | Key / database | Contents |
| --- | --- | --- |
| IndexedDB | `folio-cache` v3 → `documents` | `{ id, blob, name, size, cachedAt }` — the PDF binary |
| IndexedDB | `folio-cache` v3 → `lookups` | Cached Persian lookups keyed by word + sentence (newest 500 kept; model-independent) |
| IndexedDB | `folio-cache` v3 → `ocr` | Local OCR results per page: `{ id, docId, pageNumber, width, height, text, words, createdAt }` (newest 600 pages kept; removed with their document) |
| `localStorage` | `folio.v1.library` | Library metadata: `id`, `name`, `size`, `pageCount`, timestamps |
| `localStorage` | `folio.v1.positions` | Reading anchors keyed by document id (bounded to 400 newest entries) |
| `localStorage` | `folio.v1.prefs` | Zoom mode, custom zoom level, colour filter, OCR on/off, and the last active document id |
| `localStorage` | `folio.v1.settings` | OpenRouter API key, lookup model (`fast` or `free`), Telegram bot token, and linked chat id/name |

`localStorage` only ever holds small JSON. Binary PDFs, lookup answers, and OCR results live in
IndexedDB, which has a much larger quota and can store blobs and word boxes without base64
expansion.

At launch, Folio checks that every entry in the library still has a cached binary, then reopens the
last active document if possible. If IndexedDB is unavailable, opening a file still works for the
current session and the interface says so.

**Privacy:** the OpenRouter key and Telegram token sit unencrypted in this browser profile's
`localStorage`, because a static site has no server-side secret store. Use keys you are comfortable
revoking, do not use Folio on shared browser profiles, and clear site data (or use **Remove key** /
**Disconnect**) to delete them. PDFs are never sent to OpenRouter or Telegram — only the selected
word and its sentence are sent for lookup, and only the lookup text is sent to Telegram when you
press the send button. OCR runs entirely on-device, so scanned page images never leave the browser
either.

## Project structure

```text
src/
  main.tsx                  App entry point + font/CSS imports
  App.tsx                   Root state, boot/auto-resume, open/drop flow, settings, toasts, remove dialog
  styles.css                Design tokens and all component styles
  components/
    Reader.tsx              PDF loading, zoom, anchor math, scroll persistence, toolbar, filters, OCR toggle
    PdfPage.tsx             Memoised lazy page renderer (canvas + PDF.js text layer + local OCR overlay)
    LookupLayer.tsx         Text-selection detection, sentence context, lookup popup, Telegram send
    SettingsModal.tsx       OpenRouter key + lookup model + Telegram bot settings, validation and /start waiting flow
    Sidebar.tsx             Library list, progress, open/remove controls, Settings entry
    EmptyState.tsx          Landing / empty-library screen and illustration
    Icons.tsx               Inline SVG icon set and logo mark
  lib/
    types.ts                Shared domain types (settings, prefs, lookup model, OCR page)
    storage.ts              localStorage helpers (library, positions, prefs, settings)
    db.ts                   IndexedDB cache helpers (documents + lookup cache + OCR cache)
    filters.ts              Colour filter catalogue and type guard
    ai.ts                   OpenRouter key check, Persian lookup prompt, model ids, parsing, cache
    ocr.ts                  Tesseract.js worker, OCR queue, page rendering, word-box normalization, cache reads
    telegram.ts             Telegram Bot API client, /start polling, message formatting
    text.ts                 Selection tidy-up, sentence extraction, word clipping
    pdf.ts                  Lazy PDF.js loader and loading-task factory
    file.ts                 PDF signature check and SHA-256 fingerprint
    format.ts               Display formatting helpers
scripts/
  sync-ocr-assets.mjs       Copies Tesseract worker, WASM cores, and English data into public/ocr
public/
  pdfjs/                    PDF.js CMaps, standard fonts, WASM decoders, and ICC profiles
  ocr/                      Tesseract worker, LSTM WASM cores, and eng.traineddata.gz (generated)
  favicon.svg
```

### Rendering pipeline

`pdfjs-dist` is loaded lazily so the landing screen stays small. Each page shell is sized from its
natural PDF dimensions times the current zoom. An `IntersectionObserver` with a 1100 px margin marks
nearby pages as active; only those pages render a canvas and a transparent PDF.js `TextLayer` for
text selection. Canvas resolution is capped at 2× device pixel ratio and an 8192 px edge. Pages that
leave the margin release their canvas buffers and are re-rendered when they come back.

Scanned pages get a second local pass. After the text layer renders, a page with fewer than 48
non-whitespace characters is treated as a scan. A stricter IntersectionObserver (140 px inside the
viewport) ensures only pages the reader is actually looking at are queued, and `src/lib/ocr.ts`
passes them one at a time through a single Tesseract.js worker loaded from `public/ocr/`. The
recognized words are cached in the IndexedDB `ocr` store and drawn as invisible positioned spans
above the canvas in `.ocrLayer`; `LookupLayer.tsx` treats those spans like the PDF.js text layer
and reads the cached OCR text when it needs a scanned page's sentence context.

PDF.js v6 requires CMaps, standard fonts, WASM decoders, and ICC profiles for some documents. These
are copied from `pdfjs-dist` into `public/pdfjs/` so the app has no runtime dependency on a CDN.
PDF.js fetches those assets from inside its web worker, so `src/lib/pdf.ts` converts them (and the
worker URL) to absolute URLs against `document.baseURI`; relative URLs would otherwise resolve
against `/assets/…` and scanned PDFs that rely on the WASM decoders (for example JBIG2 pages) would
render blank. Tesseract's worker/core/language URLs are resolved the same way in `src/lib/ocr.ts`.

## Extending Folio

The code is split along the lines future abilities are likely to need:

- **Reading state** — `ReadingPosition`, anchor calculation, and scroll handling are isolated in
  `Reader.tsx`, so annotations, bookmarks, or outline navigation can share the same anchor model.
- **Persistence** — all browser storage access goes through `src/lib/storage.ts` and `src/lib/db.ts`;
  keys and the IndexedDB schema are versioned (`v1`, `DB_VERSION`). Adding a new cached record type
  means bumping the database version and adding a store.
- **Lookups** — `LookupLayer.tsx` owns only selection and presentation; the provider call, prompt,
  model ids, parsing, retries, and cache live in `src/lib/ai.ts`. Another provider, lookup model, or
  output language can be swapped there without touching the reader.
- **Local OCR** — `src/lib/ocr.ts` hides the Tesseract worker, serial queue, offscreen rendering, and
  word-box coordinate conversion behind `requestPageOcr`. `PdfPage.tsx` only decides when a page is
  scanned/visible and draws the returned words; `scripts/sync-ocr-assets.mjs` lists the local worker
  assets. Adding another language means syncing its traineddata and extending the worker language
  list in `ocr.ts`.
- **Messaging** — `src/lib/telegram.ts` holds token validation, `/start` polling, sending, and
  message formatting; the popup only calls `sendTelegramMessage(formatLookupMessage(...))`.
- **Filters** — `src/lib/filters.ts` is the single list of filters; each entry maps to a CSS filter
  value applied to the page and a stage tint.
- **PDF access** — `src/lib/pdf.ts` owns the PDF.js module, worker, and asset configuration.
  Per-page work (text extraction, search, thumbnails) can build on the loaded document proxy and
  `PdfPage` without touching the library/cache layer.
- **UI shell** — `App.tsx` owns only cross-cutting concerns (library, active document, file intake,
  settings, dialogs, toasts). The sidebar and reader are separate components with explicit props.

## Deploying to Vercel (free tier)

Folio is a static Vite site with no server functions or environment variables.

1. Push this repository to GitHub.
2. In the Vercel dashboard choose **Add New… → Project** and import the repository.
3. Vercel detects **Vite** automatically. Keep the defaults:
   - Build command: `npm run build`
   - Output directory: `dist`
   - Install command: `npm install`
4. Deploy. Every push to `main` produces a new production deployment, and pull requests get preview
   URLs.

No `vercel.json` is required. Because `vite.config.ts` sets `base: './'` and PDF.js/OCR assets are
served from `public/pdfjs` and `public/ocr`, the same build also works on any static host or
sub-path. The `prebuild` script refreshes `public/ocr` from `node_modules` during Vercel's build, so
there is nothing extra to configure.

After deployment, open the Vercel URL, add your OpenRouter key and Telegram bot token in Settings,
choose Fast or Free for lookups, and allow a moment for the fonts, PDF.js worker, and (on a scanned
PDF) the OCR assets to load on the first visit.

## Current scope and limits

- One document is open at a time. Dropping several files opens the first and shows a notice.
- Password-protected PDFs ask for the password each time they are opened; passwords are never
  stored. The encrypted file itself is still cached locally like any other PDF.
- A file that looks like a PDF but cannot be parsed is removed from the library automatically and
  reported with a toast plus an error card.
- If the browser refuses to cache a file (for example, storage is full), the PDF still opens for
  the current session and the interface marks it as "This session only".
- Cached PDFs, OCR results, lookup results, reading positions, and settings are tied to the current
  browser profile and origin. Clearing site data removes them. Removing a document from the library
  also deletes its OCR pages.
- Local OCR is English-only and depends on scan quality; it runs while the page is visible and can
  take a couple of seconds the first time each scanned page is viewed. Recognized text is cached so
  revisiting a page is instant.
- Persian lookups need network access to OpenRouter. **Fast** uses your OpenRouter credit and can
  fail if the key has no credit; **Free** depends on free models, which can be slow, busy, or
  rate-limited. Folio retries once and otherwise asks you to try again.
- Telegram linking and sending need network access to `api.telegram.org`, and browsers must be
  able to reach it directly (some networks block Telegram). A bot with an active webhook cannot be
  linked through `getUpdates`.
