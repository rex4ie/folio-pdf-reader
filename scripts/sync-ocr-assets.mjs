/**
 * Copies the Tesseract.js browser worker, WASM core and English traineddata
 * from node_modules into public/ocr so OCR is served from our own origin and
 * works offline (and on static hosts such as Vercel) with no CDN dependency.
 *
 * Run after upgrading tesseract.js / tesseract.js-core / @tesseract.js-data:
 *   npm run sync:ocr
 */
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js'],
  // Only the LSTM-only builds are needed (createWorker uses OEM.LSTM_ONLY).
  [
    'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
    'public/ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js',
  ],
  [
    'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
    'public/ocr/core/tesseract-core-simd-lstm.wasm.js',
  ],
  [
    'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
    'public/ocr/core/tesseract-core-lstm.wasm.js',
  ],
  [
    'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
    'public/ocr/lang/eng.traineddata.gz',
  ],
];

let copied = 0;
for (const [from, to] of files) {
  const source = join(root, from);
  const target = join(root, to);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  copied += 1;
  const kb = Math.round(statSync(target).size / 1024);
  console.log(`ocr asset: ${relative(root, target)} (${kb} kB)`);
}
console.log(`Synced ${copied} OCR assets.`);
