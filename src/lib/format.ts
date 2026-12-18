export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** UI-friendly document title: strips a trailing ".pdf" for display. */
export function pdfTitle(name: string): string {
  const trimmed = name.trim() || 'Untitled PDF';
  return trimmed.replace(/\.pdf$/i, '') || trimmed;
}

export function formatZoom(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

export function shortcutLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl O';
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? '⌘O' : 'Ctrl O';
}

export type DocTone = 'sage' | 'apricot' | 'clay' | 'sky' | 'lilac';

const TONES: DocTone[] = ['sage', 'apricot', 'clay', 'sky', 'lilac'];

/** Deterministic colour accent for a document tile. */
export function docTone(id: string): DocTone {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return TONES[hash % TONES.length];
}
