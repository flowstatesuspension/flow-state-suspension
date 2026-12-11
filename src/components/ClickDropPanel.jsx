import { useState, useEffect } from 'react'
import { format, parseISO } from 'date-fns'
import { listServices, createOrder, markDespatched, fetchOrderStatus, recordOrderOnJob,
         recordTrackingOnJob, clearOrderFromJob, trackingUrl, parseUKAddress,
         classifyUnit, isPostageLine, parcelFor, describeParcel, PARCEL_KINDS, PACKAGE_FORMATS } from '../lib/clickDrop'

const CLICK_AND_DROP = 'https://business.parcel.royalmail.com/orders/'

function Field({ label, value, onChange, placeholder, required, className = '' }) {
  return (
    <label className={`block ${className}`}>
      <span className="block text-[10px] text-violet-500 mb-0.5 pl-0.5">
        {label}{required && ' *'}
      </span>
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="input w-full text-[13px] py-1.5"
      />
    </label>
  )
}

/**
 * Push a Send It job to Royal Mail Click & Drop.
 *
 * On an OLP (pay as you go) account the API creates the order but cannot
 * return the label — postage is bought and printed in Click & Drop itself. So
 * this sends the order across and then hands you the link, rather than
 * pretending it can produce a label.
 */
export default function ClickDropPanel({ job, address, customerName, email, phone, value, settings }) {
  const sentAlready = job?.clickdrop_order_id
    ? { orderIdentifier: job.clickdrop_order_id, trackingNumber: job.tracking_number || null }
    : null

  const allUnits = job?.units || []
  // What actually travels, and what the customer was charged to send it.
  const units = allUnits.filter(u => !isPostageLine(u))
  const price = u => parseFloat(u.price) || 0
  const postageCharged = allUnits.filter(isPostageLine).reduce((t, u) => t + price(u), 0)
  const goodsValue = units.length ? units.reduce((t, u) => t + price(u), 0) : (value || 0)

  const [open, setOpen] = useState(false)
  const [addr, setAddr] = useState(() => ({ ...parseUKAddress(address), fullName: customerName || '' }))
  // What is in the box, one entry per unit. Guessed from the model, tap to fix.
  const [kinds, setKinds] = useState(() => units.map(classifyUnit))
  const [weightOverride, setWeightOverride] = useState(null)
  const [formatOverride, setFormatOverride] = useState(null)
  const [serviceCode, setServiceCode] = useState(settings?.postalServiceCode || '')
  const [services, setServices] = useState(null)       // null = not asked yet
  const [servicesError, setServicesError] = useState(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const [unrecorded, setUnrecorded] = useState(null)
  const [sent, setSent] = useState(sentAlready)
  const [despatching, setDespatching] = useState(false)
  const [despatched, setDespatched] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState(false)
  const [printedOn, setPrintedOn] = useState(null)
  const [copied, setCopied] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [linkId, setLinkId] = useState('')
  const [linking, setLinking] = useState(false)
  const [linkError, setLinkError] = useState(null)

  /**
   * Attach an order that already exists in Click & Drop.
   *
   * For a parcel booked in the portal rather than from here, or one whose
   * number was cleared and is wanted back. The number is checked against
   * Royal Mail before it is written, so a typo does not leave the job
   * pointing at a parcel that is not yours.
   */
  async function linkExisting() {
    const id = Number(String(linkId).trim())
    if (!Number.isFinite(id) || id <= 0) {
      setLinkError('That is not an order number.')
      return
    }
    setLinking(true)
    setLinkError(null)
    try {
      const info = await fetchOrderStatus(id)
      const result = { orderIdentifier: info.orderIdentifier ?? id, trackingNumber: info.trackingNumber || null }
      await recordOrderOnJob(job.id, result)
      setSent(result)
      setPrintedOn(info.printedOn || info.shippedOn || null)
      setChecked(true)
      setLinkId('')
    } catch (e) {
      setLinkError(/does not exist|no order/i.test(e.message)
        ? `Click & Drop has no order ${id}.`
        : e.message)
    } finally {
      setLinking(false)
    }
  }

  // Royal Mail says this when the order has been deleted at their end. The
  // job still holds its number, and nothing will make a new one until that
  // number is gone.
  const orderGone = /does not exist|not found/i.test(error || '')

  /**
   * Drop the order from the job so a fresh one can be sent.
   *
   * Only safe when the order really is gone from Click & Drop — otherwise the
   * next send buys a second lot of postage for the same parcel — so this asks
   * first unless Royal Mail has already said it cannot find it.
   */
  async function clearOrder() {
    setClearing(true)
    try {
      await clearOrderFromJob(job.id)
      setSent(null)
      setError(null)
      setChecked(false)
      setPrintedOn(null)
      setDespatched(false)
      setConfirmClear(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setClearing(false)
    }
  }

  // Re-read the address when the box above changes, until it has been touched.
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (touched || open) return
    setAddr({ ...parseUKAddress(address), fullName: customerName || '' })
  }, [address, customerName, touched, open])

  function setAddrField(key, v) { setTouched(true); setAddr(a => ({ ...a, [key]: v })) }

  const parcel = parcelFor(kinds, settings)
  const countedUnits = parcel.contents.reduce((t, c) => t + c.quantity, 0)
  const weight = weightOverride ?? String(parcel.weightInGrams)
  const pkgFormat = formatOverride ?? parcel.packageFormat

  async function loadServices() {
    setServicesError(null)
    setServices(null)
    try {
      const { services: list } = await listServices({
        weightInGrams: Number(weight) || undefined,
        postcode: addr.postcode || undefined,
        packageFormat: pkgFormat,
      })
      setServices(list)
      if (list.length && !list.some(s => s.serviceCode === serviceCode)) setServiceCode(list[0].serviceCode)
    } catch (e) {
      setServicesError(e.message)
      setServices([])
    }
  }

  async function send() {
    setError(null)
    setSending(true)
    try {
      const result = await createOrder({
        reference: job?.job_number ? String(job.job_number) : job?.id,
        fullName: addr.fullName || customerName || '',
        addressLine1: addr.addressLine1,
        addressLine2: addr.addressLine2,
        city: addr.city,
        county: addr.county,
        postcode: addr.postcode,
        email: email || '',
        phone: phone || '',
        weightInGrams: Number(weight) || 0,
        packageFormat: pkgFormat,
        serviceCode: serviceCode || '',
        value: goodsValue,
        // Royal Mail's own field for what you charged the customer to post it,
        // which is exactly what the Postage line on the job is.
        shippingCostCharged: postageCharged,
        contents: parcel.contents.map(c => ({
          ...c,
          // Split across what is actually listed, not across every unit on the
          // job: an item riding along unlisted still has to have its value in
          // the box, or the declared contents come to less than the order.
          unitValue: countedUnits ? Math.round((goodsValue / countedUnits) * 100) / 100 : 0,
        })),
        specialInstructions: job?.notes || '',
      })
      // The order exists at Royal Mail the moment that call returns. Writing
      // it to the job can still fail — the columns may not be there yet — and
      // if that threw, this would report failure for an order that was really
      // created, and the obvious next move would be to tap again and make a
      // second one. So the order is shown as sent either way, with a note.
      setSent(result)
      try {
        await recordOrderOnJob(job.id, result)
      } catch (e) {
        setUnrecorded(e.message)
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setSending(false)
    }
  }

  /**
   * Ask Click & Drop for the tracking number. It does not exist when the order
   * is created on a pay as you go account — Royal Mail assigns it when the
   * label is bought — so this is how it gets back here afterwards.
   */
  async function checkTracking() {
    if (!sent?.orderIdentifier) return
    setChecking(true)
    setError(null)
    try {
      const info = await fetchOrderStatus(sent.orderIdentifier)
      setPrintedOn(info.printedOn || info.shippedOn || null)
      setChecked(true)
      if (info.trackingNumber && info.trackingNumber !== sent.trackingNumber) {
        setSent(prev => ({ ...prev, trackingNumber: info.trackingNumber }))
        try { await recordTrackingOnJob(job.id, info.trackingNumber) } catch { /* shown, not saved */ }
      }
    } catch (e) {
      setError(e.message)
    } finally {
      setChecking(false)
    }
  }

  // Look once when the job is opened and the number is still missing. Cheap,
  // and it means the usual case — buy the label, come back later — just works.
  useEffect(() => {
    if (sent?.orderIdentifier && !sent.trackingNumber && !checked && !checking) checkTracking()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent?.orderIdentifier])

  function copyTracking() {
    navigator.clipboard?.writeText(sent.trackingNumber).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    }).catch(() => {})
  }

  async function despatch() {
    setDespatching(true)
    setError(null)
    try {
      await markDespatched(sent.orderIdentifier)
      setDespatched(true)
    } catch (e) {
      setError(e.message)
    } finally {
      setDespatching(false)
    }
  }

  const chosen = services?.find(s => s.serviceCode === serviceCode)
  const ready = addr.addressLine1.trim() && addr.city.trim() && Number(weight) > 0

  // ── Already sent ───────────────────────────────────────────────────────────
  if (sent) {
    return (
      <div className="rounded-xl border border-violet-200 bg-white p-3">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold text-violet-700 uppercase tracking-wide">Click &amp; Drop</span>
          <span className="text-[11px] text-slate-500">order {sent.orderIdentifier}</span>
          <a href={CLICK_AND_DROP} target="_blank" rel="noopener noreferrer"
            className="ml-auto text-[11px] font-semibold text-violet-600 active:text-violet-800">
            Open ↗
          </a>
        </div>
        {sent.trackingNumber ? (
          <div className="flex items-center gap-2 mt-1">
            <a href={trackingUrl(sent.trackingNumber)} target="_blank" rel="noopener noreferrer"
              className="text-[11px] font-mono font-semibold text-violet-700 underline decoration-violet-200 truncate">
              {sent.trackingNumber}
            </a>
            <button type="button" onClick={copyTracking}
              className="text-[11px] font-semibold text-violet-600 active:text-violet-800 shrink-0">
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[11px] text-slate-400">
              {checking ? 'Looking for the tracking number…' : 'No tracking number yet'}
            </span>
            {!checking && (
              <button type="button" onClick={checkTracking}
                className="text-[11px] font-semibold text-violet-600 active:text-violet-800">
                Check again
              </button>
            )}
          </div>
        )}
        {printedOn && (
          <p className="text-[10px] text-slate-400 mt-0.5">
            Label bought {format(parseISO(printedOn), 'd MMM yyyy, HH:mm')}
          </p>
        )}
        {job?.clickdrop_sent_at && (
          <p className="text-[10px] text-slate-400 mt-0.5">
            Sent {format(parseISO(job.clickdrop_sent_at), 'd MMM yyyy, HH:mm')}
          </p>
        )}
        {!sent.trackingNumber && (
          <p className="text-[11px] text-slate-400 mt-1.5">
            Buy and print the label in Click &amp; Drop — the tracking number appears here once you have.
          </p>
        )}
        {unrecorded && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 mt-1.5 leading-snug">
            The order was created, but it could not be saved against this job, so reopening will offer
            to send it again — write the number down. Run <b>supabase-clickdrop.sql</b> and it will stick next time.
            <span className="block text-amber-600/80 mt-0.5">{unrecorded}</span>
          </p>
        )}
        {error && <p className="text-[11px] text-red-600 mt-1.5">{error}</p>}

        {orderGone && (
          <div className="mt-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2 py-1.5">
            <p className="text-[11px] text-amber-800 leading-snug">
              That order is no longer at Royal Mail. Clear it here and the job can be sent again.
            </p>
            <button type="button" onClick={clearOrder} disabled={clearing}
              className="mt-1.5 w-full py-1.5 rounded-lg text-[11px] font-bold text-amber-900 bg-amber-100 border border-amber-300 active:bg-amber-200 disabled:opacity-50">
              {clearing ? 'Clearing…' : 'Clear it and start again'}
            </button>
          </div>
        )}

        <button type="button" onClick={despatch} disabled={despatching || despatched}
          className="mt-2 w-full py-1.5 rounded-lg text-[11px] font-bold text-violet-700 bg-violet-50 border border-violet-200 active:bg-violet-100 disabled:opacity-50">
          {despatched ? 'Marked despatched' : despatching ? 'Marking…' : 'Mark despatched'}
        </button>

        {!orderGone && (
          confirmClear ? (
            <div className="mt-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2 py-1.5">
              <p className="text-[11px] text-amber-800 leading-snug">
                Only do this if the order is gone from Click &amp; Drop. If it is still there,
                sending again buys postage for this parcel twice.
              </p>
              <div className="flex gap-1.5 mt-1.5">
                <button type="button" onClick={() => setConfirmClear(false)}
                  className="flex-1 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 bg-white border border-slate-200">
                  Keep it
                </button>
                <button type="button" onClick={clearOrder} disabled={clearing}
                  className="flex-1 py-1.5 rounded-lg text-[11px] font-bold text-amber-900 bg-amber-100 border border-amber-300 active:bg-amber-200 disabled:opacity-50">
                  {clearing ? 'Clearing…' : 'Clear it'}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmClear(true)}
              className="mt-1 w-full py-1 text-[10px] font-semibold text-slate-400 active:text-slate-600">
              Forget this order
            </button>
          )
        )}
      </div>
    )
  }

  // ── Not sent yet ───────────────────────────────────────────────────────────
  return (
    <div className="rounded-xl border border-violet-200 bg-white overflow-hidden">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-3 py-2.5 text-left active:bg-violet-50">
        <span className="text-[11px] font-bold text-violet-700 uppercase tracking-wide">Click &amp; Drop</span>
        <span className="text-[11px] text-slate-400">send this parcel to Royal Mail</span>
        <svg viewBox="0 0 24 24" className={`w-4 h-4 ml-auto text-violet-300 transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none" stroke="currentColor" strokeWidth={2.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="m19 9-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="px-3 pb-3 space-y-2 border-t border-violet-100 pt-2.5">
          <p className="text-[10px] text-slate-400 leading-snug">
            Split from the address above — check it before sending. The postcode is read reliably; the town is a guess.
          </p>

          <Field label="Name" value={addr.fullName} onChange={v => setAddrField('fullName', v)} />
          <Field label="Address line 1" required value={addr.addressLine1} onChange={v => setAddrField('addressLine1', v)} />
          <Field label="Address line 2" value={addr.addressLine2} onChange={v => setAddrField('addressLine2', v)} />
          <div className="grid grid-cols-2 gap-2">
            <Field label="Town" required value={addr.city} onChange={v => setAddrField('city', v)} />
            <Field label="Postcode" value={addr.postcode} onChange={v => setAddrField('postcode', v.toUpperCase())} />
          </div>

          {/* The box. One parcel for the job — a shock travelling with a fork
              goes in the fork's box, so the format is the largest thing in it
              and the weight is everything added up. */}
          {units.length > 0 && (
            <div className="rounded-lg border border-violet-100 bg-violet-50/60 p-2 space-y-1.5">
              {units.map((u, i) => (
                <div key={u.id ?? i} className="flex items-center gap-2">
                  <span className={`flex-1 min-w-0 truncate text-[11px] ${
                    kinds[i] === 'skip' ? 'text-slate-400 line-through' : 'text-slate-600'
                  }`}>
                    {[u.brand, u.model].filter(Boolean).join(' ') || `Unit ${i + 1}`}
                  </span>
                  <div className="flex rounded-md overflow-hidden border border-violet-200 shrink-0">
                    {PARCEL_KINDS.map(([k, label]) => (
                      <button key={k} type="button"
                        onClick={() => setKinds(ks => ks.map((v, n) => (n === i ? k : v)))}
                        className={`px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                          kinds[i] === k ? 'bg-violet-600 text-white' : 'bg-white text-violet-600'
                        }`}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-[10px] text-slate-500 pt-0.5">
                {describeParcel(parcel.counts)} → one {(PACKAGE_FORMATS.find(([k]) => k === pkgFormat) || [, pkgFormat])[1].toLowerCase()},
                {' '}{(Number(weight) / 1000).toFixed(1)}kg
              </p>
              {parcel.counts.skip > 0 && (
                <p className="text-[10px] text-slate-400">
                  {parcel.counts.skip === 1 ? '1 item is' : `${parcel.counts.skip} items are`} going in with
                  the rest, so {parcel.counts.skip === 1 ? 'it adds' : 'they add'} nothing of {parcel.counts.skip === 1 ? 'its' : 'their'} own.
                </p>
              )}
              {postageCharged > 0 && (
                <p className="text-[10px] text-slate-400">
                  £{postageCharged.toFixed(2)} postage charged — sent as the shipping cost, not as an item.
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="block text-[10px] text-violet-500 mb-0.5 pl-0.5">Weight (g)</span>
              <input type="number" inputMode="numeric" min="1" max="30000" value={weight}
                onChange={e => setWeightOverride(e.target.value)} className="input w-full text-[13px] py-1.5" />
            </label>
            <label className="block">
              <span className="block text-[10px] text-violet-500 mb-0.5 pl-0.5">Format</span>
              <select value={pkgFormat} onChange={e => setFormatOverride(e.target.value)}
                className="input w-full text-[13px] py-1.5">
                {PACKAGE_FORMATS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </label>
          </div>
          {(weightOverride !== null || formatOverride !== null) && (
            <button type="button"
              onClick={() => { setWeightOverride(null); setFormatOverride(null) }}
              className="text-[10px] font-semibold text-violet-600 active:text-violet-800">
              Back to the sizes from Settings
            </button>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-violet-500 pl-0.5">Service</span>
              <button type="button" onClick={loadServices}
                className="text-[11px] font-semibold text-violet-600 active:text-violet-800">
                {services === null ? 'Show prices' : 'Refresh'}
              </button>
            </div>
            {services === null ? (
              <p className="text-[11px] text-slate-400">
                {serviceCode ? `Using ${serviceCode} from Settings` : 'Click & Drop will use your account default'}
              </p>
            ) : servicesError ? (
              <p className="text-[11px] text-red-600">{servicesError}</p>
            ) : services.length === 0 ? (
              <p className="text-[11px] text-slate-400">No services came back for that weight and postcode.</p>
            ) : (
              <select value={serviceCode} onChange={e => setServiceCode(e.target.value)}
                className="input w-full text-[13px] py-1.5">
                {services.map(s => (
                  <option key={s.serviceCode} value={s.serviceCode}>
                    {s.serviceName} — £{Number(s.cost ?? 0).toFixed(2)}
                  </option>
                ))}
              </select>
            )}
            {chosen && (
              <p className="text-[10px] text-slate-400 mt-1">
                {chosen.brand === 'Parcelforce' ? 'Parcelforce' : 'Royal Mail'} · up to {(chosen.maxWeightGrams / 1000).toFixed(1)}kg
                {chosen.vatCost ? ` · £${Number(chosen.vatCost).toFixed(2)} VAT` : ''}
              </p>
            )}
          </div>

          {error && <p className="text-[11px] text-red-600">{error}</p>}

          <button type="button" onClick={send} disabled={!ready || sending}
            className="w-full py-2 rounded-lg text-[13px] font-bold text-white bg-violet-600 active:bg-violet-700 disabled:opacity-40">
            {sending ? 'Sending…' : 'Create Click & Drop order'}
          </button>
          <p className="text-[10px] text-slate-400 text-center">
            Creates the order only. Nothing is paid for until you buy the label in Click &amp; Drop.
          </p>

          <div className="pt-2 mt-1 border-t border-violet-100">
            <p className="text-[10px] text-slate-400 mb-1.5">
              Already made this one in Click &amp; Drop? Put its order number here instead.
            </p>
            <div className="flex gap-2">
              <input
                value={linkId}
                onChange={e => { setLinkId(e.target.value.replace(/[^0-9]/g, '')); setLinkError(null) }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); linkExisting() } }}
                inputMode="numeric"
                placeholder="Order number"
                className="input flex-1 text-[13px]"
              />
              <button type="button" onClick={linkExisting} disabled={!linkId || linking}
                className="px-3 rounded-lg text-[12px] font-bold text-violet-700 bg-violet-50 border border-violet-200 active:bg-violet-100 disabled:opacity-40">
                {linking ? 'Checking…' : 'Link'}
              </button>
            </div>
            {linkError && <p className="text-[11px] text-red-600 mt-1.5">{linkError}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
