import { useState, useEffect, useMemo, useCallback } from 'react'
import { format, parseISO } from 'date-fns'
import { statusesFor, postalStage, trackingUrl, isPostalJob } from '../lib/clickDrop'

const TONE = {
  green: 'bg-green-50 text-green-700 border-green-200',
  sky:   'bg-sky-50 text-sky-700 border-sky-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  slate: 'bg-slate-100 text-slate-500 border-slate-200',
}

/**
 * Every parcel on the go, and how far along it is.
 *
 * How far the order has got — made, label printed, gone. Click & Drop will
 * not say where the parcel is, so the tracking number is a link out to Royal
 * Mail for that.
 */
export default function SendItList({ jobs, onOpenJob, onClose }) {
  const postal = useMemo(
    () => jobs
      .filter(isPostalJob)
      .sort((a, b) => (b.clickdrop_sent_at || '').localeCompare(a.clickdrop_sent_at || '')
                   || (a.pickup_date || '').localeCompare(b.pickup_date || '')),
    [jobs])

  const [info, setInfo] = useState({})        // orderIdentifier -> status
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [checkedAt, setCheckedAt] = useState(null)

  const ids = useMemo(
    () => postal.map(j => j.clickdrop_order_id).filter(Boolean),
    [postal])

  const refresh = useCallback(async ({ force = false } = {}) => {
    if (!ids.length) return
    setLoading(true)
    setError(null)
    try {
      // Opening the list reuses whatever the jobs badge just fetched; the
      // Refresh button insists on a fresh answer.
      setInfo(await statusesFor(ids, { force }))
      setCheckedAt(new Date())
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }, [ids])

  // Once on opening: the whole list is a single call, so there is no reason
  // to make him ask for it.
  useEffect(() => { refresh() }, [refresh])

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end md:justify-center md:items-center bg-black/50"
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-slate-50 rounded-t-2xl md:rounded-2xl flex flex-col h-[88dvh] md:h-[80vh] w-full md:w-[560px] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-slate-900 shrink-0 safe-top md:pt-3">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-widest text-slate-400">Send It</p>
            <p className="text-white font-bold text-sm">
              {postal.length} {postal.length === 1 ? 'parcel' : 'parcels'}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button onClick={() => refresh({ force: true })} disabled={loading || !ids.length}
              className="text-sm font-medium text-slate-300 disabled:opacity-40">
              {loading ? 'Checking…' : 'Refresh'}
            </button>
            <button onClick={onClose} className="text-sky-300 font-medium text-sm">Done</button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto scrollbar-none p-3 space-y-2">
          {error && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}

          {!postal.length && (
            <p className="text-sm text-slate-500 text-center py-8">No postal jobs on the go.</p>
          )}

          {postal.map(job => {
            const order = info[job.clickdrop_order_id]
            const stage = postalStage(job, order)
            const tracking = order?.trackingNumber || job.tracking_number
            return (
              <div key={job.id} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                <button onClick={() => onOpenJob(job)}
                  className="w-full text-left px-3 py-2.5 active:bg-slate-50">
                  <div className="flex items-baseline gap-2">
                    <p className="flex-1 text-[13px] font-semibold text-slate-900 truncate">
                      {job.customers?.name || 'No name'}
                    </p>
                    <span className="text-[10px] text-slate-400 tabular-nums shrink-0">#{job.job_number}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                    {(job.units || []).map(u => [u.brand, u.model].filter(Boolean).join(' ')).filter(Boolean).join(' · ') || 'No units'}
                  </p>
                  <div className="flex items-center gap-2 mt-1.5">
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${TONE[stage.tone]}`}>
                      {stage.label}
                    </span>
                    {order?.shippedOn ? (
                      <span className="text-[10px] text-slate-400">
                        {format(parseISO(order.shippedOn), 'd MMM HH:mm')}
                      </span>
                    ) : job.clickdrop_sent_at ? (
                      <span className="text-[10px] text-slate-400">
                        sent {format(parseISO(job.clickdrop_sent_at), 'd MMM')}
                      </span>
                    ) : null}
                  </div>
                </button>
                {tracking && (
                  <a href={trackingUrl(tracking)} target="_blank" rel="noopener noreferrer"
                    className="block px-3 py-2 border-t border-slate-100 text-[11px] font-mono font-semibold text-violet-700 active:bg-violet-50">
                    {tracking} <span className="font-sans font-semibold text-violet-500">· track ↗</span>
                  </a>
                )}
              </div>
            )
          })}

          {checkedAt && (
            <p className="text-[10px] text-slate-400 text-center pt-2 leading-relaxed">
              Checked {format(checkedAt, 'HH:mm')}. This is how far the order has got — Click &amp; Drop
              will not say where the parcel is. Tap a tracking number for that.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
