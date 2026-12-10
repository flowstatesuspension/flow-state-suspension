import { useEffect, useState } from 'react'
import { isStale, onChunkError, reloadForUpdate } from '../lib/updates'

/**
 * One tap to take a new build.
 *
 * Shown when the server is serving a different build from the one this tab is
 * running, or the moment a lazily loaded chunk fails — which is the same thing
 * noticed later and more painfully.
 */
export default function UpdateBar() {
  const [show, setShow] = useState(false)
  const [reloading, setReloading] = useState(false)

  useEffect(() => {
    let cancelled = false
    const reveal = () => { if (!cancelled) setShow(true) }

    isStale().then(stale => { if (stale) reveal() })
    const stopListening = onChunkError(reveal)

    // And on the way back from the lock screen, when a deploy may have landed
    // while the phone was in a pocket.
    const onVisible = () => {
      if (document.visibilityState === 'visible') isStale().then(s => s && reveal())
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => { cancelled = true; stopListening(); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  if (!show) return null

  return (
    <div className="fixed left-0 right-0 bottom-0 z-[90] safe-bottom px-3 pb-3 pointer-events-none">
      <div className="pointer-events-auto mx-auto max-w-md flex items-center gap-3 rounded-2xl bg-slate-900 text-white px-4 py-3 shadow-xl">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold leading-tight">A newer version is ready</p>
          <p className="text-[11px] text-slate-400 leading-snug">
            This one is running an older build — some things will not load until you take it.
          </p>
        </div>
        <button
          onClick={() => { setReloading(true); reloadForUpdate() }}
          disabled={reloading}
          className="shrink-0 px-3 py-2 rounded-xl bg-sky-500 active:bg-sky-600 text-white text-[13px] font-bold disabled:opacity-60"
        >
          {reloading ? 'Updating…' : 'Reload'}
        </button>
      </div>
    </div>
  )
}
