import { useEffect, useRef, useState } from 'react'
import { reloadForUpdate } from '../lib/updates'
import { readSerials, cropToGuide, imageFromFile, stripAround, releaseReader } from '../lib/readSerial'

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
  const guideRef = useRef(null)
  const [reading, setReading] = useState(false)
  const [found, setFound] = useState(null)   // { candidates, raw } awaiting a choice
  const [readError, setReadError] = useState(null)
  const photoRef = useRef(null)
  const [source, setSource] = useState(null)   // what the last read actually looked at
  const [photo, setPhoto] = useState(null)    // a still, waiting to be pointed at

  /**
   * Hold on to the photograph and let the serial be pointed out.
   *
   * Reading the whole frame does not work — Tesseract cannot find a line of
   * small text in a big picture, and returns confident nonsense. One tap on
   * the serial turns it into the tight, full-resolution crop that reads in
   * about a tenth of a second.
   */
  async function openPhoto(file) {
    if (!file) return
    setReadError(null)
    try {
      const loaded = await imageFromFile(file)
      setPhoto(loaded)
    } catch (e) {
      setReadError(e?.message || 'That photo could not be opened.')
    } finally {
      if (photoRef.current) photoRef.current.value = ''
    }
  }

  async function readAt(event) {
    if (!photo) return
    const box = event.currentTarget.getBoundingClientRect()
    const point = event.touches?.[0] ?? event.changedTouches?.[0] ?? event
    const fraction = {
      x: (point.clientX - box.left) / box.width,
      y: (point.clientY - box.top) / box.height,
    }
    setReading(true)
    setReadError(null)
    try {
      const strip = stripAround(photo.img, fraction)
      const result = await readSerials(strip)
      setSource({ kind: 'photo', width: photo.width, height: photo.height, raw: result.raw })
      if (!result.candidates.length) {
        setReadError('Nothing readable there. Tap directly on the serial, or take a closer photo.')
      } else {
        setFound(result)
      }
    } catch (e) {
      setReadError(e?.message || 'Could not read that.')
    } finally {
      setReading(false)
    }
  }


  /**
   * Read the text inside the guide box.
   *
   * On demand rather than continuously: recognising a frame takes a second or
   * two on a phone, and doing it over and over would heat the thing up and
   * still only be right about the frame you happened to be steady on.
   */
  async function readText() {
    const video = videoRef.current
    const box = guideRef.current?.getBoundingClientRect()
    if (!video || !box) return
    setReading(true)
    setReadError(null)
    try {
      const canvas = cropToGuide(video, box)
      if (!canvas) throw new Error('The camera has not started yet.')
      const result = await readSerials(canvas)
      const live = trackRef.current?.getSettings?.() || {}
      setSource({ kind: 'live', width: live.width || video.videoWidth, height: live.height || video.videoHeight, raw: result.raw })
      if (!result.candidates.length) {
        setReadError('Nothing readable in the frame. Fill it with the serial and hold still.')
      } else {
        setFound(result)
      }
    } catch (e) {
      setReadError(/dynamically imported|MIME type/i.test(String(e?.message))
        ? 'The text reader belongs to a newer version of the app than this one.'
        : e?.message || 'Could not read that.')
    } finally {
      setReading(false)
    }
  }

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
          // Ask for everything the camera has. Measured against blurred captures,
      // resolution mattered more than any other change: at 720p a soft focus
      // read 1 serial in 5 correctly, at 1080p all 5. "ideal" is best-effort,
      // so a camera that cannot manage it simply gives what it can.
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 3840 },
        height: { ideal: 2160 },
      },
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
      photo?.release?.()
      controlsRef.current?.stop()
      // Ours to open, ours to close: the light stays on otherwise.
      trackRef.current?.stop()
      releaseReader()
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
            <div ref={guideRef}
              className="w-[78%] h-28 rounded-xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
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

      {photo && !found && (
        <div className="absolute inset-0 z-10 bg-black flex flex-col">
          <div className="flex-1 relative overflow-hidden" onClick={readAt}>
            <img src={photo.img.src} alt="" className="absolute inset-0 w-full h-full object-contain" />
            {reading && (
              <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                <p className="text-white text-[14px] font-semibold">Reading…</p>
              </div>
            )}
          </div>
          <div className="px-5 py-3 safe-bottom space-y-2 shrink-0">
            <p className="text-[13px] text-white text-center font-semibold">Tap the serial</p>
            <p className="text-[11px] text-slate-400 text-center leading-relaxed">
              Pinch to zoom first if it is small. Reading the whole photo does not work —
              it needs to know which line to look at.
            </p>
            {readError && <p className="text-[12px] text-amber-300 text-center">{readError}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={() => { photo.release?.(); setPhoto(null); setReadError(null) }}
                className="flex-1 py-2.5 rounded-xl bg-white/10 border border-white/20 text-white text-[13px] font-semibold">
                Back
              </button>
              <button type="button" onClick={() => photoRef.current?.click()}
                className="flex-1 py-2.5 rounded-xl bg-white text-slate-900 text-[13px] font-bold">
                Another photo
              </button>
            </div>
          </div>
        </div>
      )}

      {found && (
        <div className="absolute inset-0 z-10 bg-black/85 flex flex-col justify-end">
          <div className="bg-slate-900 rounded-t-2xl p-4 safe-bottom">
            <p className="text-white font-bold text-sm">Is this it?</p>
            <p className="text-[11px] text-slate-400 mt-0.5 mb-3">
              Read off the sticker — check it against the unit before saving.
            </p>
            <div className="space-y-2">
              {found.candidates.map(text => (
                <button key={text} type="button"
                  onClick={() => { navigator.vibrate?.(30); photo?.release?.(); onFound(text) }}
                  className="w-full rounded-xl bg-white/10 border border-white/20 px-3 py-2.5 text-left active:bg-white/20">
                  <span className="font-mono text-[15px] text-white tracking-wide break-all">{text}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2 mt-3">
              <button type="button" onClick={() => { setFound(null); setReadError(null) }}
                className="flex-1 py-2.5 rounded-xl bg-white/10 border border-white/20 text-white text-[13px] font-semibold">
                Try again
              </button>
              <button type="button" onClick={onClose}
                className="flex-1 py-2.5 rounded-xl bg-white text-slate-900 text-[13px] font-bold">
                Type it instead
              </button>
            </div>
          </div>
        </div>
      )}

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

        {!error && !stale && (
          <>
            <input ref={photoRef} type="file" accept="image/*" capture="environment"
              className="hidden" onChange={e => openPhoto(e.target.files?.[0])} />
            <button type="button" onClick={() => photoRef.current?.click()} disabled={reading}
              className="w-full py-3 rounded-xl bg-white text-slate-900 text-[14px] font-bold active:bg-slate-200 disabled:opacity-50">
              Photograph the serial
            </button>
            <button type="button" onClick={readText} disabled={reading || starting}
              className="w-full py-2 rounded-xl bg-white/10 border border-white/20 text-white text-[13px] font-semibold active:bg-white/20 disabled:opacity-50">
              Read from the preview
            </button>
          </>
        )}

        {readError && <p className="text-[12px] text-amber-300 text-center leading-relaxed">{readError}</p>}

        <p className="text-[12px] text-slate-400 text-center leading-relaxed">
          The photo uses the proper camera and reads far better. A barcode is picked
          up on its own, without either button.
        </p>

        {source && (
          <p className="text-[10px] text-slate-500 text-center leading-relaxed">
            Last read: {source.kind === 'photo' ? 'photo' : 'preview'} {source.width}×{source.height}
            {source.raw ? ` — saw “${source.raw.replace(/\s+/g, ' ').slice(0, 40)}”` : ' — saw nothing'}
          </p>
        )}

        {patient && !error && (
          <div className="rounded-xl bg-white/10 border border-white/20 p-3">
            <p className="text-[12px] text-slate-200 leading-relaxed">
              No barcode spotted. Most Fox and RockShox serials are printed text —
              line it up and tap <b>Read the serial</b>.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
