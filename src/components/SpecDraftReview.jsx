import { useState } from 'react'
import { draftId, saveCard } from '../lib/specsExtract'

/**
 * Check a drafted card before it joins the set.
 *
 * Every row shows the page it was read from and the words it was read in, so
 * checking a figure means turning to that page rather than reading the whole
 * document again. Nothing here is saved until Add is tapped.
 */
export default function SpecDraftReview({ draft, usage, filename, onClose, onSaved }) {
  const [card, setCard] = useState(() => ({
    ...draft,
    id: draftId(draft),
    search: [draft.name, draft.family, draft.summary].filter(Boolean).join(' ').toLowerCase(),
    meta: firstLine(draft),
    origin: undefined,
  }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  function editRow(ci, ri, patch) {
    setCard(c => ({
      ...c,
      components: c.components.map((comp, i) => i !== ci ? comp : {
        ...comp,
        rows: comp.rows.map((row, n) => (n === ri ? { ...row, ...patch } : row)),
      }),
    }))
  }

  function dropRow(ci, ri) {
    setCard(c => ({
      ...c,
      components: c.components.map((comp, i) => i !== ci ? comp : {
        ...comp, rows: comp.rows.filter((_, n) => n !== ri),
      }),
    }))
  }

  async function add() {
    setSaving(true)
    setError(null)
    try {
      // The reading fields are for this screen; the card keeps what it needs.
      const clean = {
        ...card,
        components: card.components.map(comp => ({
          name: comp.name,
          oils: (comp.oils || []).map(o => ({ name: o.name, use: [o.use, o.volume].filter(Boolean).join(' ') })),
          rows: comp.rows.map(r => ({
            part: r.part,
            ...(r.nm ? { nm: r.nm } : {}),
            ...(r.inlb ? { inlb: r.inlb } : {}),
            ...(r.tool ? { tool: r.tool } : {}),
            ...(r.text ? { text: r.text } : {}),
            ...(r.note ? { note: r.note } : {}),
            ...(r.threadlocker?.name ? { threadlocker: r.threadlocker } : {}),
            // Kept deliberately: in a year, "where did this come from?" has an
            // answer that is checkable rather than remembered.
            ...(r.page ? { source: `${filename} p${r.page}` } : {}),
          })),
        })),
        unsure: undefined,
        document: undefined,
        from: card.from ?? null,
        to: card.to ?? null,
      }
      await saveCard(clean)
      onSaved?.(clean)
    } catch (e) {
      setError(e.message)
      setSaving(false)
    }
  }

  const rowCount = card.components.reduce((t, c) => t + c.rows.length, 0)

  return (
    <div className="fixed inset-0 z-[70] flex flex-col justify-end md:justify-center md:items-center bg-black/50"
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-slate-50 rounded-t-2xl md:rounded-2xl flex flex-col max-h-[94vh] md:max-h-[90vh] w-full md:w-[560px] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-slate-900 shrink-0 safe-top md:pt-3">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-widest text-slate-400">Check before adding</p>
            <p className="text-white font-bold text-sm truncate">{card.name || 'Draft card'}</p>
          </div>
          <button onClick={onClose} className="text-slate-300 font-medium text-sm shrink-0">Cancel</button>
        </div>

        <div className="flex-1 overflow-y-auto scrollbar-none p-3 space-y-2">
          <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
            <Field label="Name" value={card.name} onChange={v => setCard(c => ({ ...c, name: v }))} />
            <div className="grid grid-cols-2 gap-2">
              <Field label="Family" value={card.family} onChange={v => setCard(c => ({ ...c, family: v }))} />
              <Field label="Years" value={card.years} onChange={v => setCard(c => ({ ...c, years: v }))} />
            </div>
            {card.summary && <p className="text-[11px] text-slate-500 leading-snug">{card.summary}</p>}
            <p className="text-[10px] text-slate-400">
              {card.brand} · {card.cat} · {rowCount} torque row{rowCount === 1 ? '' : 's'}
              {card.document?.reference ? ` · ${card.document.reference}` : ''}
            </p>
          </div>

          {card.unsure?.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3">
              <p className="text-[11px] font-bold text-amber-900 uppercase tracking-wide mb-1">
                Left out — read these yourself
              </p>
              {card.unsure.map((u, i) => (
                <p key={i} className="text-[11px] text-amber-800 leading-snug">· {u}</p>
              ))}
            </div>
          )}

          {card.components.map((comp, ci) => (
            <div key={ci} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">{comp.name}</span>
                {(comp.oils || []).map((o, n) => (
                  <span key={n} className="text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded px-1.5 py-0.5">
                    {o.name} {o.volume} {o.use}
                  </span>
                ))}
              </div>
              {comp.rows.map((row, ri) => (
                <div key={ri} className="px-3 py-2 border-b border-slate-50 last:border-0">
                  <div className="flex items-start gap-2">
                    <input
                      value={row.part}
                      onChange={e => editRow(ci, ri, { part: e.target.value })}
                      className="flex-1 min-w-0 text-[13px] text-slate-800 bg-transparent outline-none border-b border-transparent focus:border-sky-300"
                    />
                    <input
                      value={row.nm}
                      onChange={e => editRow(ci, ri, { nm: e.target.value })}
                      placeholder="—"
                      className="w-14 text-[13px] font-bold text-slate-900 text-right bg-transparent outline-none border-b border-transparent focus:border-sky-300 tabular-nums"
                    />
                    <span className="text-[10px] text-slate-400 pt-1">N·m</span>
                    <input
                      value={row.inlb}
                      onChange={e => editRow(ci, ri, { inlb: e.target.value })}
                      placeholder="—"
                      className="w-14 text-[12px] text-slate-500 text-right bg-transparent outline-none border-b border-transparent focus:border-sky-300 tabular-nums"
                    />
                    <button onClick={() => dropRow(ci, ri)} aria-label="Drop this row"
                      className="text-slate-300 active:text-red-500 shrink-0 pt-0.5">
                      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                  <div className="flex items-baseline gap-2 mt-0.5">
                    {row.page ? <span className="text-[10px] font-bold text-sky-600 shrink-0">p{row.page}</span> : null}
                    <span className="text-[10px] text-slate-400 leading-snug italic truncate">{row.quote}</span>
                  </div>
                  {(row.tool || row.threadlocker?.name || row.note || row.text) && (
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      {[row.tool, row.threadlocker?.name, row.text, row.note].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
          ))}

          {card.notes?.length > 0 && (
            <div className="bg-sky-50 border border-sky-100 rounded-xl p-3 space-y-1">
              {card.notes.map((n, i) => <p key={i} className="text-[11px] text-sky-900 leading-relaxed">{n}</p>)}
            </div>
          )}

          {error && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
          {usage && (
            <p className="text-[10px] text-slate-400 text-center">
              Read {usage.input?.toLocaleString()} tokens from {filename}
            </p>
          )}
        </div>

        <div className="p-3 border-t border-slate-200 bg-white shrink-0">
          <button onClick={add} disabled={saving || !card.name || rowCount === 0}
            className="w-full py-2.5 rounded-xl text-[14px] font-bold text-white bg-sky-600 active:bg-sky-700 disabled:opacity-40">
            {saving ? 'Adding…' : `Add ${rowCount} row${rowCount === 1 ? '' : 's'} to the cards`}
          </button>
          <p className="text-[10px] text-slate-400 text-center mt-1.5">
            Check the figures against the pages given before adding.
          </p>
        </div>
      </div>
    </div>
  )
}

function Field({ label, value, onChange }) {
  return (
    <label className="block">
      <span className="block text-[10px] text-slate-400 mb-0.5">{label}</span>
      <input value={value || ''} onChange={e => onChange(e.target.value)} className="input w-full text-[13px] py-1.5" />
    </label>
  )
}

function firstLine(card) {
  const row = card.components?.flatMap(c => c.rows || []).find(r => r.nm)
  const oil = card.components?.flatMap(c => c.oils || []).find(o => o.name)
  return [row ? `${row.part} ${row.nm} N·m` : null, oil ? `${oil.name} ${oil.volume || ''}`.trim() : null]
    .filter(Boolean).join(' · ')
}
