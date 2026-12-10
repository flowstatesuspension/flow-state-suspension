import { useEffect, useRef, useState } from 'react'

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
  const [error, setError] = useState(null)
  const [starting, setStarting] = useState(true)

  useEffect(() => {
    let cancelled = false

    async function start() {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser')
        if (cancelled) return
        const reader = new BrowserMultiFormatReader()
        controlsRef.current = await reader.decodeFromConstraints(
          // The back camera, and a frame big enough to resolve the thin bars
          // on a fork sticker.
          { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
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
        else setStarting(false)
      } catch (e) {
        if (cancelled) return
        setStarting(false)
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
    return () => { cancelled = true; controlsRef.current?.stop() }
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

        {(starting || error) && (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-black/70">
            <p className={`text-center text-sm leading-relaxed ${error ? 'text-red-300' : 'text-slate-300'}`}>
              {error || 'Starting the camera…'}
            </p>
          </div>
        )}
      </div>

      <div className="px-5 py-4 safe-bottom shrink-0">
        <p className="text-[12px] text-slate-400 text-center leading-relaxed">
          Hold the barcode on the fork leg or shock body inside the frame.
          <span className="block mt-1 text-slate-500">
            No barcode? Cancel, then long-press the serial box and choose Scan Text.
          </span>
        </p>
      </div>
    </div>
  )
}
