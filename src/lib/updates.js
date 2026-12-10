/**
 * Noticing when this tab is running a build the server has replaced.
 *
 * The service worker serves the shell it cached, and that shell asks for
 * chunk filenames with the old build's hashes. Those files are gone, so the
 * server answers with index.html instead — and a lazily loaded feature dies
 * with "'text/html' is not a valid JavaScript MIME type". The page looks fine
 * until the moment you need the part that never loaded.
 */

/** The main script this tab is actually running. */
function runningScript() {
  const el = document.querySelector('script[type="module"][src]')
  return el ? new URL(el.getAttribute('src'), location.origin).pathname : null
}

/** The main script the server is serving right now. */
async function deployedScript() {
  const res = await fetch(`/index.html?stamp=${Date.now()}`, { cache: 'no-store' })
  if (!res.ok) return null
  const html = await res.text()
  return html.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1] ?? null
}

/** True when the server has moved on from what this tab is running. */
export async function isStale() {
  try {
    const [mine, theirs] = await Promise.all([runningScript(), deployedScript()])
    return Boolean(mine && theirs && mine !== theirs)
  } catch {
    return false
  }
}

/**
 * Take the new build. Dropping the worker and its caches first, because a
 * plain reload is answered by the same stale shell that caused the problem.
 */
export async function reloadForUpdate() {
  try {
    const regs = await navigator.serviceWorker?.getRegistrations?.() ?? []
    await Promise.all(regs.map(r => r.unregister()))
    const keys = await caches?.keys?.() ?? []
    await Promise.all(keys.map(k => caches.delete(k)))
  } catch { /* nothing to clear is fine */ }
  location.reload()
}

/**
 * Fires when a lazily loaded chunk fails — the symptom above, caught as it
 * happens rather than left as an error message inside a feature.
 */
export function onChunkError(handler) {
  const fromVite = () => handler()
  const fromWindow = e => {
    const text = String(e?.reason?.message || e?.message || '')
    if (/dynamically imported module|Importing a module script failed|valid JavaScript MIME type/i.test(text)) handler()
  }
  window.addEventListener('vite:preloadError', fromVite)
  window.addEventListener('unhandledrejection', fromWindow)
  window.addEventListener('error', fromWindow)
  return () => {
    window.removeEventListener('vite:preloadError', fromVite)
    window.removeEventListener('unhandledrejection', fromWindow)
    window.removeEventListener('error', fromWindow)
  }
}
