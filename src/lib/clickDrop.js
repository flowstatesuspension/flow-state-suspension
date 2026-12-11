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
export const fetchOrderStatuses = orderIdentifiers =>
  call({ action: 'statuses', orderIdentifiers })

/**
 * The same lookup, shared and briefly remembered.
 *
 * The jobs screen wants it for the badge and the Send It list wants it for
 * the rows, and they are usually opened seconds apart. One answer serves
 * both rather than two calls against an allowance of five a second.
 */
let cache = { at: 0, key: '', byId: {} }
const FRESH_FOR = 2 * 60 * 1000

export async function statusesFor(orderIdentifiers, { force = false } = {}) {
  const ids = [...new Set((orderIdentifiers || []).filter(Boolean))].sort()
  if (!ids.length) return {}
  const key = ids.join(',')
  const usable = !force && cache.key === key && Date.now() - cache.at < FRESH_FOR
  if (usable) return cache.byId

  const { orders } = await fetchOrderStatuses(ids)
  cache = { at: Date.now(), key, byId: Object.fromEntries((orders || []).map(o => [o.orderIdentifier, o])) }
  return cache.byId
}

/**
 * Still to be taken to the post office.
 *
 * A parcel with no order is obviously not gone; one with an order is gone
 * when Royal Mail says it shipped. Until the statuses have been fetched
 * nothing is known to be gone, so everything counts — better to show a job
 * that has already left than to hide one that has not.
 */
export const awaitingDespatch = (jobs, byId = {}) =>
  jobs.filter(j => isPostalJob(j) && !byId[j.clickdrop_order_id]?.shippedOn)


/**
 * How far along a parcel is.
 *
 * Only as far as the order's own life, because that is all Click & Drop will
 * say. Checked against live orders: the endpoint returns orderIdentifier,
 * orderReference, createdOn, orderDate, printedOn, shippedOn, trackingNumber
 * and packages — no status field at all. The richer response that carries
 * orderStatus and a tracking status is /orders/{id}/full, which answers 403
 * on a pay-as-you-go account.
 *
 * So where the parcel actually is lives behind the tracking number, and the
 * tracking number is a link out rather than something we can read.
 *
 * Newest event first, because those dates accumulate rather than replace
 * each other.
 */
export function postalStage(job, info) {
  if (!job?.clickdrop_order_id) return { key: 'none', label: 'Not sent', tone: 'slate' }
  if (!info) return { key: 'unknown', label: 'Order ' + job.clickdrop_order_id, tone: 'slate' }
  if (info.shippedOn) return { key: 'gone', label: 'Despatched', tone: 'green' }
  if (info.printedOn) return { key: 'printed', label: 'Label printed', tone: 'sky' }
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
