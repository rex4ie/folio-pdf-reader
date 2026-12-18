const MAX_WORD_CHARS = 160;
const MAX_SENTENCE_CHARS = 600;

export function normalizeWhitespace(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Cleans up a browser selection so it can be used as the looked-up word/phrase. */
export function tidySelectedText(raw: string): string {
  const dehyphenated = raw.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2');
  return normalizeWhitespace(dehyphenated)
    .replace(/^[\s"'“”‘’([{<]+/, '')
    .replace(/[\s"'“”‘’)\]}>,.;:!?]+$/, '')
    .trim();
}

export function clipWord(word: string): string {
  return word.length > MAX_WORD_CHARS ? `${word.slice(0, MAX_WORD_CHARS - 1).trimEnd()}…` : word;
}

function preparePageText(text: string): string {
  return normalizeWhitespace(text.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, '$1$2'));
}

function compact(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}

/**
 * Finds the sentence that contains the selected text inside a page's text.
 * Falls back to the selection itself when the page text can't be aligned
 * (for example when a PDF's text layer spans words in an unusual order).
 */
export function extractSentence(pageText: string, selection: string): string {
  const prepared = preparePageText(pageText);
  const rawNeedle = normalizeWhitespace(selection);
  const needle = rawNeedle
    .replace(/^[\s"'“”‘’([{<]+/, '')
    .replace(/[\s"'“”‘’)\]}>,.;:!?]+$/, '');
  if (!prepared || !rawNeedle) return rawNeedle;

  let index = prepared.indexOf(rawNeedle);
  let length = rawNeedle.length;

  if (index < 0 && needle) {
    index = prepared.indexOf(needle);
    length = needle.length;
  }
  if (index < 0) {
    index = prepared.toLowerCase().indexOf(rawNeedle.toLowerCase());
  }
  if (index < 0 && needle) {
    index = prepared.toLowerCase().indexOf(needle.toLowerCase());
  }

  // Some PDFs split words across text items. Try a compact, whitespace-free
  // match and map the match back to the original text as a last resort.
  if (index < 0) {
    const compactPrepared = compact(prepared);
    const compactNeedle = compact(rawNeedle);
    const compactIndex = compactNeedle ? compactPrepared.indexOf(compactNeedle) : -1;
    if (compactIndex >= 0) {
      let seen = 0;
      let start = -1;
      let end = -1;
      for (let i = 0; i < prepared.length; i += 1) {
        if (/\s/.test(prepared[i])) continue;
        if (start < 0 && seen === compactIndex) start = i;
        seen += 1;
        if (seen === compactIndex + compactNeedle.length) {
          end = i + 1;
          break;
        }
      }
      if (start >= 0 && end > start) {
        index = start;
        length = end - start;
      }
    }
  }

  if (index < 0) return rawNeedle;

  const endIndex = Math.min(prepared.length, index + length);
  const prefix = prepared.slice(0, index);
  const boundary = /[.!?…؟]["'”’)\]]*\s+/g;
  let start = 0;
  let match: RegExpExecArray | null;
  while ((match = boundary.exec(prefix)) !== null) {
    start = match.index + match[0].length;
  }

  let end = prepared.length;
  const selectedPart = prepared.slice(index, endIndex).trim();
  if (!/[.!?…؟]["'”’)\]]*$/.test(selectedPart)) {
    const tail = prepared.slice(endIndex);
    const endMatch = /[.!?…؟]["'”’)\]]*(?=\s|$)/.exec(tail);
    if (endMatch) end = endIndex + endMatch.index + endMatch[0].length;
  } else {
    end = endIndex;
  }

  let sentence = prepared.slice(start, end).trim();
  if (sentence.length > MAX_SENTENCE_CHARS) {
    const relativeIndex = Math.max(0, index - start);
    const half = Math.floor(MAX_SENTENCE_CHARS / 2);
    let from = Math.max(0, relativeIndex - half);
    let to = Math.min(sentence.length, from + MAX_SENTENCE_CHARS);
    if (to - from < MAX_SENTENCE_CHARS) from = Math.max(0, to - MAX_SENTENCE_CHARS);
    if (from > 0) {
      const space = sentence.indexOf(' ', from);
      if (space > -1 && space < relativeIndex) from = space + 1;
    }
    if (to < sentence.length) {
      const space = sentence.lastIndexOf(' ', to);
      if (space > relativeIndex + 20) to = space;
    }
    sentence = `${from > 0 ? '…' : ''}${sentence.slice(from, to).trim()}${to < sentence.length ? '…' : ''}`;
  }

  return sentence || rawNeedle;
}
