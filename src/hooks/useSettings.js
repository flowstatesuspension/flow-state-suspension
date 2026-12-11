import { useState, useCallback, useEffect, useRef } from 'react'
import { DEFAULT_BRANDS } from '../constants'
import { publishSettings, fetchSettings, newerThan, SHARED_FIELDS } from '../lib/sharedSettings'

const STORAGE_KEY = 'flowstate_settings'

const DEFAULTS = {
  workshopName: 'Flow State Suspension',
  revenueTarget: 3000,
  weeklyCapacity: 8,
  // Planned step change in throughput, e.g. going full time. Empty = no change.
  // stepCapacityFrom is a 'YYYY-MM' month string.
  stepCapacityFrom: '',
  stepCapacity: 20,
  turnaroundDays: 3,
  defaultUnitPrice: 120,
  // Send It / Royal Mail Click & Drop. Per device, like the rest of these.
  // Weights and formats match the two products set up in Click & Drop, and
  // the SKUs tie an order back to them.
  postalFork:  { weightGrams: 5000, packageFormat: 'largeParcel', sku: '1002', name: 'Fork' },
  postalShock: { weightGrams: 1000, packageFormat: 'smallParcel', sku: '1001', name: 'Shock' },
  postalServiceCode: '',
  // Spec cards: how torque figures are shown, and whether brands you don't
  // service are offered alongside the ones you do.
  torqueUnits: 'both',       // 'both' | 'nm' | 'inlb'
  specsAllBrands: false,
  brands: DEFAULT_BRANDS,
  // Which of those customers are offered on the booking form. Postage is work
  // you add yourself, never something a rider sends in.
  bookingBrands: DEFAULT_BRANDS.filter(b => b !== 'Postage'),
  models: {},
  // Which of those customers may pick. A brand with no entry offers them all.
  bookingModels: {},
  // statusLabels: overrides for display labels only. Keys are the DB values.
  statusLabels: {
    booked_in: 'Booked In',
    awaiting_parts: 'Awaiting Parts',
    ready: 'Ready',
    in_progress: 'In Progress',
    on_hold: 'On Hold',
    complete: 'Complete',
  },
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    const stored = JSON.parse(raw)
    // Fix: incorrect default that shipped briefly
    if (stored.statusLabels?.ready === 'Ready for Collection') {
      stored.statusLabels.ready = 'Ready'
    }
    return { ...DEFAULTS, ...stored }
  } catch {
    return DEFAULTS
  }
}

function save(settings) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
}

const STAMP_KEY = 'flowstate_settings_at'
const stampRead = () => localStorage.getItem(STAMP_KEY)
const stampWrite = at => localStorage.setItem(STAMP_KEY, at)

/**
 * One copy, however many components ask for it.
 *
 * Every useSettings() used to hold its own state loaded at mount, so a write
 * from one screen was invisible to another — and worse, that other screen's
 * next write would send its stale copy back over the top. The spec sheet
 * saving a card order while the settings screen was open was exactly that.
 */
let current = null
let hydrated = false
const listeners = new Set()

function setAll(next) {
  current = next
  save(next)
  for (const listener of listeners) listener(next)
}

export function useSettings() {
  if (current === null) current = load()
  const [settings, setSettings] = useState(current)
  const publishTimer = useRef(null)

  useEffect(() => {
    listeners.add(setSettings)
    setSettings(current)
    return () => { listeners.delete(setSettings) }
  }, [])

  const updateSettings = useCallback((patch) => {
    {
      const prev = current
      const next = { ...prev, ...patch }
      setAll(next)

      // Only when something shared actually moved. The brand and model lists
      // go through their own merge, and a change to those must not stamp this
      // device as the newest or it starts overwriting the other one.
      const touchedShared = SHARED_FIELDS.some(
        k => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(prev[k]),
      )
      if (touchedShared) {
        const at = new Date().toISOString()
        stampWrite(at)
        clearTimeout(publishTimer.current)
        publishTimer.current = setTimeout(() => {
          publishSettings(current).catch(() => { /* local still holds it */ })
        }, 800)
      }
    }
  }, [])

  /**
   * Catch up with whatever was set elsewhere.
   *
   * Runs once on load. If the shared copy is newer than this device's, adopt
   * it; if this device is newer — or nothing has ever been published — send
   * ours up. A device that has never been touched carries no stamp, so a
   * fresh install or a reinstalled home-screen app takes the shared copy
   * rather than publishing its defaults over it.
   */
  useEffect(() => {
    // Once per app, not once per component asking for settings.
    if (hydrated) return undefined
    hydrated = true
    let cancelled = false
    ;(async () => {
      try {
        const shared = await fetchSettings()
        if (cancelled) return
        const mine = stampRead()
        if (shared && newerThan(shared.updatedAt, mine)) {
          setAll({ ...current, ...shared.values })
          stampWrite(shared.updatedAt)
        } else if (mine) {
          publishSettings(current).catch(() => {})
        }
      } catch { /* offline: this device's own settings still work */ }
    })()
    return () => { cancelled = true }
  }, [])

  useEffect(() => () => clearTimeout(publishTimer.current), [])

  return { settings, updateSettings }
}
