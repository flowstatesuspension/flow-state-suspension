import { supabase } from './supabase'

/**
 * Promo jobs: export to CSV, delete outright, and put back from that CSV.
 *
 * The CSV is the only copy once a delete has run, so it carries everything
 * needed to rebuild the job — customer, dates, notes, every unit, and the
 * recorded time against each unit. One row per unit; a job with no units
 * still gets a row so it survives the round trip.
 */

const COLUMNS = [
  'job_id', 'job_number', 'drop_off_date', 'pickup_date', 'delivery_method',
  'archived', 'arrived_at', 'collected_at', 'notes',
  'customer_name', 'customer_email', 'customer_phone', 'customer_address',
  'unit_brand', 'unit_model', 'unit_serial_number', 'unit_status',
  'unit_parts_notes', 'unit_price', 'unit_time_entries',
]

// started_at|duration_seconds, entries separated by ;  — compact enough to sit
// in one cell, which keeps the export a single file with one row per unit.
function encodeEntries(entries) {
  return (entries || [])
    .filter(e => e.started_at && e.duration_seconds != null)
    .map(e => `${e.started_at}|${e.duration_seconds}`)
    .join(';')
}

function decodeEntries(cell) {
  return String(cell || '')
    .split(';')
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => {
      const [started, dur] = s.split('|')
      const seconds = Number(dur)
      if (!started || !Number.isFinite(seconds)) return null
      return { started_at: started, duration_seconds: Math.round(seconds) }
    })
    .filter(Boolean)
}

// ── CSV ──────────────────────────────────────────────────────────────────────

function quote(value) {
  const v = String(value ?? '')
  // Newlines too, not just commas: a job note runs to several lines often
  // enough, and an unquoted one splits the row in half.
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

export function toCSV(rows) {
  return [COLUMNS.join(','), ...rows.map(r => COLUMNS.map(k => quote(r[k])).join(','))].join('\r\n')
}

/** RFC 4180 enough: quoted fields, doubled quotes inside them, newlines inside them. */
export function parseCSV(text) {
  const src = String(text).replace(/^﻿/, '')   // Excel writes a BOM
  const rows = []
  let row = []
  let field = ''
  let quoted = false

  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ }
        else quoted = false
      } else field += c
      continue
    }
    if (c === '"') { quoted = true; continue }
    if (c === ',') { row.push(field); field = ''; continue }
    if (c === '\r') continue
    if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue }
    field += c
  }
  if (field.length || row.length) { row.push(field); rows.push(row) }
  if (!rows.length) return []

  const header = rows[0].map(h => h.trim())
  return rows.slice(1)
    .filter(r => r.some(v => String(v).trim() !== ''))
    .map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])))
}

// ── Read ─────────────────────────────────────────────────────────────────────

/** Every promo job, archived ones included, with units and recorded time. */
export async function fetchPromoJobs() {
  const { data, error } = await supabase
    .from('jobs')
    .select(`id, job_number, drop_off_date, pickup_date, notes, delivery_method,
             archived, arrived_at, collected_at, customer_id,
             customers(name, email, phone, address),
             units(id, brand, model, serial_number, status, parts_notes, price)`)
    .eq('promo', true)
    .order('drop_off_date', { ascending: true })
  if (error) throw error

  const jobs = data ?? []
  const unitIds = jobs.flatMap(j => (j.units || []).map(u => u.id))
  const byUnit = {}
  if (unitIds.length) {
    const { data: entries } = await supabase
      .from('time_entries')
      .select('unit_id, started_at, duration_seconds')
      .in('unit_id', unitIds)
    ;(entries || []).forEach(e => {
      if (!byUnit[e.unit_id]) byUnit[e.unit_id] = []
      byUnit[e.unit_id].push(e)
    })
  }
  jobs.forEach(j => (j.units || []).forEach(u => { u.time_entries = byUnit[u.id] || [] }))
  return jobs
}

export function jobValue(job) {
  return (job.units || []).reduce((t, u) => t + (parseFloat(u.price) || 0), 0)
}

export function toRows(jobs) {
  return jobs.flatMap(job => {
    const base = {
      job_id: job.id,
      job_number: job.job_number ?? '',
      drop_off_date: job.drop_off_date ?? '',
      pickup_date: job.pickup_date ?? '',
      delivery_method: job.delivery_method ?? '',
      archived: job.archived ? 'true' : 'false',
      arrived_at: job.arrived_at ?? '',
      collected_at: job.collected_at ?? '',
      notes: job.notes ?? '',
      customer_name: job.customers?.name ?? '',
      customer_email: job.customers?.email ?? '',
      customer_phone: job.customers?.phone ?? '',
      customer_address: job.customers?.address ?? '',
    }
    const units = job.units || []
    if (!units.length) return [{ ...base }]
    return units.map(u => ({
      ...base,
      unit_brand: u.brand ?? '',
      unit_model: u.model ?? '',
      unit_serial_number: u.serial_number ?? '',
      unit_status: u.status ?? '',
      unit_parts_notes: u.parts_notes ?? '',
      unit_price: u.price ?? '',
      unit_time_entries: encodeEntries(u.time_entries),
    }))
  })
}

// ── Delete ───────────────────────────────────────────────────────────────────

const chunk = (arr, n = 100) =>
  Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n))

/**
 * Remove the jobs outright: time first, then units, then the jobs themselves.
 * Nothing is left behind to turn up in a report later.
 *
 * A customer who only ever had promo work goes too — otherwise the sponsored
 * rider stays in Customers forever with nothing against their name. Anyone
 * with a paid job left keeps their record.
 */
