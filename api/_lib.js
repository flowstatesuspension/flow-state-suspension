/**
 * Shared by the API functions. The leading underscore keeps Vercel from
 * serving this as an endpoint of its own.
 */

/**
 * These endpoints spend money — postage at Royal Mail, tokens at Anthropic —
 * so neither is open to the internet: the caller has to hold a live Work State
 * session. Asking Supabase to identify the token avoids keeping a JWT secret
 * in two places.
 */
export async function signedIn(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return false
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anon) return false
  try {
    const res = await fetch(`${url}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    })
    return res.ok
  } catch {
    return false
  }
}

export const readBody = req =>
  (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
