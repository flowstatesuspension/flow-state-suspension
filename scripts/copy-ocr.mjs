#!/usr/bin/env node
/**
 * Put the text recogniser's engine in public/ before a build.
 *
 * Tesseract fetches these from a CDN by default, at the moment you ask it to
 * read something — which in a workshop is exactly when the signal is worst.
 * Served from our own origin they are cached with everything else and work
 * with no network at all.
 *
 * Three of the six engine builds are copied, not all: the worker asks for
 * relaxed-SIMD first, falls back to plain SIMD, then to neither, and which
 * one it lands on is the browser's business, not ours. The other three are
 * for Tesseract's legacy engine, which we do not use.
 *
 * All three together are 11 MB on the server. A device downloads whichever
 * single one it picked, about 3.7 MB, plus the language data, and then has
 * it cached.
 */
import { copyFileSync, mkdirSync, existsSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

const OUT = 'public/ocr'
mkdirSync(OUT, { recursive: true })

const files = [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
]

let total = 0
for (const [from, to] of files) {
  if (!existsSync(from)) {
    console.error(`copy-ocr: missing ${from} — run npm install`)
    process.exit(1)
  }
  const target = join(OUT, to)
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(from, target)
  total += statSync(target).size
}

const lang = join(OUT, 'eng.traineddata.gz')
if (!existsSync(lang)) {
  console.error(`copy-ocr: ${lang} is missing — it is committed, not generated`)
  process.exit(1)
}
total += statSync(lang).size
console.log(`${OUT}: ${files.length + 1} files, ${(total / 1024 / 1024).toFixed(1)} MB`)
