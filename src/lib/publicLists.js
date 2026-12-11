import { supabase } from './supabase'
import { DEFAULT_BRANDS, PUBLIC_BRAND_EXCLUDE } from '../constants'

/**
 * What the public booking form offers, and in what order.
 *
 * The workshop's lists live in this browser's storage, where the booking page
 * cannot reach them: that page runs on a customer's phone with no login. Both
 * go through public_settings, the key/value table the turnaround days already
 * use — a row each, no table to create.
 */

const BRANDS_KEY = 'booking_brands'
const MODELS_KEY = 'booking_models'
const LISTS_KEY = 'workshop_lists'

/**
 * public_settings is a key/value table, and more than the booking lists live
 * in it now. These two are the way in for anything else that has to follow
 * the workshop from one device to the next.
 */
export { put as putShared, get as getShared }

async function put(key, value) {
  const { error } = await supabase
    .from('public_settings')
    .upsert({ key, value: JSON.stringify(value), updated_at: new Date().toISOString() },
            { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return value
}

async function get(key) {
  const { data } = await supabase.from('public_settings').select('value').eq('key', key).maybeSingle()
  try { return JSON.parse(data?.value || 'null') } catch { return null }
}

// ── The workshop's own copy ──────────────────────────────────────────────────

/**
 * Brands and models, including the ones customers never see.
 *
 * Settings live in each browser's own storage, so the laptop and the phone
 * were keeping separate lists — a brand added on one was missing on the other,
 * and whichever was opened last published its own idea of the list over the
 * booking form. This row is the shared copy both devices read on load.
 */
export const publishWorkshopLists = lists => put(LISTS_KEY, {
  brands: lists.brands ?? [],
  bookingBrands: lists.bookingBrands ?? [],
  models: lists.models ?? {},
  bookingModels: lists.bookingModels ?? {},
})

export async function fetchWorkshopLists() {
  const lists = await get(LISTS_KEY)
  return lists && Array.isArray(lists.brands) && lists.brands.length ? lists : null
}

const union = (first = [], second = []) => [...first, ...second.filter(x => !first.includes(x))]

/**
 * Combine the shared copy with whatever this device already had.
 *
 * Adopting the shared copy wholesale once deleted seven brands: a phone that
 * had never seen them wrote its shorter list, and the laptop took it. So the
 * shared copy sets the order and nothing is ever dropped — a name this device
 * knows and the shared copy does not goes on the end, and gets published back.
 *
 * The cost is that removing a brand on one device does not remove it on the
 * other; it comes back on the next load and has to be removed there too.
 * Losing a name is worse than keeping one too long.
 */
export function mergeLists(shared, local = {}) {
  const brands = union(shared.brands, local.brands)
  const models = { ...(shared.models || {}) }
  for (const [brand, list] of Object.entries(local.models || {})) {
    models[brand] = union(models[brand], list)
  }

  const bookingModels = { ...(shared.bookingModels || {}) }
  for (const [brand, list] of Object.entries(local.bookingModels || {})) {
    bookingModels[brand] = union(bookingModels[brand], list)
  }

  return {
    brands,
    // A brand only this device knows is offered unless it says otherwise.
    bookingBrands: union(shared.bookingBrands, (local.bookingBrands || []).filter(
      b => !(shared.brands || []).includes(b))),
    models,
    bookingModels,
  }
}

/** Did merging add anything the shared copy was missing? */
export const listsDiffer = (merged, shared) =>
  JSON.stringify(merged.brands) !== JSON.stringify(shared.brands) ||
  JSON.stringify(merged.models) !== JSON.stringify(shared.models || {})

// ── Brands ───────────────────────────────────────────────────────────────────

/** Push the workshop's list, in its order, to where the booking form reads. */
export const publishBrands = (brands, bookingBrands) =>
  put(BRANDS_KEY, brands.filter(b => bookingBrands.includes(b)))

/**
 * Falls back to what the form used to do — brands seen on real units, plus the
 * standing list — so it keeps working before anything is published and never
 * ends up with nothing to offer.
 */
export async function fetchPublicBrands(catalogueBrands = []) {
  const list = await get(BRANDS_KEY)
  if (Array.isArray(list) && list.length) return list.filter(Boolean)

  return [...new Set([...catalogueBrands, ...DEFAULT_BRANDS])]
    .filter(b => b && !PUBLIC_BRAND_EXCLUDE.includes(b))
    .sort((a, b) => (a === 'Other' ? 1 : b === 'Other' ? -1 : a.localeCompare(b)))
}

// ── Models ───────────────────────────────────────────────────────────────────

/**
 * A brand with no entry here offers everything it has: that is what the form
 * did before any of this, and silence should not empty a dropdown.
 */
export const modelsTicked = (bookingModels, brand, models) =>
  bookingModels?.[brand] ?? models ?? []

/**
 * `{ Fox: ['36', '38'], … }` — only the ticked ones, in the order shown.
 *
 * A brand with models but none ticked is published as an empty list, not left
 * out: leaving it out reads as "nothing said about this brand" and brings all
 * of them back, which is the opposite of unticking them all. Empty means the
 * customer types the model themselves.
 */
export function publishModels(models, bookingModels) {
  const out = {}
  for (const [brand, list] of Object.entries(models || {})) {
    if (brand.startsWith('_deleted_') || !list?.length) continue
    const ticked = modelsTicked(bookingModels, brand, list)
    out[brand] = list.filter(m => ticked.includes(m))
  }
  return put(MODELS_KEY, out)
}

/** The models offered for one brand, falling back to those seen on real units. */
export async function fetchPublicModels(catalogue = []) {
  const published = await get(MODELS_KEY)
  const fromCatalogue = {}
  for (const row of catalogue) {
    if (!row.brand || !row.model) continue
    ;(fromCatalogue[row.brand] ||= new Set()).add(row.model)
  }

  return brand => {
    const list = published?.[brand]
    // An empty list is an answer; a missing one is not.
    if (Array.isArray(list)) return list
    return [...(fromCatalogue[brand] || [])].sort((a, b) => a.localeCompare(b))
  }
}