export async function deletePromoJobs(jobs) {
  const jobIds = jobs.map(j => j.id)
  if (!jobIds.length) return { jobs: 0, customers: 0 }
  const customerIds = [...new Set(jobs.map(j => j.customer_id).filter(Boolean))]

  for (const ids of chunk(jobIds)) {
    // An accepted booking points at the job it created. Clearing the link
    // first keeps the booking record and lets the job go.
    await supabase.from('booking_requests').update({ job_id: null }).in('job_id', ids)
    await supabase.from('time_entries').delete().in('job_id', ids)

    const { error: unitErr } = await supabase.from('units').delete().in('job_id', ids)
    if (unitErr) throw unitErr
    const { error: jobErr } = await supabase.from('jobs').delete().in('id', ids)
    if (jobErr) throw jobErr
  }

  // Asked after the jobs are gone, so archived and on-hold work still counts
  // as a reason to keep someone.
  let removedCustomers = 0
  if (customerIds.length) {
    const { data: survivors, error } = await supabase
      .from('jobs').select('customer_id').in('customer_id', customerIds)
    if (error) throw error
    const stillHasWork = new Set((survivors || []).map(r => r.customer_id))
    const orphans = customerIds.filter(id => !stillHasWork.has(id))

    for (const ids of chunk(orphans)) {
      await supabase.from('booking_requests').update({ customer_id: null }).in('customer_id', ids)
      const { error: custErr } = await supabase.from('customers').delete().in('id', ids)
      if (custErr) throw custErr
    }
    removedCustomers = orphans.length
  }

  return { jobs: jobIds.length, customers: removedCustomers }
}

// ── Import ───────────────────────────────────────────────────────────────────

/**
 * Rebuild promo jobs from a CSV this app wrote.
 *
 * The customer is matched by name: if they are still here the job joins their
 * record, and if they went with the delete they are created again from the
 * CSV. Details on an existing customer are left alone — what is in the app now
 * is newer than what was exported.
 *
 * A job whose number is already in the table is skipped, so importing the same
 * file twice adds nothing the second time.
 */
export async function importPromoCSV(text) {
  const rows = parseCSV(text)
  if (!rows.length) throw new Error('That file has no rows in it.')
  const missing = ['customer_name', 'drop_off_date'].filter(c => !(c in rows[0]))
  if (missing.length) throw new Error(`That does not look like a promo export — no ${missing.join(' or ')} column.`)

  // Group by the exported job id, falling back to a key that still separates
  // jobs if the column was dropped in a spreadsheet.
  const groups = new Map()
  rows.forEach((r, i) => {
    const key = r.job_id || r.job_number || `${r.customer_name}|${r.drop_off_date}|${i}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  })

  const numbers = [...groups.values()].map(g => Number(g[0].job_number)).filter(Number.isFinite)
  const existing = new Set()
  if (numbers.length) {
    const { data } = await supabase.from('jobs').select('job_number').in('job_number', numbers)
    ;(data || []).forEach(j => existing.add(Number(j.job_number)))
  }

  const { data: custRows } = await supabase.from('customers').select('id, name')
  const byName = new Map((custRows || []).map(c => [c.name.trim().toLowerCase(), c.id]))

  let imported = 0, skipped = 0, units = 0
  for (const group of groups.values()) {
    const head = group[0]
    const number = Number(head.job_number)
    if (Number.isFinite(number) && existing.has(number)) { skipped++; continue }

    const name = (head.customer_name || '').trim()
    let customerId = name ? byName.get(name.toLowerCase()) : null
    if (name && !customerId) {
      const { data: created, error } = await supabase
        .from('customers')
        .insert({
          name,
          email: head.customer_email || '',
          phone: head.customer_phone || '',
          ...(head.customer_address ? { address: head.customer_address } : {}),
        })
        .select('id')
        .single()
      if (error) throw error
      customerId = created.id
      byName.set(name.toLowerCase(), customerId)
    }

    const { data: job, error: jobErr } = await supabase
      .from('jobs')
      .insert({
        customer_id: customerId,
        drop_off_date: head.drop_off_date || null,
        pickup_date: head.pickup_date || null,
        notes: head.notes || '',
        delivery_method: head.delivery_method || 'dropoff',
        archived: String(head.archived).toLowerCase() === 'true',
        arrived_at: head.arrived_at || null,
        collected_at: head.collected_at || null,
        job_number: Number.isFinite(number) ? number : null,
        promo: true,
        sort_order: Date.now(),
      })
      .select('id')
      .single()
    if (jobErr) throw jobErr
    imported++

    for (const r of group) {
      if (!r.unit_brand && !r.unit_model && !r.unit_serial_number) continue
      const { data: unit, error: unitErr } = await supabase
        .from('units')
        .insert({
          job_id: job.id,
          brand: r.unit_brand || '',
          model: r.unit_model || '',
          serial_number: r.unit_serial_number || '',
          status: r.unit_status || 'booked_in',
          parts_notes: r.unit_parts_notes || '',
          price: parseFloat(r.unit_price) || 0,
        })
        .select('id')
        .single()
      if (unitErr) throw unitErr
      units++

      const entries = decodeEntries(r.unit_time_entries)
      if (entries.length) {
        await supabase.from('time_entries').insert(entries.map(e => ({
          job_id: job.id,
          unit_id: unit.id,
          started_at: e.started_at,
          stopped_at: new Date(new Date(e.started_at).getTime() + e.duration_seconds * 1000).toISOString(),
          duration_seconds: e.duration_seconds,
        })))
      }
    }
  }
  return { imported, skipped, units }
}
