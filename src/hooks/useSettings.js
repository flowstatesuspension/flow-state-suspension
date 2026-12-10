import { useState, useCallback } from 'react'
import { DEFAULT_BRANDS } from '../constants'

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

export function useSettings() {
  const [settings, setSettings] = useState(load)

  const updateSettings = useCallback((patch) => {
    setSettings(prev => {
      const next = { ...prev, ...patch }
      save(next)
      return next
    })
  }, [])

  return { settings, updateSettings }
}
