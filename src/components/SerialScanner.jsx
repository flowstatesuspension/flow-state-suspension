import { useEffect, useRef, useState } from 'react'
import { reloadForUpdate } from '../lib/updates'

/**
 * Read a serial from the barcode on the unit, using the phone's camera.
 *
 * Fox and RockShox print the serial as a barcode beside the printed digits,
 * and reading that is exact where typing a long alphanumeric off a scratched
 * sticker is not. The decoder is a few hundred kilobytes, so it is fetched the
 * first time the camera is opened rather than carried by every page load.
 *
 * Nothing is uploaded: the frames stay in the phone and only the decoded text
 * comes back.
 */
export default function SerialScanner({ onFound, onClose }) {
  const videoRef = useRef(null)
  const controlsRef = useRef(null)
  const trackRef = useRef(null)
  const [error, setError] = useState(null)
  const [starting, setStarting] = useState(true)
  const [torch, setTorch] = useState(false)
  const [canTorch, setCanTorch] = useState(false)
  const [zoom, setZoom] = useState(null)      // null when the camera has no zoom
  const [patient, setPatient] = useState(false)
  const [stale, setStale] = useState(false)

  // After a while with nothing read, say so: a sticker with no barcode looks
  // exactly like one the camera cannot focus on, and both leave you staring.
  useEffect(() => {
    if (starting || error) return
    const t = setTimeout(() => setPatient(true), 9000)
    return () => clearTimeout(t)
  }, [starting, error])

  function applyTrack(patch) {
    const track = trackRef.current
    if (!track) return
    track.applyConstraints({ advanced: [patch] }).catch(() => {})
  }

  useEffect(() => {
    let cancelled = false

    async function start() {
      try {
        const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ])
        if (cancelled) return

        // Only the formats these stickers actually use, and told to work
        // harder on each frame: a shorter list means more attempts a second
        // on the ones that matter.
        const hints = new Map([
          [DecodeHintType.POSSIBLE_FORMATS, [
            BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF,
            BarcodeFormat.DATA_MATRIX, BarcodeFormat.QR_CODE,
          ]],
          [DecodeHintType.TRY_HARDER, true],
        ])
        // The stream is opened here rather than left to the decoder, so the
        // track is ours to focus, zoom and light before a frame is read. Asked
        // the decoder for it instead, it only arrives once decoding is under
        // way — and on a quick read, not before the sheet has closed.
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        })
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return }

        const track = stream.getVideoTracks()[0]
        trackRef.current = track || null
        const caps = track?.getCapabilities?.() || {}
        if (caps.focusMode?.includes('continuous')) {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
        }
        if (caps.zoom) {
          const start = Math.min(caps.zoom.max ?? 1, Math.max(caps.zoom.min ?? 1, 2))
          setZoom({ ...caps.zoom, value: start })
          track.applyConstraints({ advanced: [{ zoom: start }] }).catch(() => {})
        }
        setCanTorch(Boolean(caps.torch))
        setStarting(false)

        const reader = new BrowserMultiFormatReader(hints)
        controlsRef.current = await reader.decodeFromStream(
          stream,
          videoRef.current,
          (result, err, controls) => {
            if (!result || cancelled) return
            const text = result.getText?.() ?? String(result)
            if (!text) return
            controls.stop()
            navigator.vibrate?.(40)
            onFound(text.trim())
          },
        )
        if (cancelled) controlsRef.current?.stop()
      } catch (e) {
        if (cancelled) return
        setStarting(false)
        // The decoder is fetched on demand, so this is where a stale build
        // shows itself: the chunk it asks for is gone and the server answers
        // with the page instead.
        if (/dynamically imported|MIME type|Importing a module script/i.test(String(e?.message))) {
          setStale(true)
          return
        }
        setError(
          e?.name === 'NotAllowedError'
            ? 'The camera is blocked for this site. Allow it in Settings → Safari → Camera, then try again.'
            : e?.name === 'NotFoundError'
              ? 'No camera on this device.'
              : e?.message || 'The camera would not start.',
        )
      }
    }

    start()
    return () => {
      cancelled = true
      controlsRef.current?.stop()
      // Ours to open, ours to close: the light stays on otherwise.
      trackRef.current?.stop()
    }
  }, [onFound])

  return (
    <div className="fixed inset-0 z-[80] bg-black flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 safe-top shrink-0">
        <p className="text-white font-bold text-sm">Scan the serial</p>
        <button onClick={onClose} className="text-sky-300 font-medium text-sm">Cancel</button>
      </div>

      <div className="flex-1 relative overflow-hidden">
        {/* playsInline is what stops iOS taking the video full screen on its own */}
        <video ref={videoRef} className="absolute inset-0 w-full h-full object-cover"
          playsInline muted autoPlay />

        {/* A window to hold the barcode in, rather than a free-for-all */}
        {!error && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-[78%] h-28 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
          </div>
        )}

        {stale && (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-black/80">
            <div className="text-center">
              <p className="text-sm text-slate-200 leading-relaxed">
                The scanner belongs to a newer version of the app than this one.
              </p>
              <button type="button" onClick={reloadForUpdate}
                className="mt-3 px-4 py-2 rounded-xl bg-sky-500 text-white text-[13px] font-bold">
                Update and try again
              </button>
            </div>
          </div>
        )}

        {!stale && (starting || error) && (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-black/70">
            <p className={`text-center text-sm leading-relaxed ${error ? 'text-red-300' : 'text-slate-300'}`}>
              {error || 'Starting the camera…'}
            </p>
          </div>
        )}
      </div>

      <div className="px-5 py-3 safe-bottom shrink-0 space-y-3">
        {/* Light and zoom, because a barcode on a black fork leg under a bench
            lamp is the normal case, not the exception. */}
        {!error && (canTorch || zoom) && (
          <div className="flex items-center gap-3">
            {canTorch && (
              <button
                type="button"
                onClick={() => { const next = !torch; setTorch(next); applyTrack({ torch: next }) }}
                className={`shrink-0 px-3 py-2 rounded-xl text-[12px] font-bold border ${
                  torch ? 'bg-amber-300 text-slate-900 border-amber-300' : 'bg-white/10 text-white border-white/25'
                }`}
              >
                {torch ? 'Light on' : 'Light'}
              </button>
            )}
            {zoom && (
              <input
                type="range"
                aria-label="Zoom"
                min={zoom.min ?? 1} max={zoom.max ?? 4} step={zoom.step || 0.1}
                value={zoom.value}
                onChange={e => {
                  const value = Number(e.target.value)
                  setZoom(z => ({ ...z, value }))
                  applyTrack({ zoom: value })
                }}
                className="flex-1 accent-sky-400"
              />
            )}
          </div>
        )}

        <p className="text-[12px] text-slate-400 text-center leading-relaxed">
          Hold the barcode on the fork leg or shock body inside the frame.
        </p>

        {patient && !error && (
          <div className="rounded-xl bg-white/10 border border-white/20 p-3">
            <p className="text-[12px] text-slate-200 leading-relaxed">
              Nothing read yet. Try closer, or turn the light on — and if that sticker
              has no barcode, only printed digits, this cannot read it.
            </p>
            <button type="button" onClick={onClose}
              className="mt-2 w-full py-2 rounded-lg bg-white text-slate-900 text-[12px] font-bold">
              Type it instead
            </button>
            <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">
              This reads barcodes, not printed digits. iPhones can read text through
              the Camera app — hold it over the sticker and tap the text when it
              highlights, then paste it in here.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
