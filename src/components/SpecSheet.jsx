import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { loadSpecs, matchCards, searchCards, searchCodes, cardsForCode, flagsFor, brandKey,
         brandList, cardsIn, applyOrder, orderKey } from '../lib/specs'
import { useDragReorder } from '../hooks/useDragReorder'
import { useSettings } from '../hooks/useSettings'

const LOCTITE = { blue: 'bg-blue-50 text-blue-700 border-blue-200', red: 'bg-red-50 text-red-700 border-red-200',
                  green: 'bg-green-50 text-green-700 border-green-200', purple: 'bg-purple-50 text-purple-700 border-purple-200' }

function Torque({ row, units }) {
  const nm = row.nm && <span className="font-bold text-slate-900 tabular-nums">{row.nm}<span className="font-medium text-slate-400"> N·m</span></span>
  const il = row.inlb && <span className="text-slate-500 tabular-nums">{row.inlb}{/ft-lb|in-lb/.test(row.inlb) ? '' : ' in-lb'}</span>
  if (units === 'nm') return nm || <span className="text-slate-500">{row.text}</span>
  if (units === 'inlb') return il || <span className="text-slate-500">{row.text}</span>
  return (
    <span className="flex flex-col items-end leading-tight">
      {nm}{il}
      {!row.nm && !row.inlb && row.text && <span className="text-slate-500">{row.text}</span>}
    </span>
  )
}

