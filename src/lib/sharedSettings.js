import { putShared, getShared } from './publicLists'

/**
 * The workshop's settings, the same on every device.
 *
 * They lived in each browser's own storage, so the phone and the laptop each
 * had their own revenue target, their own parcel weights, their own status
 * labels — and deleting the home-screen app lost that device's copy outright.
 *
 * The brand and model lists are deliberately not here. They are shared
 * already, by a union merge that exists because adopting a shared copy
 * wholesale once deleted seven brands. Last-write-wins is right for a number
 * you typed; it is wrong for a list you have spent a year adding to.
 */

const KEY = 'workshop_settings'

/**
 * What travels. Named one by one rather than "everything except the lists",
 * so a setting added later has to be considered rather than swept along.
 */
export const SHARED_FIELDS = [
  'workshopName', 'revenueTarget', 'weeklyCapacity', 'stepCapacityFrom', 'stepCapacity',
  'turnaroundDays', 'defaultUnitPrice',
  'postalFork', 'postalShock', 'postalServiceCode',
  'torqueUnits', 'specsAllBrands',
  'statusLabels',
  // The order you dragged the spec cards into, per lookup.
  'specOrder',
]

const only = settings => Object.fromEntries(
  SHARED_FIELDS.filter(k => settings?.[k] !== undefined).map(k => [k, settings[k]])
)

export const publishSettings = settings =>
  putShared(KEY, { updatedAt: new Date().toISOString(), values: only(settings) })

export async function fetchSettings() {
  const stored = await getShared(KEY)
  if (!stored?.values || typeof stored.values !== 'object') return null
  return { updatedAt: stored.updatedAt || null, values: only(stored.values) }
}

/**
 * Whichever was edited last.
 *
 * A clock comparison, not a merge: these are single values, and two devices
 * holding different revenue targets means one of them is simply out of date.
 * Ties go to what is already on this device, so an unchanged settings screen
 * never republishes itself in a loop.
 */
export function newerThan(a, b) {
  if (!a) return false
  if (!b) return true
  return new Date(a).getTime() > new Date(b).getTime()
}
