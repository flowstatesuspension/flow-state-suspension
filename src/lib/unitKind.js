/**
 * Telling a fork from a shock by what it is called.
 *
 * Two places need this and they need different things from it. Postage wants
 * an answer every time, because a parcel has to be some size, and a fork is
 * the safer guess. The spec cards want the truth or nothing: filtering a
 * lookup on a wrong guess hides the very card you need, which is worse than
 * showing a few too many.
 */

export const SHOCK_HINTS = /(shock|dpx|dps|dhx|float\s*x|\bx2\b|super\s*deluxe|\bdeluxe\b|vivid|monarch|kage|\bttx\b|air\s*can|inline)/i
export const FORK_HINTS = /(fork|\b3[2468]\b|\b40\b|pike|lyrik|zeb|yari|revelation|\bsid\b|boxxer|mezzer|mastodon|helm|ribbon|durolux|\bz1\b|\bz2\b)/i

/**
 * 'fork', 'shock', or null when the name does not say.
 *
 * Null matters: "Ultimate" or a bare serial tells us nothing, and a card for
 * the wrong half of the catalogue is better than no card at all.
 */
export function guessKind(text) {
  const s = String(text || '')
  const shock = SHOCK_HINTS.test(s)
  const fork = FORK_HINTS.test(s)
  if (shock && !fork) return 'shock'
  if (fork && !shock) return 'fork'
  return null
}
