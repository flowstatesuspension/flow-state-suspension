import { supabase } from './supabase'
import { DEFAULT_BRANDS, PUBLIC_BRAND_EXCLUDE } from '../constants'

/**
 * Which brands the public booking form offers, and in what order.
 *
 * The workshop's brand list lives in this browser's storage, where the booking
 * page cannot reach it: that page runs on a customer's phone with no login. It
 * goes through public_settings, the same key/value table the turnaround days
 * already use — one row, one list, no new table to create.
 */

const KEY = 'booking_brands'

/** Push the workshop's list, in its order, to where the booking form reads. */
export async function publishBrands(brands, bookingBrands) {
  const list = brands.filter(b => bookingBrands.includes(b))
  const { error } = await supabase
    .from('public_settings')
    .upsert({ key: KEY, value: JSON.stringify(list), updated_at: new Date().toISOString() },
            { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return list
}

/**
 * The booking form's list. Falls back to what it used to do — brands seen on
 * real units, plus the standing list — so the form keeps working before
 * anything has been published, and never ends up with nothing to offer.
 */
export async function fetchPublicBrands(catalogueBrands = []) {
  const { data } = await supabase
    .from('public_settings').select('value').eq('key', KEY).maybeSingle()

  try {
    const list = JSON.parse(data?.value || 'null')
    if (Array.isArray(list) && list.length) return list.filter(Boolean)
  } catch { /* a value we cannot read is the same as none */ }

  return [...new Set([...catalogueBrands, ...DEFAULT_BRANDS])]
    .filter(b => b && !PUBLIC_BRAND_EXCLUDE.includes(b))
    .sort((a, b) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))
}
