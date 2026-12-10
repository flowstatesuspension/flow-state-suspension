import { useState, useEffect, useRef } from 'react'
import { format, addDays, parseISO } from 'date-fns'
import { STATUS_CONFIG, STATUS_ORDER } from '../constants'
import { getEntriesForUnit, updateEntryDuration, deleteEntry, formatHMS } from '../lib/timeEntries'
import { waLink } from '../lib/phone'
import ClickDropPanel from './ClickDropPanel'
import SpecSheet from './SpecSheet'
import SerialScanner from './SerialScanner'
import { useCoarsePointer } from '../hooks/useCoarsePointer'

const TODAY = format(new Date(), 'yyyy-MM-dd')

function blankUnit() {
  return { id: null, brand: '', model: '', serial_number: '', status: 'booked_in', parts_notes: '', price: '' }
}


function jobTotal(units) {
  return units.reduce((sum, u) => sum + (parseFloat(u.price) || 0), 0)
}

export default function JobModal({ job, customers, onSave, onDelete, onArchive, onRestore, onClose, settings, onStartTimer, activeTimer, timerStopKey }) {
  const isNew = !job?.id
  const nameRef = useRef(null)
  const phoneRef = useRef(null)
  const turnaroundDays = settings?.turnaroundDays ?? 3
  const brands = settings?.brands?.length ? settings.brands : ['Fox', 'Rockshox', 'Postage', 'Other']
  const allModels = settings?.models ?? {}
  const defaultUnitPrice = String(settings?.defaultUnitPrice ?? 120)
  const defaultPickup = format(addDays(new Date(), turnaroundDays), 'yyyy-MM-dd')
  const statusConfig = settings?.statusConfig ?? STATUS_CONFIG
  const statusOrder = settings?.statusOrder ?? STATUS_ORDER

  const [form, setForm] = useState({
    customer_name: job?.customers?.name || '',
    customer_email: job?.customers?.email || '',
    customer_phone: job?.customers?.phone || '',
    drop_off_date: job?.drop_off_date || TODAY,
    pickup_date: job?.pickup_date || defaultPickup,
    notes: job?.notes || '',
    promo: job?.promo === true,
  })
  const [units, setUnits] = useState(
    job?.units?.length ? job.units.map(u => ({
      id: u.id,
      brand: u.brand || '',
      model: u.model || '',
      serial_number: u.serial_number || '',
      status: u.status || 'booked_in',
      parts_notes: u.parts_notes || '',
      price: u.price != null ? String(u.price) : '',
    })) : [{ ...blankUnit(), price: defaultUnitPrice }]
  )
  const [nameSuggestions, setNameSuggestions] = useState([])
  const [hasTypedName, setHasTypedName] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [error, setError] = useState(null)
  const [copiedSerial, setCopiedSerial] = useState(null)
  const [noPhoneWarning, setNoPhoneWarning] = useState(false)
  // Customers change their mind, so how the job goes back is editable rather
  // than fixed at booking. Kept out of `form` because the return address is
  // saved against the customer, not the job, and reads this on the way past.
  const [isPostal, setIsPostal] = useState(job?.delivery_method === 'post')
  const hasClickDropOrder = Boolean(job?.clickdrop_order_id)
  const [returnAddress, setReturnAddress] = useState(job?.customers?.address || '')
  const [copiedAddress, setCopiedAddress] = useState(false)

  function copyAddress() {
    navigator.clipboard?.writeText(returnAddress.trim()).then(() => {
      setCopiedAddress(true)
      setTimeout(() => setCopiedAddress(false), 1600)
    }).catch(() => {})
  }
  const [pendingConfirm, setPendingConfirm] = useState(null) // { key, onConfirm }
  const [unitEntries, setUnitEntries] = useState({}) // { [unitId]: entries[] }
  const [editingEntry, setEditingEntry] = useState(null) // { id, h, m, s }
  const [expandedTimeUnits, setExpandedTimeUnits] = useState({})
  // Which unit's spec cards are open, if any
  const [specUnit, setSpecUnit] = useState(null)
  // Which unit is having its serial scanned. Touch only: a camera button on a
  // laptop is a button that opens a webcam pointed at your face.
  const [scanningUnit, setScanningUnit] = useState(null)
  const onPhone = useCoarsePointer()

  async function loadEntriesForUnit(unitId) {
    const entries = await getEntriesForUnit(unitId)
    setUnitEntries(prev => ({ ...prev, [unitId]: entries }))
  }

  useEffect(() => {
    if (!job?.id) return
    units.forEach(u => { if (u.id) loadEntriesForUnit(u.id) })
  }, [job?.id, timerStopKey])

  useEffect(() => {
    if (!hasTypedName || !form.customer_name.trim()) { setNameSuggestions([]); return }
    const q = form.customer_name.toLowerCase()
    setNameSuggestions(customers.filter(c => c.name.toLowerCase().includes(q)).slice(0, 5))
  }, [form.customer_name, customers, hasTypedName])

  function pickCustomer(c) {
    setForm(f => ({ ...f, customer_name: c.name, customer_email: c.email || '', customer_phone: c.phone || '' }))
    if (c.address) setReturnAddress(c.address)
    setNameSuggestions([])
    setHasTypedName(false)
  }

  function setField(key, val) {
    setForm(f => {
      const next = { ...f, [key]: val }
      if (key === 'drop_off_date') {
        const newPickup = format(addDays(new Date(val), turnaroundDays), 'yyyy-MM-dd')
        if (f.pickup_date === defaultPickup || f.pickup_date <= val) next.pickup_date = newPickup
      }
      return next
    })
  }

  function setUnitField(idx, key, val) {
    setUnits(us => us.map((u, i) => i === idx ? { ...u, [key]: val } : u))
  }

  function addUnit() { setUnits(us => [...us, { ...blankUnit(), price: defaultUnitPrice }]) }
  function removeUnit(idx) { setUnits(us => us.filter((_, i) => i !== idx)) }

  function handleWhatsApp() {
    const link = waLink(form.customer_phone)
    if (!link) {
      setNoPhoneWarning(true)
      phoneRef.current?.focus()
      return
    }
    setNoPhoneWarning(false)
    window.open(link, '_blank')
  }

  async function handleSave() {
    if (!form.customer_name.trim()) { setError('Customer name is required'); return }
    if (!form.drop_off_date) { setError('Drop-off date is required'); return }
    if (units.some(u => !u.brand.trim())) { setError('Each unit needs a brand'); return }
    setSaving(true); setError(null)
    try {
      await onSave({
        ...form,
        id: job?.id,
        customer_id: job?.customer_id,
        delivery_method: isPostal ? 'post' : 'dropoff',
        customer_address: isPostal ? returnAddress.trim() : undefined,
      }, units)
      onClose()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    setDeleting(true)
    try { await onDelete(job.id); onClose() }
    catch (e) { setError(e.message); setDeleting(false) }
  }

  const [archiveError, setArchiveError] = useState(null)

  async function handleArchive() {
    setArchiveError(null)
    setArchiving(true)
    try {
      await onArchive(job.id)
      onClose()
    } catch (e) {
      setArchiveError(e?.message || 'Archive failed')
      setArchiving(false)
    }
  }

  async function handleRestore() {
    setArchiving(true)
    try { await onRestore(job.id); onClose() }
    catch (e) { setError(e.message); setArchiving(false) }
  }

  const isArchived = job?.archived === true
  const allOnHold = !isNew && units.length > 0 && units.every(u => u.status === 'on_hold')

  const total = jobTotal(units)

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end md:justify-center md:items-center bg-black/50"
      onClick={e => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white rounded-t-2xl md:rounded-2xl flex flex-col max-h-[92vh] md:max-h-[88vh] w-full md:w-[480px] md:shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 shrink-0 safe-top md:pt-3">
          <button onClick={onClose} className="text-sky-600 font-medium text-sm">Cancel</button>
          {/* The number is the job's identity — no need to label the card as
              well, you know what you opened. New jobs have no number yet. */}
          {job?.job_number ? (
            <h2 className="rounded-full bg-slate-100 border border-slate-200 px-3 py-1 text-sm font-bold text-slate-700 tabular-nums">
              {job.job_number}
            </h2>
          ) : (
            <h2 className="font-bold text-slate-900">{isNew ? 'New Job' : 'Job'}</h2>
          )}
          <button onClick={handleSave} disabled={saving} className="text-sky-600 font-semibold text-sm disabled:opacity-40">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>

        {isPostal && (
          <div className="shrink-0 flex items-center gap-2 px-4 py-2 bg-violet-600">
            <svg viewBox="0 0 24 24" className="w-4 h-4 text-white shrink-0" fill="none" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25V18a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18V8.25m18 0A2.25 2.25 0 0 0 18.75 6H5.25A2.25 2.25 0 0 0 3 8.25m18 0-9 5.25-9-5.25" />
            </svg>
            <span className="text-[11px] font-bold text-white uppercase tracking-widest">Send It</span>
            <span className="text-[11px] text-violet-200">goes back by post</span>
            {!returnAddress.trim() && (
              <span className="ml-auto text-[10px] font-bold text-amber-200">No address</span>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto scrollbar-none p-4 space-y-3">
          {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700">{error}</div>}

          {/* Customer */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <input
                ref={nameRef}
                value={form.customer_name}
                onChange={e => { setHasTypedName(true); setField('customer_name', e.target.value) }}
                placeholder="Customer name *"
                className="input w-full"
              />
              {nameSuggestions.length > 0 && (
                <div className="absolute top-full left-0 right-0 bg-white border border-slate-200 rounded-lg shadow-lg mt-1 z-10 overflow-hidden">
                  {nameSuggestions.map(c => (
                    <button key={c.id} onClick={() => pickCustomer(c)} className="w-full text-left px-3 py-2 text-sm hover:bg-sky-50 flex flex-col">
                      <span className="font-semibold text-slate-800">{c.name}</span>
                      {c.phone && <span className="text-xs text-slate-400">{c.phone}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {/* Promo — unlabelled on purpose; the tooltip carries the word.
                outline-none kills the ring a tap leaves behind, focus-visible
                keeps it for anyone arriving by keyboard. */}
            <button
              type="button"
              onClick={() => setField('promo', !form.promo)}
              aria-pressed={form.promo}
              aria-label="Promo job"
              title="Promo job"
              className="w-6 h-6 rounded border border-slate-300 flex items-center justify-center shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            >
              {form.promo && (
                <svg viewBox="0 0 24 24" className="w-4 h-4 text-slate-900" fill="none" stroke="currentColor" strokeWidth={3}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              )}
            </button>
            </div>
            <input value={form.customer_email} onChange={e => setField('customer_email', e.target.value)} placeholder="Email" type="email" className="input w-full" />
            <div className="flex gap-2 items-center">
              <input
                ref={phoneRef}
                value={form.customer_phone}
                onChange={e => { setField('customer_phone', e.target.value); setNoPhoneWarning(false) }}
                placeholder="Phone (e.g. +447700900000)"
                type="tel"
                className={`input flex-1 ${noPhoneWarning ? 'border-amber-400 ring-1 ring-amber-300' : ''}`}
              />
              <button
                type="button"
                onClick={handleWhatsApp}
                title={form.customer_phone ? `WhatsApp ${form.customer_phone}` : 'Add phone number to use WhatsApp'}
                className="shrink-0 w-10 h-10 rounded-xl flex items-center justify-center transition-opacity hover:opacity-80"
                style={{ backgroundColor: '#25D366' }}
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5 fill-white">
                  <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
                  <path d="M12 0C5.373 0 0 5.373 0 12c0 2.127.558 4.122 1.532 5.854L.057 23.885a.5.5 0 0 0 .612.612l6.03-1.474A11.953 11.953 0 0 0 12 24c6.627 0 12-5.373 12-12S18.627 0 12 0zm0 22c-1.907 0-3.686-.528-5.2-1.444l-.373-.222-3.868.945.965-3.868-.241-.384A9.944 9.944 0 0 1 2 12C2 6.477 6.477 2 12 2s10 4.477 10 10-4.477 10-10 10z"/>
                </svg>
              </button>
            </div>
            {noPhoneWarning && <p className="text-xs text-amber-600 font-medium">Add a phone number to use WhatsApp</p>}
          </div>

          {/* Dates */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="text-[10px] text-slate-400 mb-1 pl-0.5">Drop-off *</p>
              <input type="date" value={form.drop_off_date} onChange={e => setField('drop_off_date', e.target.value)} className="input w-full" />
            </div>
            <div>
              <p className="text-[10px] text-slate-400 mb-1 pl-0.5">Pickup</p>
              <input type="date" value={form.pickup_date} onChange={e => setField('pickup_date', e.target.value)} className="input w-full" />
            </div>
          </div>

          {/* How it goes back. A tick, like Promo — the banner, the return
              address and Click & Drop all follow from it. */}
          <button
            type="button"
            onClick={() => setIsPostal(v => !v)}
            aria-pressed={isPostal}
            className="flex items-center gap-2 py-0.5 text-left"
          >
            <span className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 ${
              isPostal ? 'bg-violet-600 border-violet-600' : 'border-slate-300'
            }`}>
              {isPostal && (
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" strokeWidth={3}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
            <span className={`text-sm ${isPostal ? 'font-semibold text-violet-700' : 'text-slate-600'}`}>
              Send It
            </span>
            <span className="text-[11px] text-slate-400">goes back by post</span>
          </button>
          {!isPostal && hasClickDropOrder && (
            <p className="text-[11px] text-amber-600 -mt-1">
              This job already has Click &amp; Drop order {job.clickdrop_order_id}. Saving it as a
              collection leaves that order behind in Click &amp; Drop — cancel it there if the parcel
              isn't going.
            </p>
          )}

          {/* Notes */}
          <textarea value={form.notes} onChange={e => setField('notes', e.target.value)} placeholder="Job notes…" rows={2} className="input w-full resize-none" />

          {/* Units */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Units</span>
              <button onClick={addUnit} className="text-sky-600 text-sm font-semibold">+ Add Unit</button>
            </div>

            <div className="space-y-3">
              {units.map((unit, idx) => (
                <div key={idx} className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-500">Unit {idx + 1}</span>
                      {unit.brand === 'Fox' && (<>
                        <a href="https://tech.ridefox.com/bike" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0" title="Fox Tech — Ride Fox">
                          <img src="/fox.png" alt="Fox" className="w-full h-full object-cover" />
                        </a>
                        <a href="https://www.silverfish-uk.com/customer/account/login/" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0" title="Silverfish UK">
                          <img src="/sf.png" alt="Silverfish" className="w-full h-full object-cover" />
                        </a>
                        <a href="/fox-fork-oil-volumes.html" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0" title="Fox Oil Volumes">
                          <img src="/oil.jpg" alt="Oil" className="w-full h-full object-cover" />
                        </a>
                        <a href="/fox-ifp-table.html" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0" title="Fox IFP Table">
                          <img src="/piston.jpg" alt="IFP" className="w-full h-full object-cover" />
                        </a>
                      </>)}
                      {/* Torques, oils and IFP for this unit. The brand and
                          model are right here, so nothing has to be searched. */}
                      {unit.brand.trim() && (
                        <button
                          type="button"
                          onClick={() => setSpecUnit(unit)}
                          title={`Specs for ${[unit.brand, unit.model].filter(Boolean).join(' ')}`}
                          aria-label="Spec cards"
                          className="w-5 h-5 rounded shrink-0 bg-slate-900 text-white flex items-center justify-center active:bg-slate-700"
                        >
                          <svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2.2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" />
                          </svg>
                        </button>
                      )}
                      {unit.brand === 'Rockshox' && (<>
                        <a href="https://trailhead.rockshox.com/en/product/search/serial" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0" title="Rockshox Trailhead">
                          <img src="https://trailhead.rockshox.com/favicon.ico" alt="Rockshox" className="w-full h-full object-cover"
                            onError={e => e.target.style.display='none'} />
                        </a>
                        <a href="https://www.zyrofisherb2b.co.uk/" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0 bg-slate-100 flex items-center justify-center" title="Zyro Fisher B2B">
                          <img src="https://www.zyrofisherb2b.co.uk/favicon.ico" alt="Zyro Fisher" className="w-full h-full object-cover"
                            onError={e => { e.target.style.display='none'; e.target.nextSibling.style.display='block' }} />
                          <span style={{display:'none'}} className="text-[7px] font-black text-slate-600 leading-none">ZF</span>
                        </a>
                        <a href="/rockshox-fork-oil-volumes.html" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0" title="Rockshox Oil Volumes">
                          <img src="/oil.jpg" alt="Oil" className="w-full h-full object-cover" />
                        </a>
                        <a href="/rockshox-ifp-table.html" target="_blank" rel="noopener noreferrer"
                          className="w-5 h-5 rounded overflow-hidden shrink-0" title="Rockshox IFP Table">
                          <img src="/piston.jpg" alt="IFP" className="w-full h-full object-cover" />
                        </a>
                      </>)}
                    </div>
                    {units.length > 1 && (
                      pendingConfirm?.key === `unit-${idx}` ? (
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-red-500 font-medium">Sure?</span>
                          <button onClick={() => setPendingConfirm(null)} className="text-xs text-slate-400 font-medium">Cancel</button>
                          <button onClick={() => { removeUnit(idx); setPendingConfirm(null) }} className="text-xs text-white bg-red-500 font-semibold px-2 py-0.5 rounded-md">Remove</button>
                        </div>
                      ) : (
                        <button onClick={() => setPendingConfirm({ key: `unit-${idx}` })} className="text-red-400 text-xs font-medium">Remove</button>
                      )
                    )}
                  </div>

                  {/* 2×2 grid: Brand | Model / Serial | £Price */}
                  <div className="grid grid-cols-2 gap-2">
                    <select value={unit.brand} onChange={e => { setUnitField(idx, 'brand', e.target.value); setUnitField(idx, 'model', '') }} className="input">
                      <option value="">Brand *</option>
                      {brands.map(b => <option key={b} value={b}>{b}</option>)}
                    </select>
                    {allModels[unit.brand]?.length > 0 ? (
                      <select value={unit.model} onChange={e => setUnitField(idx, 'model', e.target.value)} className="input">
                        <option value="">Model</option>
                        {allModels[unit.brand].map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    ) : (
                      <input value={unit.model} onChange={e => setUnitField(idx, 'model', e.target.value)} placeholder="Model" className="input" />
                    )}
                    <div className="relative">
                      <input value={unit.serial_number} onChange={e => setUnitField(idx, 'serial_number', e.target.value)} placeholder="Serial" className="input w-full pr-8" />
                      {!unit.serial_number && onPhone && (
                        <button type="button" onClick={() => setScanningUnit(idx)}
                          aria-label="Scan the serial with the camera" title="Scan with the camera"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded text-slate-400 active:text-sky-600">
                          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z" />
                            <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z" />
                          </svg>
                        </button>
                      )}
                      {unit.serial_number && (
                        <button type="button" onClick={() => {
                          navigator.clipboard.writeText(unit.serial_number)
                          setCopiedSerial(idx)
                          setTimeout(() => setCopiedSerial(c => c === idx ? null : c), 1500)
                        }} className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded" title="Copy serial">
                          {copiedSerial === idx
                            ? <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-green-500" fill="none" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" /></svg>
                            : <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-slate-300" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184" /></svg>
                          }
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm pointer-events-none">£</span>
                      <input type="number" min="0" step="0.01" value={unit.price} onChange={e => setUnitField(idx, 'price', e.target.value)} placeholder="0" className="input w-full pl-6" />
                    </div>
                  </div>

                  {/* Status — single line, compact pills */}
                  <div className="flex gap-1 flex-nowrap">
                    {statusOrder.map(s => {
                      const cfg = statusConfig[s]
                      const active = unit.status === s
                      return (
                        <button key={s} onClick={() => setUnitField(idx, 'status', s)}
                          className="flex-1 rounded-full px-1 py-1 text-[10px] font-semibold border transition-all text-center leading-tight"
                          style={active ? { backgroundColor: cfg.bg, color: '#fff', borderColor: cfg.bg } : { backgroundColor: '#fff', color: cfg.text, borderColor: cfg.border }}
                        >{cfg.label}</button>
                      )
                    })}
                  </div>

                  <textarea value={unit.parts_notes} onChange={e => setUnitField(idx, 'parts_notes', e.target.value)} placeholder="Parts / notes…" rows={2} className="input w-full resize-none text-xs" />

                  {/* Per-unit time tracking — only for saved units */}
                  {!isNew && unit.id && onStartTimer && (() => {
                    const entries = unitEntries[unit.id] || []
                    const total = entries.reduce((s, e) => s + (e.duration_seconds || 0), 0)
                    const isRunning = activeTimer?.unit?.id === unit.id
                    const expanded = expandedTimeUnits[unit.id] ?? false
                    return (
                      <div className="border-t border-slate-200 pt-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Time</span>
                            {total > 0 && (
                              <button onClick={() => setExpandedTimeUnits(prev => ({ ...prev, [unit.id]: !expanded }))}
                                className="flex items-center gap-1 text-[10px] font-bold text-slate-600 hover:text-slate-800">
                                {formatHMS(total)}
                                {entries.length > 0 && (
                                  <svg viewBox="0 0 24 24" className={`w-3 h-3 transition-transform ${expanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="m19 9-7 7-7-7" />
                                  </svg>
                                )}
                              </button>
                            )}
                          </div>
                          <button
                            onClick={() => onStartTimer(job, unit)}
                            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                              isRunning
                                ? 'bg-sky-500 text-white border-sky-500'
                                : 'bg-white text-slate-600 border-slate-300 active:bg-slate-50'
                            }`}
                          >
                            {isRunning
                              ? <><span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse block" /> Recording</>
                              : <><svg viewBox="0 0 24 24" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> Record</>
                            }
                          </button>
                        </div>
                        {expanded && entries.map(entry => {
                          const isEditing = editingEntry?.id === entry.id
                          return (
                            <div key={entry.id} className="flex items-center gap-2 bg-white border border-slate-100 rounded-lg px-2.5 py-1.5">
                              <div className="flex-1 min-w-0">
                                <p className="text-[10px] text-slate-400">{format(parseISO(entry.started_at), 'd MMM, HH:mm')}</p>
                                {isEditing ? (
                                  <div className="flex items-center gap-1 mt-0.5">
                                    {['h', 'm', 's'].map(key => (
                                      <div key={key} className="flex items-center gap-0.5">
                                        <input type="number" min="0" max={key === 'h' ? 99 : 59}
                                          value={editingEntry[key]}
                                          onChange={e => setEditingEntry(ed => ({ ...ed, [key]: Math.max(0, Math.min(key === 'h' ? 99 : 59, Number(e.target.value))) }))}
                                          className="w-9 text-center border border-slate-300 rounded text-xs py-0.5" />
                                        <span className="text-[10px] text-slate-400">{key}</span>
                                      </div>
                                    ))}
                                    <button onClick={async () => {
                                      const secs = editingEntry.h * 3600 + editingEntry.m * 60 + editingEntry.s
                                      await updateEntryDuration(entry.id, secs)
                                      setEditingEntry(null)
                                      loadEntriesForUnit(unit.id)
                                    }} className="ml-1 text-[10px] font-bold text-sky-600 px-2 py-0.5 bg-sky-50 rounded">Save</button>
                                    <button onClick={() => setEditingEntry(null)} className="text-[10px] text-slate-400 px-1">✕</button>
                                  </div>
                                ) : (
                                  <p className="text-xs font-mono font-bold text-slate-700">
                                    {entry.duration_seconds ? formatHMS(entry.duration_seconds) : <span className="text-sky-400 animate-pulse text-[10px]">Running…</span>}
                                  </p>
                                )}
                              </div>
                              {!isEditing && entry.duration_seconds && (
                                pendingConfirm?.key === `entry-${entry.id}` ? (
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-[10px] text-red-500 font-medium">Sure?</span>
                                    <button onClick={() => setPendingConfirm(null)} className="text-[10px] text-slate-400 font-medium">Cancel</button>
                                    <button onClick={async () => {
                                      await deleteEntry(entry.id)
                                      setPendingConfirm(null)
                                      loadEntriesForUnit(unit.id)
                                    }} className="text-[10px] text-white bg-red-500 font-semibold px-2 py-0.5 rounded-md">Delete</button>
                                  </div>
                                ) : (
                                  <div className="flex gap-0.5 shrink-0">
                                    <button onClick={() => {
                                      const s = entry.duration_seconds
                                      setEditingEntry({ id: entry.id, h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 })
                                    }} className="p-1.5 text-slate-300 active:text-slate-600">
                                      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487z" /></svg>
                                    </button>
                                    <button onClick={() => setPendingConfirm({ key: `entry-${entry.id}` })} className="p-1.5 text-slate-300 active:text-red-500">
                                      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" /></svg>
                                    </button>
                                  </div>
                                )
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )
                  })()}
                </div>
              ))}
            </div>

            {/* Job total */}
            {units.length > 0 && (
              <div className="flex items-center justify-between mt-3 px-3 py-2.5 bg-slate-100 rounded-xl">
                <span className="text-sm font-semibold text-slate-600">Job Total</span>
                <span className="text-lg font-bold text-slate-900">£{total.toFixed(2)}</span>
              </div>
            )}
          </div>


          {/* Return address, kept near the end — it matters when the work is
              finished, not while you're setting the job up. Edits here save
              back to the customer record. */}
          {isPostal && (
            <div className="rounded-xl border border-violet-200 bg-violet-50 p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-violet-700 uppercase tracking-wide">
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25V18a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18V8.25m18 0A2.25 2.25 0 0 0 18.75 6H5.25A2.25 2.25 0 0 0 3 8.25m18 0-9 5.25-9-5.25" />
                  </svg>
                  Return address
                </span>
                {returnAddress.trim() && (
                  <button type="button" onClick={copyAddress}
                    className="text-[11px] font-semibold text-violet-600 active:text-violet-800">
                    {copiedAddress ? 'Copied' : 'Copy'}
                  </button>
                )}
              </div>
              <textarea
                value={returnAddress}
                onChange={e => setReturnAddress(e.target.value)}
                rows={4}
                placeholder="No return address — add one"
                className="input w-full font-mono text-[13px] leading-snug"
              />
              {!returnAddress.trim() && (
                <p className="text-[11px] text-amber-600 font-medium mt-1.5">
                  This is a Send It job but has no return address.
                </p>
              )}

              {/* Royal Mail sits inside the Send It block: it is the same
                  address, read a second way. Saved jobs only — the order needs
                  a job number to reference and a row to write back to. */}
              {!isNew && returnAddress.trim() && (
                <div className="mt-2.5">
                  <ClickDropPanel
                    job={job}
                    address={returnAddress}
                    customerName={form.customer_name}
                    email={form.customer_email}
                    phone={form.customer_phone}
                    value={total}
                    settings={settings}
                  />
                </div>
              )}
            </div>
          )}

          {/* Archive / Restore / Delete */}
          {!isNew && (
            <section className="pt-2 border-t border-slate-100 space-y-2">
              {/* Restore button — only shown on archived jobs (accessed via customer record) */}
              {isArchived && (
                <button onClick={handleRestore} disabled={archiving}
                  className="w-full py-2.5 text-amber-600 text-sm font-medium rounded-xl border border-amber-200 hover:bg-amber-50 disabled:opacity-40">
                  {archiving ? 'Restoring…' : 'Restore Job'}
                </button>
              )}

              {/* Archive — only for on-hold jobs that aren't already archived */}
              {!isArchived && allOnHold && (
                confirmArchive ? (
                  <div className="space-y-2">
                    <p className="text-sm text-amber-700 text-center font-medium">Archive this job? It will be hidden everywhere except this customer's record.</p>
                    {archiveError && <p className="text-xs text-red-600 text-center bg-red-50 rounded-lg px-2 py-1">{archiveError}</p>}
                    <div className="flex gap-2">
                      <button onClick={() => { setConfirmArchive(false); setArchiveError(null) }} className="flex-1 py-2.5 text-slate-600 text-sm font-medium rounded-xl border border-slate-200">Cancel</button>
                      <button onClick={handleArchive} disabled={archiving} className="flex-1 py-2.5 text-white bg-amber-500 text-sm font-semibold rounded-xl disabled:opacity-40">
                        {archiving ? 'Archiving…' : 'Archive'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button onClick={() => setConfirmArchive(true)} className="w-full py-2.5 text-amber-600 text-sm font-medium rounded-xl border border-amber-200 hover:bg-amber-50">
                    Archive Job
                  </button>
                )
              )}

              {/* Delete */}
              {!confirmDelete ? (
                <button onClick={() => setConfirmDelete(true)} className="w-full py-2.5 text-red-500 text-sm font-medium rounded-xl border border-red-200 hover:bg-red-50">Delete Job</button>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-red-600 text-center font-medium">Are you sure? This cannot be undone.</p>
                  <div className="flex gap-2">
                    <button onClick={() => setConfirmDelete(false)} className="flex-1 py-2.5 text-slate-600 text-sm font-medium rounded-xl border border-slate-200">Cancel</button>
                    <button onClick={handleDelete} disabled={deleting} className="flex-1 py-2.5 text-white bg-red-500 text-sm font-semibold rounded-xl disabled:opacity-40">
                      {deleting ? 'Deleting…' : 'Delete'}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      <style>{`
        .input { display:block; width:100%; border:1px solid #e2e8f0; border-radius:0.5rem; padding:0.5rem 0.625rem; font-size:0.875rem; background:white; color:#0f172a; outline:none; box-sizing:border-box; }
        .input.pl-6 { padding-left:1.5rem; }
        .input.pr-8 { padding-right:2rem; }
        .input:focus { border-color:#38bdf8; box-shadow:0 0 0 2px rgba(56,189,248,0.2); }
        .input::placeholder { color:#94a3b8; }
      `}</style>

      {specUnit && (
        <SpecSheet unit={specUnit} settings={settings} onClose={() => setSpecUnit(null)} />
      )}

      {scanningUnit !== null && (
        <SerialScanner
          onClose={() => setScanningUnit(null)}
          onFound={text => { setUnitField(scanningUnit, 'serial_number', text); setScanningUnit(null) }}
        />
      )}
    </div>
  )
}
