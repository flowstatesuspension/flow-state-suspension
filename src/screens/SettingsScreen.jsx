import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { STATUS_ORDER, PUBLIC_BRAND_EXCLUDE } from '../constants'
import { fetchPromoJobs, toRows, toCSV, jobValue, deletePromoJobs, importPromoCSV } from '../lib/promoJobs'
import { listServices, PACKAGE_FORMATS, PARCEL_DEFAULTS } from '../lib/clickDrop'
import { loadSpecs, clearSpecsCache, uploadSpecs, revertSpecs } from '../lib/specs'
import { publishBrands, publishModels, publishWorkshopLists, modelsTicked } from '../lib/publicLists'
import { useDragReorder } from '../hooks/useDragReorder'
import GripIcon from '../components/GripIcon'
import { sourceHosts } from '../lib/specsImport'

// Shown in the footer. Worth keeping: it is the only way to tell at a glance
// whether the phone is running the build that was just deployed, or an older
// index.html still being served from the service worker cache.
const BUILD_STAMP = typeof __BUILD_STAMP__ === 'string' ? __BUILD_STAMP__ : 'dev'

function exportCSV(filename, rows) {
  if (!rows.length) return
  const keys = Object.keys(rows[0])
  const lines = [keys.join(','), ...rows.map(r =>
    keys.map(k => {
      const v = String(r[k] ?? '')
      return v.includes(',') || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v
    }).join(',')
  )]
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

// ── Nested accordion ─────────────────────────────────────────────────────────
// A row inside a section that opens into more rows. Deliberately not the card
// above: a card inside a card reads as a mistake.
function SubAccordion({ title, subtitle, children }) {
  const key = `subaccordion_${title}`
  const [open, setOpen] = useState(() => sessionStorage.getItem(key) === 'true')
  return (
    <div className="border-t border-slate-100">
      <button
        onClick={() => setOpen(o => { sessionStorage.setItem(key, !o); return !o })}
        className="w-full flex items-center gap-3 px-4 py-3.5 text-left active:bg-slate-50"
      >
        <div className="flex-1">
          <p className="text-sm font-medium text-slate-800">{title}</p>
          {subtitle && <p className="text-xs text-slate-400">{subtitle}</p>}
        </div>
        <svg viewBox="0 0 24 24" className={`w-4 h-4 text-slate-300 transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none" stroke="currentColor" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="m19 9-7 7-7-7" />
        </svg>
      </button>
      {open && <div className="bg-slate-50/70">{children}</div>}
    </div>
  )
}

// ── Accordion ─────────────────────────────────────────────────────────────────
function Accordion({ title, icon, children }) {
  const key = `accordion_${title}`
  const [open, setOpen] = useState(() => {
    const stored = sessionStorage.getItem(key)
    return stored === null ? false : stored === 'true'
  })
  function toggle() {
    setOpen(o => { sessionStorage.setItem(key, !o); return !o })
  }
  return (
    <div className="mx-4 mb-3 bg-white rounded-2xl shadow-sm overflow-hidden">
      <button onClick={toggle} className="w-full flex items-center gap-3 px-4 py-4 text-left">
        <span className="w-8 h-8 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">{icon}</span>
        <span className="flex-1 text-sm font-semibold text-slate-800">{title}</span>
        <svg viewBox="0 0 24 24" className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </button>
      {open && <div className="border-t border-slate-100">{children}</div>}
    </div>
  )
}

// ── Shared inline-edit row ────────────────────────────────────────────────────
function EditableRow({ value, onSave, onRemove, saving, children }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  async function commit() {
    if (!draft.trim() || draft.trim() === value) { setEditing(false); return }
    await onSave(draft.trim())
    setEditing(false)
  }

  if (editing) {
    return (
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-50 bg-sky-50">
        {children ? (
          <div className="flex-1">{children(draft, setDraft)}</div>
        ) : (
          <input
            autoFocus
            value={draft}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false) }}
            className="flex-1 border border-sky-300 rounded-lg px-2.5 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-sky-400"
          />
        )}
        <button onClick={commit} disabled={saving} className="text-sky-600 text-xs font-semibold px-2 py-1 rounded-lg bg-sky-100 disabled:opacity-40">
          {saving ? '…' : 'Save'}
        </button>
        <button onClick={() => { setDraft(value); setEditing(false) }} className="text-slate-400 text-xs font-medium">Cancel</button>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-3 px-4 py-2.5 border-b border-slate-50 last:border-0">
      <span className="flex-1 text-sm text-slate-700">{value}</span>
      <button onClick={() => { setDraft(value); setEditing(true) }} className="text-sky-500 text-xs font-medium">Edit</button>
      {onRemove && <button onClick={onRemove} className="text-red-400 text-xs font-medium">Remove</button>}
    </div>
  )
}

function FieldRow({ label, children }) {
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-50 last:border-0">
      <span className="text-sm text-slate-500 w-40 shrink-0">{label}</span>
      <div className="flex-1">{children}</div>
    </div>
  )
}

function InlineInput({ value, onChange, type = 'text', prefix, suffix, placeholder }) {
  return (
    <div className="relative flex items-center">
      {prefix && <span className="absolute left-2.5 text-slate-400 text-sm pointer-events-none">{prefix}</span>}
      <input type={type} value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        className="w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm text-slate-800 focus:outline-none focus:border-sky-400 focus:ring-1 focus:ring-sky-200"
        style={prefix ? { paddingLeft: '1.5rem' } : {}} />
      {suffix && <span className="absolute right-2.5 text-slate-400 text-sm pointer-events-none">{suffix}</span>}
    </div>
  )
}

// ── Brand editor ──────────────────────────────────────────────────────────────
function BrandEditor({ brands, bookingBrands, models, bookingModels, onChange }) {
  const [newBrand, setNewBrand] = useState('')
  const [saving, setSaving] = useState(null)
  const [error, setError] = useState(null)
  const [published, setPublished] = useState(false)

  /**
   * Both lists go to the table the booking form reads. The workshop's own copy
   * stays in this browser; the customers' copy cannot, so every change here is
   * published rather than only saved.
   */
  async function apply(nextBrands, nextBooking) {
    onChange(nextBrands, nextBooking)
    setError(null)
    try {
      await Promise.all([
        publishBrands(nextBrands, nextBooking),
        // The whole list, unticked ones included, so the other device sees it
        publishWorkshopLists({ brands: nextBrands, bookingBrands: nextBooking, models, bookingModels }),
      ])
      setPublished(true)
      setTimeout(() => setPublished(false), 1800)
    } catch (e) {
      setError(e.message)
    }
  }

  async function renameBrand(oldVal, newVal) {
    setSaving(oldVal)
    await supabase.from('units').update({ brand: newVal }).eq('brand', oldVal)
    await apply(
      brands.map(b => (b === oldVal ? newVal : b)),
      bookingBrands.map(b => (b === oldVal ? newVal : b)),
    )
    setSaving(null)
  }

  function reorder(from, to) {
    const next = [...brands]
    next.splice(to, 0, next.splice(from, 1)[0])
    apply(next, bookingBrands)
  }

  function toggle(b) {
    apply(brands, bookingBrands.includes(b) ? bookingBrands.filter(x => x !== b) : [...bookingBrands, b])
  }

  function add() {
    const b = newBrand.trim()
    if (!b || brands.includes(b)) return
    apply([...brands, b], [...bookingBrands, b])
    setNewBrand('')
  }

  return (
    <div>
      <p className="px-4 pt-3 pb-2 text-[11px] leading-relaxed text-slate-400">
        Drag by the handle to set the order — it is the order everywhere, here
        and on the booking form. Tick a brand to offer it to customers; untick
        one you service but would rather not have booked online.
      </p>

      <ReorderableRows items={brands} onReorder={reorder}>
        {(b, i, drag) => (
          <BrandRow
            key={b}
            brand={b}
            onBooking={bookingBrands.includes(b)}
            saving={saving === b}
            dragHandle={drag.dragHandle}
            rowStyle={drag.rowStyle}
            onToggle={() => toggle(b)}
            onRename={v => renameBrand(b, v)}
            onRemove={() => apply(brands.filter(x => x !== b), bookingBrands.filter(x => x !== b))}
          />
        )}
      </ReorderableRows>

      <div className="flex gap-2 px-4 py-3">
        <input value={newBrand} onChange={e => setNewBrand(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
          placeholder="New brand…"
          className="flex-1 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm" />
        <button onClick={add} className="px-3 py-1.5 rounded-lg bg-sky-500 text-white text-sm font-semibold">Add</button>
      </div>

      {error && <p className="px-4 pb-3 text-xs text-red-500">{error}</p>}
      {published && !error && <p className="px-4 pb-3 text-xs text-green-600">Booking form updated</p>}
    </div>
  )
}

function BrandRow({ brand, onBooking, saving, dragHandle, rowStyle, onToggle, onRename, onRemove }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(brand)

  async function commit() {
    if (!draft.trim() || draft.trim() === brand) { setEditing(false); return }
    await onRename(draft.trim())
    setEditing(false)
  }

  if (editing) {
    return (
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-50 bg-sky-50">
        <input autoFocus value={draft} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false) }}
          className="flex-1 border border-sky-300 rounded-lg px-2.5 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-sky-400" />
        <button onClick={commit} disabled={saving}
          className="text-sky-600 text-xs font-semibold px-2 py-1 rounded-lg bg-sky-100 disabled:opacity-40">
          {saving ? '…' : 'Save'}
        </button>
        <button onClick={() => { setDraft(brand); setEditing(false) }} className="text-slate-400 text-xs font-medium">Cancel</button>
      </div>
    )
  }

  return (
    <div data-reorder-row style={rowStyle}
      className="flex items-center gap-2 px-2 py-2 bg-white border-b border-slate-50 last:border-0">
      <div {...dragHandle}
        aria-label={`Reorder ${brand}`}
        className="shrink-0 w-7 h-8 flex items-center justify-center text-slate-300 active:text-sky-500 cursor-grab active:cursor-grabbing select-none touch-none">
        <GripIcon className="w-4 h-4" />
      </div>

      <span className="flex-1 text-sm text-slate-700 truncate">{brand}</span>

      <button onClick={onToggle} aria-pressed={onBooking}
        title={onBooking ? 'Offered on the booking form' : 'Not offered to customers'}
        className={`flex items-center gap-1.5 shrink-0 rounded-full border px-2 py-1 text-[10px] font-bold uppercase tracking-wide ${
          onBooking ? 'border-sky-200 bg-sky-50 text-sky-700' : 'border-slate-200 bg-white text-slate-400'
        }`}>
        <span className={`w-3.5 h-3.5 rounded-sm border flex items-center justify-center ${
          onBooking ? 'bg-sky-500 border-sky-500' : 'border-slate-300'
        }`}>
          {onBooking && (
            <svg viewBox="0 0 24 24" className="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" strokeWidth={3.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          )}
        </span>
        Booking
      </button>

      <button onClick={() => { setDraft(brand); setEditing(true) }} className="text-sky-500 text-xs font-medium shrink-0">Edit</button>
      <button onClick={onRemove} className="text-red-400 text-xs font-medium shrink-0 pr-1">Remove</button>
    </div>
  )
}

/** The rows plus the drag wiring, shared by the brand and model editors. */
function ReorderableRows({ items, onReorder, children }) {
  const listRef = useRef(null)
  const { handleProps, rowStyle, isDragging } = useDragReorder({
    containerRef: listRef,
    onReorder,
  })
  return (
    <div ref={listRef} style={{ touchAction: isDragging ? 'none' : undefined }}>
      {items.map((item, i) => children(item, i, { dragHandle: handleProps(i), rowStyle: rowStyle(i) }))}
    </div>
  )
}

function ModelEditor({ brands, bookingBrands, models, settingsModels, bookingModels, onChange }) {
  const [activeBrand, setActiveBrand] = useState(brands[0] || '')
  const [newModel, setNewModel] = useState('')
  const [saving, setSaving] = useState(null)
  const [error, setError] = useState(null)
  const [published, setPublished] = useState(false)

  const currentModels = models[activeBrand] || []
  const ticked = modelsTicked(bookingModels, activeBrand, currentModels)

  /**
   * Settings is what publishes the customers' copy, so every change here goes
   * to the table the booking form reads as well as to this browser.
   */
  async function apply(nextSettingsModels, nextBooking) {
    onChange(nextSettingsModels, nextBooking)
    setError(null)
    try {
      // What the form should offer is the list as shown, which includes models
      // that have only ever appeared on a job.
      const shown = { ...models, [activeBrand]: nextSettingsModels[activeBrand] ?? currentModels }
      await Promise.all([
        publishModels(shown, nextBooking),
        publishWorkshopLists({ brands, bookingBrands, models: nextSettingsModels, bookingModels: nextBooking }),
      ])
      setPublished(true)
      setTimeout(() => setPublished(false), 1800)
    } catch (e) {
      setError(e.message)
    }
  }

  const withTicks = list => ({ ...(bookingModels || {}), [activeBrand]: list })

  async function renameModel(oldVal, newVal) {
    setSaving(oldVal)
    await supabase.from('units').update({ model: newVal }).eq('brand', activeBrand).eq('model', oldVal)
    await apply(
      {
        ...settingsModels,
        [activeBrand]: currentModels.map(m => (m === oldVal ? newVal : m)),
        [`_deleted_${activeBrand}`]: (settingsModels[`_deleted_${activeBrand}`] || []).filter(m => m !== oldVal),
      },
      withTicks(ticked.map(m => (m === oldVal ? newVal : m))),
    )
    setSaving(null)
  }

  function addModel() {
    const m = newModel.trim()
    if (!m || currentModels.includes(m)) return
    apply({ ...settingsModels, [activeBrand]: [...currentModels, m] }, withTicks([...ticked, m]))
    setNewModel('')
  }

  function removeModel(m) {
    apply(
      {
        ...settingsModels,
        [activeBrand]: currentModels.filter(x => x !== m),
        [`_deleted_${activeBrand}`]: [...(settingsModels[`_deleted_${activeBrand}`] || []), m],
      },
      withTicks(ticked.filter(x => x !== m)),
    )
  }

  // Dragging one pins the whole shown list into settings — until then the
  // order is whatever the merge produced, and there is nothing to reorder.
  function reorder(from, to) {
    const next = [...currentModels]
    next.splice(to, 0, next.splice(from, 1)[0])
    apply({ ...settingsModels, [activeBrand]: next }, withTicks(ticked))
  }

  function toggle(m) {
    apply(settingsModels, withTicks(ticked.includes(m) ? ticked.filter(x => x !== m) : [...ticked, m]))
  }

  return (
    <div>
      <div className="flex gap-1 flex-wrap px-4 py-3 border-b border-slate-100">
        {brands.map(b => (
          <button key={b} onClick={() => setActiveBrand(b)}
            className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${activeBrand === b ? 'bg-sky-500 text-white border-sky-500' : 'text-slate-500 border-slate-200'}`}>
            {b}
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-400 px-4 pt-2 pb-1 leading-relaxed">
        Filled in from job history, and from anything you add. Tick the ones
        customers may pick; drag by the handle to set the order.
      </p>
      <div className="max-h-72 overflow-y-auto">
        {currentModels.length === 0 && (
          <p className="text-xs text-slate-400 px-4 py-3">No models for {activeBrand}</p>
        )}
        <ReorderableRows items={currentModels} onReorder={reorder}>
          {(m, i, drag) => (
            <BrandRow
              key={m}
              brand={m}
              onBooking={ticked.includes(m)}
              saving={saving === m}
              dragHandle={drag.dragHandle}
              rowStyle={drag.rowStyle}
              onToggle={() => toggle(m)}
              onRename={v => renameModel(m, v)}
              onRemove={() => removeModel(m)}
            />
          )}
        </ReorderableRows>
      </div>
      <div className="flex gap-2 px-4 py-3 border-t border-slate-100">
        <input value={newModel} onChange={e => setNewModel(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && addModel()}
          placeholder={`New ${activeBrand} model…`}
          className="flex-1 border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm" />
        <button onClick={addModel} className="px-3 py-1.5 rounded-lg bg-sky-500 text-white text-sm font-semibold">Add</button>
      </div>
      {error && <p className="px-4 pb-3 text-xs text-red-500">{error}</p>}
      {published && !error && <p className="px-4 pb-3 text-xs text-green-600">Booking form updated</p>}
    </div>
  )
}

// ── Status editor ────────────────────────────────────────────────────────────
function StatusEditor({ statusConfig, statusLabels, onChange }) {
  const [saving, setSaving] = useState(null)

  async function renameStatus(key, newLabel) {
    setSaving(key)
    onChange({ ...statusLabels, [key]: newLabel })
    setSaving(null)
  }

  return (
    <div>
      {STATUS_ORDER.map(key => {
        const cfg = statusConfig[key]
        return (
          <EditableRow key={key} value={cfg.label} saving={saving === key}
            onSave={v => renameStatus(key, v)}
          >
            {(draft, setDraft) => (
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: cfg.bg }} />
                <input
                  autoFocus
                  value={draft}
                  onChange={e => setDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') {} }}
                  className="flex-1 border border-sky-300 rounded-lg px-2.5 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-sky-400"
                />
              </div>
            )}
          </EditableRow>
        )
      })}
      <p className="text-xs text-slate-400 px-4 py-3">Colour coding is fixed. Only the label is editable.</p>
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function SettingsScreen({ jobs, customers, settings, updateSettings, refresh }) {
  const [exporting, setExporting] = useState(null)

  // ── Web traffic reset ───────────────────────────────────────────────────────
  // Counting visits is useful; the rows left over from testing it are not. One
  // tap arms, the second deletes — this empties the table for good and there
  // is no undo, so it does not go on a single tap.
  const [events, setEvents] = useState(null)   // null = not counted yet
  const [armed, setArmed] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [cleared, setCleared] = useState(false)

  useEffect(() => {
    let cancelled = false
    supabase
      .from('page_events')
      .select('id', { count: 'exact', head: true })
      .then(({ count, error }) => { if (!cancelled) setEvents(error ? null : (count ?? 0)) })
    return () => { cancelled = true }
  }, [cleared])

  // Never leave it armed. Walking away from a primed delete button and coming
  // back to it later is how the wrong thing gets tapped.
  useEffect(() => {
    if (!armed) return
    const t = setTimeout(() => setArmed(false), 6000)
    return () => clearTimeout(t)
  }, [armed])

  async function resetTraffic() {
    setClearing(true)
    // PostgREST refuses an unfiltered delete, so this names every row the only
    // way it can. id is a bigint identity, so it starts at 1.
    const { error } = await supabase.from('page_events').delete().gte('id', 0)
    setClearing(false)
    setArmed(false)
    if (error) {
      // Almost always the missing delete policy — supabase-analytics.sql has
      // been run, but before that policy was added to it.
      window.alert(`Could not clear: ${error.message}\n\nRe-run supabase-analytics.sql in the SQL editor.`)
      return
    }
    setCleared(true)
    setTimeout(() => setCleared(false), 2500)
  }

  function patch(key, value) { updateSettings({ [key]: value }) }

  function exportJobs() {
    setExporting('jobs')
    exportCSV(`flowstate-jobs-${new Date().toISOString().slice(0, 10)}.csv`,
      jobs.flatMap(j => (j.units || []).map(u => ({
        job_id: j.id, customer: j.customers?.name || '',
        drop_off_date: j.drop_off_date || '', pickup_date: j.pickup_date || '',
        notes: j.notes || '', brand: u.brand || '', model: u.model || '',
        price: u.price ?? '', status: u.status || '',
        serial_number: u.serial_number || '', parts_notes: u.parts_notes || '',
      })))
    )
    setTimeout(() => setExporting(null), 1000)
  }

  // ── Spec cards ────────────────────────────────────────────────────────────
  const [specs, setSpecs] = useState(null)
  const [specsError, setSpecsError] = useState(null)
  const [specsBusy, setSpecsBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadSpecs()
      .then(d => { if (!cancelled) setSpecs(d) })
      .catch(e => { if (!cancelled) setSpecsError(e.message) })
    return () => { cancelled = true }
  }, [])

  const [specsMsg, setSpecsMsg] = useState(null)
  const [specsArmed, setSpecsArmed] = useState(false)

  async function reloadSpecs() {
    setSpecsBusy(true)
    setSpecsError(null)
    clearSpecsCache()
    try { setSpecs(await loadSpecs()) } catch (e) { setSpecsError(e.message) } finally { setSpecsBusy(false) }
  }

  async function handleSpecsUpload(file) {
    if (!file) return
    setSpecsBusy(true)
    setSpecsError(null)
    setSpecsMsg(null)
    try {
      const data = await uploadSpecs(file)
      setSpecs({ ...data, stored: true, storedLabel: file.name })
      setSpecsMsg(`Loaded ${data.cards.length} card${data.cards.length === 1 ? '' : 's'} from ${file.name}`)
    } catch (e) {
      setSpecsError(e.message)
    } finally {
      setSpecsBusy(false)
    }
  }

  async function handleSpecsRevert() {
    setSpecsBusy(true)
    setSpecsError(null)
    setSpecsMsg(null)
    try {
      await revertSpecs()
      setSpecs(await loadSpecs())
      setSpecsMsg('Back to the cards that ship with the app')
    } catch (e) {
      setSpecsError(e.message)
    } finally {
      setSpecsBusy(false)
      setSpecsArmed(false)
    }
  }

  // ── Send It defaults: the parcel, and which Royal Mail service ────────────
  const [cdServices, setCdServices] = useState(null)   // null = not asked
  const [cdLoading, setCdLoading] = useState(false)
  const [cdError, setCdError] = useState(null)

  async function loadPostageServices() {
    setCdLoading(true)
    setCdError(null)
    try {
      const fork = { ...PARCEL_DEFAULTS.fork, ...(settings.postalFork || {}) }
      const { services } = await listServices({
        weightInGrams: fork.weightGrams || undefined,
        packageFormat: fork.packageFormat || undefined,
      })
      setCdServices(services)
    } catch (e) {
      setCdError(e.message)
      setCdServices([])
    } finally {
      setCdLoading(false)
    }
  }

  // ── Promo jobs: export, delete outright, put back ──────────────────────────
  const [promoJobs, setPromoJobs] = useState(null)   // null = loading
  const [promoReady, setPromoReady] = useState(true) // false = migration not run
  const [promoBusy, setPromoBusy] = useState(null)   // 'export' | 'delete' | 'import'
  const [promoArmed, setPromoArmed] = useState(false)
  const [promoMsg, setPromoMsg] = useState(null)
  const [promoReload, setPromoReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchPromoJobs()
      .then(js => { if (!cancelled) { setPromoJobs(js); setPromoReady(true) } })
      .catch(() => { if (!cancelled) { setPromoJobs([]); setPromoReady(false) } })
    return () => { cancelled = true }
  }, [promoReload])

  useEffect(() => {                 // never leave the delete armed
    if (!promoArmed) return
    const t = setTimeout(() => setPromoArmed(false), 8000)
    return () => clearTimeout(t)
  }, [promoArmed])

  const promoCount = promoJobs?.length ?? 0
  const promoValue = (promoJobs ?? []).reduce((t, j) => t + jobValue(j), 0)
  const promoArchived = (promoJobs ?? []).filter(j => j.archived).length

  function downloadPromoCSV(list) {
    const blob = new Blob([toCSV(toRows(list))], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `flowstate-promo-jobs-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  function exportPromo() {
    if (!promoCount) return
    setPromoBusy('export')
    setPromoMsg(null)
    downloadPromoCSV(promoJobs)
    setTimeout(() => setPromoBusy(null), 800)
  }

  // Two taps, and the first one writes the file. Once the second tap lands
  // that CSV is the only copy there is.
  function armPromoDelete() {
    if (!promoCount) return
    downloadPromoCSV(promoJobs)
    setPromoMsg(null)
    setPromoArmed(true)
  }

  async function runPromoDelete() {
    setPromoBusy('delete')
    try {
      const { jobs: n, customers: c } = await deletePromoJobs(promoJobs)
      setPromoMsg(
        `Deleted ${n} promo job${n === 1 ? '' : 's'}` +
        (c ? ` · ${c} customer${c === 1 ? '' : 's'} with nothing left removed` : '')
      )
      setPromoReload(v => v + 1)
      await refresh?.()
    } catch (e) {
      setPromoMsg(`Could not delete: ${e.message}`)
    } finally {
      setPromoBusy(null)
      setPromoArmed(false)
    }
  }

  async function importPromo(file) {
    if (!file) return
    setPromoBusy('import')
    setPromoMsg(null)
    try {
      const { imported, skipped, units } = await importPromoCSV(await file.text())
      setPromoMsg(
        `Imported ${imported} job${imported === 1 ? '' : 's'}, ${units} unit${units === 1 ? '' : 's'}` +
        (skipped ? ` · ${skipped} already here, left alone` : '')
      )
      setPromoReload(v => v + 1)
      await refresh?.()
    } catch (e) {
      setPromoMsg(`Could not import: ${e.message}`)
    } finally {
      setPromoBusy(null)
    }
  }

  function exportCustomers() {
    setExporting('customers')
    exportCSV(`flowstate-customers-${new Date().toISOString().slice(0, 10)}.csv`,
      customers.map(c => ({ id: c.id, name: c.name || '', email: c.email || '', phone: c.phone || '' }))
    )
    setTimeout(() => setExporting(null), 1000)
  }

  const iconWorkshop = <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17 17.25 21A2.652 2.652 0 0 0 21 17.25l-5.877-5.877M11.42 15.17l2.496-3.03c.317-.384.74-.626 1.208-.766M11.42 15.17l-4.655 5.653a2.548 2.548 0 1 1-3.586-3.586l5.654-4.654m5.65-5.65 2.496-3.03c.317-.384.74-.626 1.208-.766m0 0a3 3 0 1 1 5.468 2.598c-.317.384-.74.626-1.208.766m-5.268-2.598-.496.375" /></svg>
  const iconTag = <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6Z" /></svg>
  const iconList = <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM3.75 12h.007v.008H3.75V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm-.375 5.25h.007v.008H3.75v-.008Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z" /></svg>
  const iconStatus = <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>
  const iconDb = <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" /></svg>
  const iconClock = <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>
  const iconUser = <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-500" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" /></svg>

  return (
    <div className="flex flex-col h-full bg-slate-50">
      <div className="bg-black safe-top shrink-0">
        <div className="px-4 pt-3 pb-4 flex items-center gap-3">
          <img src="/logo.png" alt="logo" className="h-10 w-auto shrink-0" />
          <div>
            <h1 className="text-white font-bold text-lg leading-none tracking-tight">Work State</h1>
            <p className="text-slate-400 text-xs mt-1">Settings</p>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto pt-4 pb-8 max-w-2xl mx-auto w-full">

        <Accordion title="Workshop" icon={iconWorkshop}>
          <FieldRow label="Business Name">
            <InlineInput value={settings.workshopName} onChange={v => patch('workshopName', v)} placeholder="Your workshop name" />
          </FieldRow>
          <FieldRow label="Revenue Target">
            <InlineInput type="number" prefix="£" value={settings.revenueTarget} onChange={v => patch('revenueTarget', parseFloat(v) || 0)} placeholder="3000" />
          </FieldRow>
          <FieldRow label="Default Turnaround">
            <InlineInput type="number" suffix="days" value={settings.turnaroundDays} onChange={v => patch('turnaroundDays', parseInt(v) || 1)} placeholder="3" />
          </FieldRow>
          <FieldRow label="Default Unit Price">
            <InlineInput type="number" prefix="£" value={settings.defaultUnitPrice} onChange={v => patch('defaultUnitPrice', parseFloat(v) || 0)} placeholder="120" />
          </FieldRow>
          <FieldRow label="Weekly Capacity">
            <InlineInput type="number" suffix="units/wk" value={settings.weeklyCapacity} onChange={v => patch('weeklyCapacity', parseInt(v) || 1)} placeholder="8" />
          </FieldRow>
          <FieldRow label="Capacity Changes From">
            <input
              type="month"
              value={settings.stepCapacityFrom || ''}
              onChange={e => patch('stepCapacityFrom', e.target.value)}
              className="text-sm text-right bg-transparent outline-none text-slate-800 w-full"
            />
          </FieldRow>
          <FieldRow label="New Weekly Capacity">
            <InlineInput type="number" suffix="units/wk" value={settings.stepCapacity} onChange={v => patch('stepCapacity', parseInt(v) || 1)} placeholder="20" />
          </FieldRow>
          <p className="px-4 pb-3 -mt-1 text-[11px] leading-relaxed text-slate-400">
            Set these if your throughput changes on a known date — going full time, taking on help,
            adding a bench. The revenue forecast holds you to your current ceiling until that month,
            then to the new one. Leave the date blank if nothing is planned.
          </p>

          <SubAccordion
            title="Spec cards"
            subtitle={specsError
              ? 'Not loaded'
              : specs
                ? `${specs.cards.length} card${specs.cards.length === 1 ? '' : 's'} · ${Object.keys(specs.brands || {}).length} brands`
                : 'Loading…'}
          >
            <FieldRow label="Torque Units">
              <select
                value={settings.torqueUnits || 'both'}
                onChange={e => patch('torqueUnits', e.target.value)}
                className="text-sm text-right bg-transparent outline-none text-slate-800 w-full"
              >
                <option value="both">N·m and in-lb</option>
                <option value="nm">N·m only</option>
                <option value="inlb">in-lb only</option>
              </select>
            </FieldRow>
            <button
              onClick={() => patch('specsAllBrands', !settings.specsAllBrands)}
              className="w-full flex items-center gap-3 px-4 py-3.5 text-left border-t border-slate-50 active:bg-slate-50"
            >
              <div className="flex-1">
                <p className="text-sm text-slate-600">Fall Back To Other Brands</p>
                <p className="text-xs text-slate-400">
                  {settings.specsAllBrands
                    ? 'When the unit’s own brand has no card, look in the other five'
                    : 'Only ever the unit’s own brand'}
                </p>
              </div>
              <span className={`relative w-9 h-5 rounded-full shrink-0 transition-colors ${settings.specsAllBrands ? 'bg-sky-500' : 'bg-slate-200'}`}>
                <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-all ${settings.specsAllBrands ? 'left-[18px]' : 'left-0.5'}`} />
              </span>
            </button>

            {/* Where the figures come from. Listed rather than summarised:
                "check the manual" means nothing without the manual's address. */}
            <div className="px-4 py-3 border-t border-slate-50">
              <div className="flex items-center justify-between">
                <p className="text-sm text-slate-600">Sources</p>
                <button type="button" onClick={reloadSpecs} disabled={specsBusy}
                  className="text-xs font-semibold text-sky-600 active:text-sky-800 disabled:opacity-50">
                  {specsBusy ? 'Working…' : 'Reload'}
                </button>
              </div>

              {specsError && <p className="text-xs text-red-500 mt-1.5">{specsError}</p>}
              {specsMsg && <p className="text-xs text-green-600 mt-1.5">{specsMsg}</p>}

              {specs && (
                <>
                  <div className="mt-2 space-y-1.5">
                    {Object.entries(specs.brands || {}).map(([key, b]) => (
                      <div key={key} className="flex items-baseline gap-2">
                        <span className="text-[12px] font-semibold text-slate-700 w-20 shrink-0">{b.name}</span>
                        <span className="text-[11px] text-slate-400 shrink-0">{b.count ?? 0} cards</span>
                        {b.home ? (
                          <a href={b.home} target="_blank" rel="noopener noreferrer"
                            className="text-[11px] text-sky-600 truncate ml-auto text-right">
                            {b.homeLabel || b.home.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]} ↗
                          </a>
                        ) : <span className="ml-auto" />}
                      </div>
                    ))}
                  </div>

                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                    {sourceHosts(specs).slice(0, 6).map(h => (
                      <span key={h.host} className="text-[10px] text-slate-400">
                        {h.host} <b className="text-slate-500">{h.count}</b>
                      </span>
                    ))}
                  </div>

                  <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">
                    {specs.stored
                      ? `Uploaded${specs.storedLabel ? ` from ${specs.storedLabel}` : ''}.`
                      : 'The set that ships with the app.'}{' '}
                    {specs.cards.length} card{specs.cards.length === 1 ? '' : 's'}. Built {(specs.origin || specs.source)?.built || '—'},
                    manuals read {(specs.origin || specs.source)?.read || '—'}.
                  </p>
                  <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                    Figures change with model year — the links above are the documents they came from,
                    and each card carries its own.
                  </p>
                </>
              )}
            </div>

            <label className="w-full flex items-center gap-3 px-4 py-3.5 text-left border-t border-slate-50 active:bg-slate-50 cursor-pointer">
              <div className="flex-1">
                <p className="text-sm font-medium text-slate-800">Upload New Cards</p>
                <p className="text-xs text-slate-400">
                  A JSON export, converted on the way in. Goes to every device.
                </p>
              </div>
              <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-300" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M7.5 7.5 12 3m0 0 4.5 4.5M12 3v13.5" /></svg>
              <input type="file" accept=".json,application/json" className="hidden" disabled={specsBusy}
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; handleSpecsUpload(f) }} />
            </label>

            {specs?.stored && (
              <button
                onClick={() => (specsArmed ? handleSpecsRevert() : setSpecsArmed(true))}
                disabled={specsBusy}
                className={`w-full flex items-center gap-3 px-4 py-3.5 text-left border-t border-slate-50 disabled:opacity-50 ${
                  specsArmed ? 'bg-red-50 active:bg-red-100' : 'active:bg-slate-50'
                }`}
              >
                <div className="flex-1">
                  <p className={`text-sm font-medium ${specsArmed ? 'text-red-600' : 'text-slate-800'}`}>
                    {specsArmed ? 'Tap again to drop the uploaded cards' : 'Use the Built-in Cards'}
                  </p>
                  <p className={`text-xs ${specsArmed ? 'text-red-400' : 'text-slate-400'}`}>
                    {specsArmed ? 'The uploaded file is not kept' : 'Discards the upload on every device'}
                  </p>
                </div>
              </button>
            )}

          </SubAccordion>

          <SubAccordion
            title="Send It parcels"
            subtitle={`Fork ${((settings.postalFork || PARCEL_DEFAULTS.fork).weightGrams / 1000).toFixed(1)}kg · Shock ${
              ((settings.postalShock || PARCEL_DEFAULTS.shock).weightGrams / 1000).toFixed(1)}kg${
              settings.postalServiceCode ? ` · ${settings.postalServiceCode}` : ''}`}
          >
            {/* Mirrors the two products in Click & Drop. A job with both goes
                in one box: the fork's, with the weights added together. */}
            {['fork', 'shock'].map(kind => {
              const key = kind === 'fork' ? 'postalFork' : 'postalShock'
              const cfg = { ...PARCEL_DEFAULTS[kind], ...(settings[key] || {}) }
              const set = p => patch(key, { ...cfg, ...p })
              return (
                <div key={kind}>
                  <p className="px-4 pt-3 pb-1 text-[10px] font-bold text-slate-400 uppercase tracking-widest capitalize">{kind}</p>
                  <FieldRow label="Weight">
                    <InlineInput type="number" suffix="g" value={cfg.weightGrams}
                      onChange={v => set({ weightGrams: parseInt(v) || 0 })} placeholder="5000" />
                  </FieldRow>
                  <FieldRow label="Package Format">
                    <select value={cfg.packageFormat}
                      onChange={e => set({ packageFormat: e.target.value })}
                      className="text-sm text-right bg-transparent outline-none text-slate-800 w-full">
                      {PACKAGE_FORMATS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                  </FieldRow>
                  <FieldRow label="Click & Drop SKU">
                    <InlineInput value={cfg.sku} onChange={v => set({ sku: v })} placeholder="1002" />
                  </FieldRow>
                </div>
              )
            })}

            <div className="px-4 py-3 border-t border-slate-50">
              <div className="flex items-center justify-between">
                <p className="text-sm text-slate-600">Postage Service</p>
                <button type="button" onClick={loadPostageServices} disabled={cdLoading}
                  className="text-xs font-semibold text-sky-600 active:text-sky-800 disabled:opacity-50">
                  {cdLoading ? 'Asking Royal Mail…' : cdServices === null ? 'Show services' : 'Refresh'}
                </button>
              </div>
              {cdError ? (
                <p className="text-xs text-red-500 mt-1.5">{cdError}</p>
              ) : cdServices === null ? (
                <p className="text-xs text-slate-400 mt-1.5">
                  {settings.postalServiceCode
                    ? `Default: ${settings.postalServiceCode}`
                    : 'No default — Click & Drop picks for you unless you choose one.'}
                </p>
              ) : cdServices.length === 0 ? (
                <p className="text-xs text-slate-400 mt-1.5">Nothing came back for that weight and format.</p>
              ) : (
                <select
                  value={settings.postalServiceCode || ''}
                  onChange={e => patch('postalServiceCode', e.target.value)}
                  className="w-full mt-2 text-sm bg-white border border-slate-200 rounded-lg px-2 py-1.5 outline-none"
                >
                  <option value="">No default</option>
                  {cdServices.map(sv => (
                    <option key={sv.serviceCode} value={sv.serviceCode}>
                      {sv.serviceName} — £{Number(sv.cost ?? 0).toFixed(2)}
                    </option>
                  ))}
                </select>
              )}
              <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">
                Prices come from your own Click &amp; Drop account and move with weight, so this is a
                starting point — each job lets you change it before sending. Priced here at the fork
                weight, which is the heavier of the two.
              </p>
            </div>
          </SubAccordion>
        </Accordion>

        <Accordion title="Statuses" icon={iconStatus}>
          <StatusEditor
            statusConfig={settings.statusConfig}
            statusLabels={settings.statusLabels}
            onChange={v => patch('statusLabels', v)}
          />
        </Accordion>

        <Accordion title="Brands" icon={iconTag}>
          <BrandEditor
            brands={settings.brands}
            bookingBrands={settings.bookingBrands ?? settings.brands.filter(b => !PUBLIC_BRAND_EXCLUDE.includes(b))}
            models={settings.models}
            bookingModels={settings.bookingModels}
            onChange={(brands, bookingBrands) => updateSettings({ brands, bookingBrands })}
          />
        </Accordion>

        <Accordion title="Models" icon={iconList}>
          <ModelEditor
            brands={settings.brands}
            bookingBrands={settings.bookingBrands ?? settings.brands}
            models={settings.models}
            settingsModels={settings.models}
            bookingModels={settings.bookingModels}
            onChange={(models, bookingModels) => updateSettings({ models, bookingModels })}
          />
        </Accordion>

        <Accordion title="Data & Backup" icon={iconDb}>
          <button onClick={exportJobs} className="w-full flex items-center gap-3 px-4 py-3.5 text-left active:bg-slate-50 border-b border-slate-50">
            <div className="flex-1">
              <p className="text-sm font-medium text-slate-800">Export Jobs</p>
              <p className="text-xs text-slate-400">{jobs.length} jobs · {jobs.flatMap(j => j.units || []).length} units</p>
            </div>
            {exporting === 'jobs' ? <span className="text-xs text-green-600 font-medium">Downloading…</span>
              : <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-300" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>}
          </button>
          <button onClick={exportCustomers} className="w-full flex items-center gap-3 px-4 py-3.5 text-left active:bg-slate-50">
            <div className="flex-1">
              <p className="text-sm font-medium text-slate-800">Export Customers</p>
              <p className="text-xs text-slate-400">{customers.length} customers</p>
            </div>
            {exporting === 'customers' ? <span className="text-xs text-green-600 font-medium">Downloading…</span>
              : <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-300" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>}
          </button>
          <SubAccordion
            title="Promo Jobs"
            subtitle={!promoReady
              ? 'Needs supabase-promo.sql'
              : promoJobs === null
                ? 'Counting…'
                : promoCount === 0
                  ? 'None flagged'
                  : `${promoCount} job${promoCount === 1 ? '' : 's'} · £${promoValue.toFixed(0)}` +
                    (promoArchived ? ` · ${promoArchived} archived` : '')}
          >
          {!promoReady ? (
            <div className="px-4 py-3.5 border-t border-slate-100">
              <p className="text-xs text-slate-400">Run supabase-promo.sql in the Supabase SQL editor to enable these.</p>
            </div>
          ) : (
            <>
              <button onClick={exportPromo} disabled={!promoCount || promoBusy === 'export'}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-left border-t border-slate-100 active:bg-slate-50 disabled:opacity-50">
                <div className="flex-1">
                  <p className="text-sm font-medium text-slate-800">Export CSV</p>
                  <p className="text-xs text-slate-400">Every promo job, archived ones too</p>
                </div>
                {promoBusy === 'export'
                  ? <span className="text-xs text-green-600 font-medium">Downloading…</span>
                  : <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-300" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" /></svg>}
              </button>

              <button
                onClick={() => (promoArmed ? runPromoDelete() : armPromoDelete())}
                disabled={!promoCount || promoBusy === 'delete'}
                className={`w-full flex items-center gap-3 px-4 py-3.5 text-left border-t border-slate-50 disabled:opacity-50 ${
                  promoArmed ? 'bg-red-50 active:bg-red-100' : 'active:bg-slate-50'
                }`}
              >
                <div className="flex-1">
                  <p className={`text-sm font-medium ${promoArmed ? 'text-red-600' : 'text-slate-800'}`}>
                    {promoArmed
                      ? `Tap again to delete ${promoCount} promo job${promoCount === 1 ? '' : 's'} — this cannot be undone`
                      : 'Delete All Promo Jobs'}
                  </p>
                  <p className={`text-xs ${promoArmed ? 'text-red-400' : 'text-slate-400'}`}>
                    {promoArmed
                      ? 'CSV saved to your downloads — that file is the only way back'
                      : 'Saves the CSV first, then removes them from every report'}
                  </p>
                  <p className={`text-xs ${promoArmed ? 'text-red-400' : 'text-slate-400'}`}>
                    {promoArmed
                      ? 'Customers left with no jobs go too'
                      : 'A customer with only promo work is removed with it'}
                  </p>
                </div>
                {promoBusy === 'delete'
                  ? <span className="text-xs text-red-500 font-medium">Deleting…</span>
                  : <svg viewBox="0 0 24 24" className={`w-4 h-4 ${promoArmed ? 'text-red-400' : 'text-slate-300'}`} fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" /></svg>}
              </button>

              <label className="w-full flex items-center gap-3 px-4 py-3.5 text-left border-t border-slate-50 active:bg-slate-50 cursor-pointer">
                <div className="flex-1">
                  <p className="text-sm font-medium text-slate-800">Import CSV</p>
                  <p className="text-xs text-slate-400">
                    {promoBusy === 'import' ? 'Importing…' : 'From a promo CSV this app wrote'}
                  </p>
                </div>
                <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-300" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M7.5 7.5 12 3m0 0 4.5 4.5M12 3v13.5" /></svg>
                <input type="file" accept=".csv,text/csv" className="hidden"
                  disabled={promoBusy === 'import'}
                  onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; importPromo(f) }} />
              </label>

              {promoMsg && (
                <p className={`px-4 pb-3 text-xs ${promoMsg.startsWith('Could not') ? 'text-red-500' : 'text-green-600'}`}>
                  {promoMsg}
                </p>
              )}
            </>
          )}
          </SubAccordion>

          <button
            onClick={() => (armed ? resetTraffic() : setArmed(true))}
            disabled={clearing || events === 0 || events === null}
            className={`w-full flex items-center gap-3 px-4 py-3.5 text-left border-t border-slate-50 disabled:opacity-50 ${
              armed ? 'bg-red-50 active:bg-red-100' : 'active:bg-slate-50'
            }`}
          >
            <div className="flex-1">
              <p className={`text-sm font-medium ${armed ? 'text-red-600' : 'text-slate-800'}`}>
                {armed ? 'Tap again to delete — this cannot be undone' : 'Reset Web Traffic'}
              </p>
              <p className={`text-xs ${armed ? 'text-red-400' : 'text-slate-400'}`}>
                {events === null
                  ? 'Not collecting yet'
                  : cleared
                    ? 'Cleared'
                    : `${events} event${events === 1 ? '' : 's'} recorded`}
              </p>
            </div>
            {clearing
              ? <span className="text-xs text-red-500 font-medium">Clearing…</span>
              : cleared
                ? <span className="text-xs text-green-600 font-medium">Done</span>
                : <svg viewBox="0 0 24 24" className={`w-4 h-4 ${armed ? 'text-red-400' : 'text-slate-300'}`} fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" /></svg>}
          </button>
        </Accordion>

        <Accordion title="Coming Soon" icon={iconClock}>
          {[
            ['Service Reminders', 'Notify customers when their job is ready'],
            ['Staff Accounts', 'Invite team members with role-based access'],
            ['Invoicing', 'Generate and send PDF invoices from jobs'],
            ['Parts Ordering', 'Track parts orders and link to jobs'],
          ].map(([label, sub]) => (
            <div key={label} className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-50 last:border-0 opacity-50">
              <div>
                <p className="text-sm font-medium text-slate-700">{label}</p>
                <p className="text-xs text-slate-400">{sub}</p>
              </div>
            </div>
          ))}
        </Accordion>

        <Accordion title="Account" icon={iconUser}>
          <button onClick={() => supabase.auth.signOut()}
            className="w-full flex items-center px-4 py-3.5 text-left active:bg-slate-50">
            <p className="text-sm font-medium text-red-500">Sign Out</p>
          </button>
        </Accordion>

        <p className="text-center text-xs text-slate-300 pt-2">
          Flow State Suspension · Work State
          <br />
          <span className="tabular-nums">Build {BUILD_STAMP}</span>
        </p>
      </div>
    </div>
  )
}
