import { supabase } from './supabase'
import { SHOCK_HINTS, FORK_HINTS } from './unitKind'

/**
 * Client side of the Click & Drop integration. Every call goes through our own
 * /api/clickdrop function — the Royal Mail key lives there, never here.
 */

async function call(payload) {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) throw new Error('Sign in again to use Click & Drop.')

  const res = await fetch('/api/clickdrop', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  })

  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch {
    // HTML back means the request never reached the function — `npm run dev`
    // serves the app without any of this.
    throw new Error('Click & Drop only works on the deployed app, not the dev server.')
  }
  if (!res.ok) throw new Error(data?.error || `Click & Drop failed (${res.status}).`)
  return data
}

export const listServices = opts => call({ action: 'services', ...opts })
export const createOrder = order => call({ action: 'create', order })
export const markDespatched = orderIdentifier => call({ action: 'despatch', orderIdentifier })
export const fetchOrderStatus = orderIdentifier => call({ action: 'status', orderIdentifier })

/**
 * Is this one going back by post?
 *
 * The value written everywhere is 'post'. 'postal' is accepted because the
 * jobs table cannot be read from here to prove no older row says it, and a
 * parcel missing from the list is worse than a spelling allowed twice.
 */
export const isPostalJob = job =>
  !job?.archived && (job?.delivery_method === 'post' || job?.delivery_method === 'postal')

/** Every order's state in one call, for the Send It list. */
export const fetchOrderStatuses = (orderIdentifiers, { probeFull = false } = {}) =>
  call({ action: 'statuses', orderIdentifiers, probeFull })

/**
 * The tone for a tracking status Royal Mail did not enumerate.
 *
 * The spec types shippingTrackingStatus as a plain string with no list of
 * values, so matching on words is the honest approach: show whatever it says
 * and colour what can be recognised.
 */
function trackingTone(status) {
  const s = status.toLowerCase()
  // Checked first: an attempted delivery contains the word "delivery" but is
  // the opposite of good news — nobody in, and it goes back unless acted on.
  if (/attempt|problem|delay|fail|return|refus|unable|held|retention/.test(s)) return 'amber'
  if (/deliver(ed)?\b/.test(s) && !/ready|out for/.test(s)) return 'green'
  if (/ready for delivery|out for delivery/.test(s)) return 'sky'
  if (/transit|accepted|received|collected|despatch/.test(s)) return 'sky'
  return 'slate'
}

/**
 * How far along a parcel is.
 *
 * Royal Mail's own words when they have them — shippingDetails carries the
 * tracking status that the Click & Drop portal shows along the top of an
 * order, "In Transit" through "Delivered". Until the parcel is moving there
 * is nothing to report but the order's own life, so that is the fallback,
 * read newest-event-first because those dates accumulate rather than replace
 * each other.
 */
export function postalStage(job, info) {
  if (!job?.clickdrop_order_id) return { key: 'none', label: 'Not sent', tone: 'slate' }
  if (!info) return { key: 'unknown', label: 'Order ' + job.clickdrop_order_id, tone: 'slate' }

  const tracked = String(info.trackingStatus || '').trim()
  if (tracked) return { key: 'tracked', label: tracked, tone: trackingTone(tracked) }

  if (info.shippedOn || info.despatchedByOtherCourierOn) return { key: 'gone', label: 'Despatched', tone: 'green' }
  if (info.manifestedOn) return { key: 'manifested', label: 'Manifested', tone: 'sky' }
  if (info.printedOn) return { key: 'printed', label: 'Label printed', tone: 'sky' }
  if (info.postageAppliedOn) return { key: 'paid', label: 'Postage bought', tone: 'sky' }
  return { key: 'made', label: 'Waiting for postage', tone: 'amber' }
}

export const trackingUrl = n => `https://www.royalmail.com/track-your-item#/tracking-results/${encodeURIComponent(n)}`

export const PACKAGE_FORMATS = [
  ['letter', 'Letter'],
  ['largeLetter', 'Large letter'],
  ['smallParcel', 'Small parcel'],
  ['mediumParcel', 'Medium parcel'],
  ['largeParcel', 'Large parcel'],
]

const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i

/**
 * Split a hand-typed address into the fields Royal Mail insists on.
 *
 * A guess, and said to be one on screen: the address is one free-text box, so
 * "2 Glen Road, Bishopton, Renfrewshire, PA7 5EJ" cannot be split with
 * certainty — Bishopton is the town, Renfrewshire the county, and nothing in
 * the string says which is which. The postcode is the part that actually
 * delivers, and that one is found reliably.
 */
export function parseUKAddress(raw) {
  const text = String(raw || '').trim()
  const empty = { fullName: '', addressLine1: '', addressLine2: '', city: '', county: '', postcode: '' }
  if (!text) return empty

  let postcode = ''
  let body = text
  const m = text.match(UK_POSTCODE)
  if (m) {
    postcode = `${m[1].toUpperCase()} ${m[2].toUpperCase()}`
    body = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length))
  }

  const parts = body.split(/[\n,]+/).map(s => s.trim()).filter(Boolean)
  if (!parts.length) return { ...empty, postcode }
  if (parts.length === 1) return { ...empty, addressLine1: parts[0], postcode }

  // One rule, deliberately: the last line before the postcode is the town,
  // everything before it is the street. Right for most typed addresses, wrong
  // where a county was typed last, and simple enough that it is obvious which
  // happened when you look at the filled fields. The postcode is what actually
  // delivers, and that one is not a guess.
  return {
    ...empty,
    addressLine1: parts[0],
    addressLine2: parts.slice(1, -1).join(', '),
    city: parts[parts.length - 1],
    postcode,
  }
}