function CardView({ card, brands, units, onBack }) {
  const brand = brands?.[card.brand]
  const docs = card.docs || {}
  const links = [
    ...(docs.sp || []).map(d => ({ label: d.title || `SP ${d.n}`, url: d.url, group: 'Service procedures' })),
    ...(docs.manuals || []).map(d => ({ label: d.title || d.label || 'Manual', url: d.url || d[1], group: 'Manuals' })),
  ].filter(l => l.url)

  return (
    <div className="flex-1 overflow-y-auto scrollbar-none">
      <div className="px-4 py-3 bg-slate-900 text-white sticky top-0 z-10">
        <button onClick={onBack} className="text-[11px] font-semibold text-sky-300 active:text-sky-200">‹ Back</button>
        <p className="text-[10px] uppercase tracking-widest text-slate-400 mt-1.5">
          {brand?.name || card.brand} · {card.cat} · {card.family}
        </p>
        <h3 className="text-lg font-bold leading-tight">{card.name}</h3>
        {card.years && <span className="inline-block mt-1 text-[10px] font-bold bg-slate-700 text-slate-200 rounded-full px-2 py-0.5">{card.years}</span>}
        {card.summary && <p className="text-[11px] text-slate-300 mt-1.5 leading-snug">{card.summary}</p>}
      </div>

      <div className="p-3 space-y-3">
        {(card.components || []).map((comp, i) => (
          <div key={i} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">{comp.name}</span>
              {(comp.oils || []).map((o, n) => (
                <span key={n} className="text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded px-1.5 py-0.5">
                  {o.name}{o.use ? ` · ${o.use}` : ''}
                </span>
              ))}
            </div>
            {(comp.rows || []).map((row, n) => (
              <div key={n} className="flex items-start gap-3 px-3 py-2 border-b border-slate-50 last:border-0">
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] text-slate-800 leading-tight">{row.part}</p>
                  <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                    {row.tool && <span className="text-[10px] text-slate-400">{row.tool}</span>}
                    {row.threadlocker && (
                      <span className={`text-[10px] font-semibold border rounded px-1 py-px ${LOCTITE[row.threadlocker.colour] || 'bg-slate-50 text-slate-600 border-slate-200'}`}>
                        {row.threadlocker.name}
                      </span>
                    )}
                    {row.note && <span className="text-[10px] text-slate-400">{row.note}</span>}
                  </div>
                </div>
                <div className="text-right text-[12px] shrink-0"><Torque row={row} units={units} /></div>
              </div>
            ))}
          </div>
        ))}

        {card.ifp && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <p className="px-3 py-2 bg-slate-50 border-b border-slate-100 text-[11px] font-bold text-slate-700 uppercase tracking-wide">IFP</p>
            {[...(card.ifp.pressure || []), ...(card.ifp.depth || [])].map((row, i) => (
              <div key={i} className="flex items-start gap-3 px-3 py-2 border-b border-slate-50 last:border-0">
                <span className="flex-1 text-[13px] text-slate-800">{row[0] || 'Pressure'}</span>
                <span className="text-right text-[12px]">
                  <span className="font-bold text-slate-900 tabular-nums">{row[1]}</span>
                  {row[2] && <span className="block text-[10px] text-slate-400">{row[2]}</span>}
                </span>
              </div>
            ))}
            {card.ifp.note && <p className="px-3 py-2 text-[11px] text-slate-500">{card.ifp.note}</p>}
          </div>
        )}

        {card.extra?.map((table, i) => (
          <div key={i} className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <p className="px-3 py-2 bg-slate-50 border-b border-slate-100 text-[11px] font-bold text-slate-700 uppercase tracking-wide">{table.title}</p>
            {(table.rows || []).map((row, n) => (
              <div key={n} className="flex items-start gap-3 px-3 py-1.5 border-b border-slate-50 last:border-0">
                <span className="flex-1 text-[12px] text-slate-700">{row[0]}</span>
                {row.slice(1).map((cell, k) => (
                  <span key={k} className="text-[12px] text-slate-900 font-medium tabular-nums text-right">{cell}</span>
                ))}
              </div>
            ))}
          </div>
        ))}

        {card.notes?.length > 0 && (
          <div className="bg-sky-50 border border-sky-100 rounded-xl p-3 space-y-1.5">
            {card.notes.map((n, i) => <p key={i} className="text-[11px] text-sky-900 leading-relaxed">{n}</p>)}
          </div>
        )}

        {links.length > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <p className="px-3 py-2 bg-slate-50 border-b border-slate-100 text-[11px] font-bold text-slate-700 uppercase tracking-wide">
              {brand?.printer || brand?.name} documents
            </p>
            {links.slice(0, 12).map((l, i) => (
              <a key={i} href={l.url} target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-2 px-3 py-2 border-b border-slate-50 last:border-0 active:bg-slate-50">
                <span className="flex-1 text-[12px] text-sky-700 leading-snug">{l.label}</span>
                <span className="text-[10px] text-slate-300">↗</span>
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * The spec cards for one unit on a job.
 *
 * Opened from the unit itself, so the brand and model are already known and
 * nothing has to be searched for in the usual case. A fork is several cards —
 * damper, air spring, chassis — so this lists rather than picks, and a
 * RockShox model code in the serial box names the card outright.
 */
const CAT_LABEL = { fork: 'Forks', shock: 'Shocks', post: 'Seatposts' }

export default function SpecSheet({ unit, settings, onClose }) {
  const [specs, setSpecs] = useState(null)
  const [error, setError] = useState(null)
  const [open, setOpen] = useState(null)
  const [query, setQuery] = useState('')
  const [allBrands, setAllBrands] = useState(false)
  // Browsing the whole catalogue, rather than what this job points at.
  // null = not browsing; { brand: null } = picking a brand; { brand, cat } = a list.
  const [browse, setBrowse] = useState(null)
  const [moving, setMoving] = useState(false)
  const listRef = useRef(null)
  const { settings: live, updateSettings } = useSettings()

  const units = settings?.torqueUnits || 'both'

  useEffect(() => {
    let cancelled = false
    loadSpecs().then(d => { if (!cancelled) setSpecs(d) }).catch(e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [])

  const brand = unit?.brand
  const model = unit?.model

  const typed = query.trim()
  const byCode = useMemo(() => {
    if (!specs) return []
    // Typed codes win over the serial box: if you are typing one, that is the
    // fork in your hand.
    const fromQuery = typed ? searchCodes(specs, typed, allBrands ? null : brand) : []
    return fromQuery.length ? fromQuery : (typed ? [] : cardsForCode(specs, brand, unit?.serial_number))
  }, [specs, brand, unit?.serial_number, typed, allBrands])
  const key = orderKey(brand, model)
  const savedOrder = live?.specOrder?.[key]
  const matched = useMemo(
    () => (specs
      ? applyOrder(matchCards(specs, { brand, model, allBrands: allBrands || settings?.specsAllBrands }), savedOrder)
      : []),
    [specs, brand, model, allBrands, settings?.specsAllBrands, savedOrder])

  /** Remember this list exactly as it now reads. */
  const saveOrder = useCallback((from, to) => {
    const next = [...matched]
    next.splice(to, 0, next.splice(from, 1)[0])
    updateSettings({ specOrder: { ...(live?.specOrder || {}), [key]: next.map(c => c.id) } })
  }, [matched, live?.specOrder, key, updateSettings])

  const forgetOrder = useCallback(() => {
    const rest = { ...(live?.specOrder || {}) }
    delete rest[key]
    updateSettings({ specOrder: rest })
    setMoving(false)
  }, [live?.specOrder, key, updateSettings])

  const { handleProps, rowStyle, isDragging } = useDragReorder({
    containerRef: listRef, onReorder: saveOrder, enabled: moving,
  })
  const found = useMemo(
    () => (specs && typed ? searchCards(specs, typed, { brand: allBrands ? null : brandKey(brand) }) : null),
    [specs, typed, brand, allBrands])
  const flags = useMemo(() => (specs ? flagsFor(specs, brand, null) : []), [specs, brand])
  const brands = useMemo(() => (specs ? brandList(specs) : []), [specs])
  const browsed = useMemo(
    () => (specs && browse?.brand && browse?.cat ? cardsIn(specs, browse.brand, browse.cat) : []),
    [specs, browse])
  const browsedBrand = browse?.brand ? brands.find(b => b.key === browse.brand) : null

  const list = found ?? matched
  const codeIds = new Set(byCode.map(x => x.card.id))

  return (
    <div className="fixed inset-0 z-[60] flex flex-col justify-end md:justify-center md:items-center bg-black/50"
      onClick={e => e.target === e.currentTarget && onClose()}>
      {/* A set height, in dvh so the on-screen keyboard shrinks it rather than
          pushing it off. Fixed on purpose: the sheet used to resize on every
          keystroke as results came and went, which on a phone moves the search
          box out from under your thumb mid-word. */}
      <div className="bg-slate-50 rounded-t-2xl md:rounded-2xl flex flex-col h-[88dvh] md:h-[82vh] w-full md:w-[520px] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 bg-slate-900 shrink-0 safe-top md:pt-3">
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-widest text-slate-400">Specs</p>
            <p className="text-white font-bold text-sm truncate">
              {browse
                ? (browsedBrand ? `${browsedBrand.name}${browse.cat ? ` · ${CAT_LABEL[browse.cat]}` : ''}` : 'Every brand')
                : ([brand, model].filter(Boolean).join(' ') || 'Unit')}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {!open && !browse && !typed && matched.length > 1 && (
              <button onClick={() => setMoving(m => !m)}
                className={`text-sm font-medium ${moving ? 'text-amber-300' : 'text-slate-300'}`}>
                {moving ? 'Done moving' : 'Move'}
              </button>
            )}
            {!open && !moving && (
              <button
                onClick={() => { setBrowse(browse ? null : { brand: null, cat: null }); setQuery('') }}
                className={`text-sm font-medium ${browse ? 'text-slate-300' : 'text-sky-300'}`}>
                {browse ? 'This unit' : 'All'}
              </button>
            )}
            <button onClick={onClose} className="text-sky-300 font-medium text-sm">Done</button>
          </div>
        </div>

        {open ? (
          <CardView card={open} brands={specs?.brands} units={units} onBack={() => setOpen(null)} />
        ) : browse ? (
          <div className="flex-1 overflow-y-auto scrollbar-none p-3 space-y-2">
            {!specs && <p className="text-xs text-slate-400 py-4 text-center">Loading the cards…</p>}

            {specs && !browse.brand && (
              <>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-0.5">Brands</p>
                {brands.map(b => (
                  <button key={b.key} onClick={() => setBrowse({ brand: b.key, cat: null })}
                    className="w-full text-left bg-white rounded-xl border border-slate-200 px-3 py-2.5 active:bg-slate-100">
                    <div className="flex items-baseline gap-2">
                      <p className="flex-1 text-[13px] font-semibold text-slate-900">{b.name}</p>
                      {b.years && <span className="text-[10px] text-slate-400 tabular-nums">{b.years}</span>}
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      {[[b.fork, 'fork'], [b.shock, 'shock'], [b.post, 'seatpost']]
                        .filter(([n]) => n > 0)
                        .map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`)
                        .join(' · ')}
                    </p>
                  </button>
                ))}
              </>
            )}

            {specs && browse.brand && !browse.cat && (
              <>
                <button onClick={() => setBrowse({ brand: null, cat: null })}
                  className="text-[11px] font-semibold text-sky-600 px-0.5">← Every brand</button>
                {['fork', 'shock', 'post'].filter(c => browsedBrand?.[c] > 0).map(c => (
                  <button key={c} onClick={() => setBrowse({ brand: browse.brand, cat: c })}
                    className="w-full text-left bg-white rounded-xl border border-slate-200 px-3 py-3 active:bg-slate-100">
                    <p className="text-[13px] font-semibold text-slate-900">{CAT_LABEL[c]}</p>
                    <p className="text-[10px] text-slate-400 mt-0.5">{browsedBrand[c]} cards</p>
                  </button>
                ))}
              </>
            )}

            {specs && browse.brand && browse.cat && (
              <>
                <button onClick={() => setBrowse({ brand: browse.brand, cat: null })}
                  className="text-[11px] font-semibold text-sky-600 px-0.5">← {browsedBrand?.name}</button>
                {browsed.map(card => (
                  <button key={card.id} onClick={() => setOpen(card)}
                    className="w-full text-left bg-white rounded-xl border border-slate-200 px-3 py-2.5 active:bg-slate-100">
                    <div className="flex items-baseline gap-2">
                      <p className="flex-1 text-[13px] font-semibold text-slate-900 leading-tight">{card.name}</p>
                      {card.years && <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">{card.years}</span>}
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">{card.family}</p>
                    {card.meta && <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{card.meta}</p>}
                  </button>
                ))}
              </>
            )}
          </div>
        ) : (
          <>
            {specs && (
              <div className="px-3 pt-3 pb-2 shrink-0 bg-slate-50 border-b border-slate-200">
                <div className="relative">
                  <input
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    inputMode="search"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="Model, part, or the code on the fork"
                    className="input w-full text-[13px] pr-8"
                  />
                  {query && (
                    <button onClick={() => setQuery('')} aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-300 active:text-slate-500 p-1">
                      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            )}

          <div className="flex-1 overflow-y-auto scrollbar-none p-3 space-y-2">
            {error && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
            {!specs && !error && <p className="text-xs text-slate-400 py-4 text-center">Loading the cards…</p>}

            {specs && (
              <>

                {byCode.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-0.5">
                      {typed ? 'Matching that code' : 'From the code on the unit'}
                    </p>
                    {byCode.map(({ card, code }) => (
                      <button key={card.id} onClick={() => setOpen(card)}
                        className="w-full text-left bg-white rounded-xl border border-sky-200 px-3 py-2.5 active:bg-sky-50">
                        <p className="text-[13px] font-semibold text-slate-900">{card.name}</p>
                        <p className="text-[11px] text-slate-400">{code} · {card.years || card.family}</p>
                      </button>
                    ))}
                  </div>
                )}

                {flags.length > 0 && !typed && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 space-y-1">
                    {flags.slice(0, 2).map((f, i) => (
                      <div key={i}>
                        <p className="text-[11px] font-semibold text-amber-900">{f.title}</p>
                        <p className="text-[10px] text-amber-800 leading-snug">{f.text}</p>
                      </div>
                    ))}
                  </div>
                )}

                {list.length === 0 && byCode.length === 0 ? (
                  <div className="text-center py-6">
                    <p className="text-sm text-slate-500">
                      {typed ? `Nothing matches “${typed}”` : `No cards for ${[brand, model].filter(Boolean).join(' ')}`}
                    </p>
                    {!allBrands && (
                      <button onClick={() => setAllBrands(true)} className="text-[11px] font-semibold text-sky-600 mt-1.5">
                        Look in every brand
                      </button>
                    )}
                  </div>
                ) : (
                  /* Best match first, not grouped: a fork wants its damper and
                     its air spring at the top, and sorting into families buried
                     them under headings that then repeated down the page. */
                  <div ref={listRef} className="space-y-1.5">
                    {moving && (
                      <div className="flex items-center gap-2 px-0.5 pb-0.5">
                        <p className="flex-1 text-[10px] text-amber-700">
                          Drag the cards into the order you want them for {[brand, model].filter(Boolean).join(' ')}.
                        </p>
                        {savedOrder && (
                          <button onClick={forgetOrder} className="text-[10px] font-semibold text-slate-400 active:text-slate-600">
                            Back to dates
                          </button>
                        )}
                      </div>
                    )}
                    {(moving ? matched : list.filter(c => !codeIds.has(c.id))).map((card, i) => (
                      <div key={card.id} data-reorder-row
                        style={moving ? rowStyle(i) : undefined}
                        className="flex items-stretch gap-1.5">
                        {moving && (
                          <button {...handleProps(i)} aria-label={`Move ${card.name}`}
                            className="shrink-0 w-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 touch-none active:bg-slate-100">
                            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" d="M4 9h16M4 15h16" />
                            </svg>
                          </button>
                        )}
                        <button onClick={() => !moving && !isDragging && setOpen(card)}
                          className="flex-1 min-w-0 text-left bg-white rounded-xl border border-slate-200 px-3 py-2.5 active:bg-slate-100">
                          <div className="flex items-baseline gap-2">
                            <p className="flex-1 text-[13px] font-semibold text-slate-900 leading-tight">{card.name}</p>
                            {card.years && <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">{card.years}</span>}
                          </div>
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            {specs.brands?.[card.brand]?.name || card.brand} · {card.family}
                          </p>
                          {card.meta && <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{card.meta}</p>}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <p className="text-[10px] text-slate-400 text-center pt-2">
                  {specs.cards.length} cards · manuals read {(specs.origin || specs.source)?.read}
                </p>
              </>
            )}
          </div>
          </>
        )}
      </div>
    </div>
  )
}
