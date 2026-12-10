/**
 * Read a serial off a photo of the sticker.
 *
 * Fox and RockShox print serials as text, not barcodes, so the barcode reader
 * never sees them. This is a text recogniser instead: slow enough that it runs
 * on a frame you choose rather than continuously, and fallible enough that
 * what it reads is shown for checking rather than written straight in.
 *
 * The engine is fetched on first use and cached by the browser after that.
 */

let workerPromise = null

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      // Tesseract is CommonJS. Bundlers disagree about where that lands
      // under a dynamic import — some synthesise named exports, some put the
      // whole module object on .default. Take whichever is there.
      const mod = await import('tesseract.js')
      const { createWorker, PSM, OEM } = mod.default ?? mod
      // Served from here, not a CDN: this gets used on a bench, and the
      // moment you need it is the moment the signal is worst. Same reason the
      // cards are a file rather than a lookup.
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr',
        langPath: '/ocr',
        gzip: true,
      })
      await worker.setParameters({
        // Serials are upper case letters and digits. Telling it so stops
        // "S" becoming "5" half the time, and rules out punctuation entirely.
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-',
        // The guide box is a thin band holding one line. Telling it that beats
        // SPARSE_TEXT, which goes looking for scattered text that is not there.
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        // Without this it guesses the resolution and warns; a crop blown up
        // for reading is about this.
        user_defined_dpi: '300',
      })
      return worker
    })().catch(e => { workerPromise = null; throw e })
  }
  return workerPromise
}

/** Let the engine go when the camera closes — it holds real memory. */
export async function releaseReader() {
  const pending = workerPromise
  workerPromise = null
  try { (await pending)?.terminate?.() } catch { /* already gone */ }
}

const CLEAN = /[^A-Z0-9-]/g

/**
 * Candidate serials from an image, best first.
 *
 * A serial is the longest run of letters and digits on the sticker; the rest
 * is "SERIAL NO", a date, a size. Ranked by length, because that is the one
 * thing that reliably separates a serial from the words around it.
 */
export async function readSerials(source) {
  const worker = await getWorker()
  const { data } = await worker.recognize(source)

  const raw = String(data?.text || '').trim()

  const seen = new Set()
  const candidates = []
  for (const token of raw.toUpperCase().split(/\s+/)) {
    const text = token.replace(CLEAN, '')
    // A digit somewhere is what separates a serial from the words printed
    // around it — SERIAL NO, MODEL, the brand. Fox and RockShox serials all
    // carry digits; a word with none is a label.
    if (text.length < 5 || !/[0-9]/.test(text) || seen.has(text)) continue
    seen.add(text)
    candidates.push(text)
  }

  candidates.sort((a, b) => b.length - a.length)
  return {
    candidates: candidates.slice(0, 6),
    confidence: Math.round(data?.confidence ?? 0),
    raw,
  }
}

/**
 * The part of the frame inside the guide box, enlarged.
 *
 * Tesseract reads small text poorly, and a serial in a 1280-wide frame is
 * small. Cropping to what the person lined up and scaling it up is most of
 * the difference between a result and a shrug.
 */
export function cropToGuide(video, guideRect) {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) return null

  // Both rectangles are in viewport coordinates. The guide has to be measured
  // against the video's own top-left, not the page's, or every crop is off by
  // however far down the screen the video happens to sit.
  const view = video.getBoundingClientRect()
  const left = guideRect.left - view.left
  const top = guideRect.top - view.top

  // object-cover scales the frame to fill the box and loses the overflow, so
  // the visible frame is inset by half of what did not fit.
  const scale = Math.max(view.width / vw, view.height / vh)
  const offsetX = (vw * scale - view.width) / 2
  const offsetY = (vh * scale - view.height) / 2

  const sx = (left + offsetX) / scale
  const sy = (top + offsetY) / scale
  const sw = guideRect.width / scale
  const sh = guideRect.height / scale

  // Aim for a band about this tall. At 720p the crop is small and wants
  // enlarging; at 4K it already has the detail and blowing it up further only
  // makes a slower, no better picture.
  const TARGET_HEIGHT = 420
  const zoom = Math.min(4, Math.max(1, TARGET_HEIGHT / sh))

  const out = document.createElement('canvas')
  out.width = Math.round(sw * zoom)
  out.height = Math.round(sh * zoom)
  const ctx = out.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, out.width, out.height)

  // No thresholding here on purpose. Tesseract binarises the image itself,
  // and measured against blurred low-contrast captures, every attempt of mine
  // to help — a contrast stretch, an Otsu threshold — read worse than handing
  // it the plain crop. Upscaling is the only preprocessing that earns its place.
  return out
}