// ── What is in the box ───────────────────────────────────────────────────────

/**
 * Fork or shock, guessed from the unit's model name.
 *
 * A guess, and shown as one: the panel puts a toggle on every unit so a wrong
 * call is one tap to fix. Unknown models count as a fork, because the fork is
 * the larger box — paying for space you did not need is a worse day than a
 * Royal Mail surcharge for a parcel that did not fit.
 */

/**
 * A "Postage / Royal Mail" line is on the job to capture what the customer is
 * billed for postage. It is money, not cargo: it never goes in the box, and
 * Royal Mail has its own field for it — shippingCostCharged.
 */
export const isPostageLine = unit => /postage/i.test(unit?.brand || '')

export function classifyUnit(unit) {
  const text = `${unit?.brand || ''} ${unit?.model || ''}`
  if (SHOCK_HINTS.test(text) && !FORK_HINTS.test(text)) return 'shock'
  if (FORK_HINTS.test(text)) return 'fork'
  return SHOCK_HINTS.test(text) ? 'shock' : 'fork'
}

// Biggest format in the box wins: a shock travelling with a fork goes in the
// fork's box, which is the workshop's own rule and also the only one that fits.
const FORMAT_ORDER = ['letter', 'largeLetter', 'smallParcel', 'mediumParcel', 'largeParcel']

export const PARCEL_DEFAULTS = {
  fork: { weightGrams: 5000, packageFormat: 'largeParcel', sku: '1002', name: 'Fork' },
  shock: { weightGrams: 1000, packageFormat: 'smallParcel', sku: '1001', name: 'Shock' },
}

function parcelSetting(settings, kind) {
  return { ...PARCEL_DEFAULTS[kind], ...(settings?.[kind === 'fork' ? 'postalFork' : 'postalShock'] || {}) }
}

/**
 * One parcel for the whole job: every unit in the same box, weighed as the sum
 * of its parts and sized to the largest thing in it.
 */
export function parcelFor(kinds, settings) {
  // 'skip' is a unit travelling inside another one's box: a shock packed in
  // with the fork is already paid for by the fork's parcel, so counting its
  // weight again buys postage for a kilo that is not there.
  const counts = { fork: 0, shock: 0, skip: 0 }
  kinds.forEach(k => { counts[k] = (counts[k] || 0) + 1 })

  let weightInGrams = 0
  let packageFormat = 'smallParcel'
  const contents = []

  for (const kind of ['fork', 'shock']) {
    if (!counts[kind]) continue
    const cfg = parcelSetting(settings, kind)
    weightInGrams += cfg.weightGrams * counts[kind]
    if (FORMAT_ORDER.indexOf(cfg.packageFormat) > FORMAT_ORDER.indexOf(packageFormat)) {
      packageFormat = cfg.packageFormat
    }
    contents.push({
      name: cfg.name,
      SKU: cfg.sku,
      quantity: counts[kind],
      unitWeightInGrams: cfg.weightGrams,
    })
  }

  return { weightInGrams, packageFormat, contents, counts }
}

export function describeParcel(counts) {
  const bits = []
  if (counts.fork) bits.push(`${counts.fork} fork${counts.fork === 1 ? '' : 's'}`)
  if (counts.shock) bits.push(`${counts.shock} shock${counts.shock === 1 ? '' : 's'}`)
  return bits.join(' + ') || 'nothing'
}

export const PARCEL_KINDS = [['fork', 'Fork'], ['shock', 'Shock'], ['skip', 'In with it']]

/** Keep the Click & Drop order number against the job, so it is sent once. */
export async function recordOrderOnJob(jobId, result) {
  const { error } = await supabase
    .from('jobs')
    .update({
      clickdrop_order_id: result.orderIdentifier,
      clickdrop_sent_at: new Date().toISOString(),
      tracking_number: result.trackingNumber || null,
    })
    .eq('id', jobId)
  if (error) throw error
}

/**
 * Forget the Click & Drop order, so a new one can be made.
 *
 * Needed when the order is deleted at Royal Mail's end: the job still holds
 * a number that no longer resolves, and nothing else here will create a
 * second one while a first is recorded.
 */
export async function clearOrderFromJob(jobId) {
  const { error } = await supabase
    .from('jobs')
    .update({ clickdrop_order_id: null, clickdrop_sent_at: null, tracking_number: null })
    .eq('id', jobId)
  if (error) throw error
}

/** The tracking number arrives later than the order, so it lands on its own. */
export async function recordTrackingOnJob(jobId, trackingNumber) {
  const { error } = await supabase
    .from('jobs')
    .update({ tracking_number: trackingNumber })
    .eq('id', jobId)
  if (error) throw error
}
