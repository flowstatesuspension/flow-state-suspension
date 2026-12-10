import { supabase } from './supabase'
import { DEFAULT_BRANDS, PUBLIC_BRAND_EXCLUDE } from '../constants'

/**
 * Which brands the public booking form offers, and in what order.
 *
 * The workshop's own brand list lives in this browser's storage, where the
 * booking page cannot reach it: that page runs on a customer's phone with no
 * login. So the list the public sees is published to a table, and Settings is
 * what publishes it.
 */

/** Push the workshop's list to the table the booking form reads. */
export async function publishBrands(brands, bookingBrands) {
  const rows = brands.map((name, i) => ({
    name,
    sort_order: i,
    on_booking: bookingBrands.includes(name),
    updated_at: new Date().toISOString(),
  }))

  const { error } = await supabase.from('public_brands').upsert(rows, { onConflict: 'name' })
  if (error) {
    throw new Error(error.code === 'PGRST205' || error.code === '42P01'
      ? 'Run supabase-brands.sql in the SQL editor first.'
      : error.message)
  }

  // A brand deleted in Settings should stop being offered, not linger.
  const { data: existing } = await supabase.from('public_brands').select('name')
  const gone = (existing || []).map(r => r.name).filter(n => !brands.includes(n))
  if (gone.length) await supabase.from('public_brands').delete().in('name', gone)
}

/**
 * The booking form's list. Falls back to what it used to do — brands seen on
 * real units, plus the standing list — so the form keeps working before the
 * table exists, and never ends up with nothing to offer.
 */
export async function fetchPublicBrands(catalogueBrands = []) {
  const { data, error } = await supabase
    .from('public_brands')
    .select('name, on_booking, sort_order')
    .order('sort_order')

  if (!error && data?.length) {
    const chosen = data.filter(b => b.on_booking).map(b => b.name)
    if (chosen.length) return chosen
  }

  return [...new Set([...catalogueBrands, ...DEFAULT_BRANDS])]
    .filter(b => b && !PUBLIC_BRAND_EXCLUDE.includes(b))
    .sort((a, b) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))
}
