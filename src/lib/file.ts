/** Returns true when the PDF signature appears near the start of the file. */
export function looksLikePdf(bytes: ArrayBuffer): boolean {
  const limit = Math.min(bytes.byteLength, 1024);
  if (limit < 5) return false;
  const view = new Uint8Array(bytes, 0, limit);
  for (let i = 0; i <= view.length - 5; i += 1) {
    if (
      view[i] === 0x25 && // %
      view[i + 1] === 0x50 && // P
      view[i + 2] === 0x44 && // D
      view[i + 3] === 0x46 && // F
      view[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/** Stable content fingerprint used as the cache key and the reading-position key. */
export async function fingerprintPdf(bytes: ArrayBuffer): Promise<string> {
  if (globalThis.crypto?.subtle) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes.slice(0));
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    } catch {
      // Fall through to the non-cryptographic fingerprint below.
    }
  }

  // Fallback for non-secure contexts where SubtleCrypto is unavailable.
  const view = new Uint8Array(bytes);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < view.length; i += 1) {
    h1 = Math.imul(h1 ^ view[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ view[i], 0x85ebca6b) >>> 0;
  }
  return `local-${view.length.toString(16)}-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
