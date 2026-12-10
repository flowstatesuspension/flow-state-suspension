/**
 * Turn a spec-card export into the shape this app reads.
 *
 * Shared deliberately: scripts/import-specs.mjs runs it at the command line to
 * build public/specs.json, and Settings runs the same code on a file you pick,
 * so an upload cannot drift from a build. When these cards are rebuilt from
 * Fox and SRAM's own documents, this is the file that changes.
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

const decodeOnce = s => String(s ?? '')
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, e) => ENTITIES[e])

const decode = s => { const once = decodeOnce(s); return once === String(s ?? '') ? once : decodeOnce(once) }
const strip = s => decode(String(s ?? '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()
const clean = s => (strip(s) || undefined)

/** `<span class="lt lt-r" title="red threadlocker">Loctite 263</span> per SP 3111` */
function parseNote(html) {
  if (!html) return {}
  const m = String(html).match(/<span class="lt lt-(\w)"[^>]*>([^<]+)<\/span>/)
  const rest = strip(String(html).replace(/<span class="lt[^>]*>[^<]*<\/span>/, ''))
  return {
    ...(m ? { threadlocker: { name: strip(m[2]), colour: { b: 'blue', r: 'red', g: 'green', p: 'purple' }[m[1]] || null } } : {}),
    ...(rest ? { note: rest } : {}),
  }
}

const drop = o => Object.fromEntries(Object.entries(o).filter(([, v]) =>
  v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)))

/** Already ours? Then it only needs checking, not converting. */
export const isOurShape = raw =>
  Boolean(raw && raw.version && Array.isArray(raw.cards) && raw.cards[0] && 'components' in raw.cards[0])

export function validate(data) {
  if (!data || typeof data !== 'object') throw new Error('That file is not JSON this app understands.')
  if (!Array.isArray(data.cards) || !data.cards.length) throw new Error('No cards in that file.')
  if (!data.brands || typeof data.brands !== 'object') throw new Error('No brands in that file.')
  const bad = data.cards.find(c => !c.id || !c.brand || !c.name)
  if (bad) throw new Error('A card in that file has no id, brand or name.')
  return data
}

export function normaliseSpecs(raw, origin = {}) {
  if (isOurShape(raw)) return validate({ ...raw, origin: { ...(raw.origin || raw.source), ...origin } })

  if (!Array.isArray(raw?.cards)) throw new Error('That file has no cards array.')

  const cards = raw.cards.map(c => drop({
    id: c.id,
    brand: c.brand,
    cat: c.cat,
    name: strip(c.name),
    family: strip(c.fam),
    years: clean(c.years),
    from: c.yr?.[0] ?? null,
    to: c.yr?.[1] ?? null,
    summary: clean(c.sub),
    meta: clean(c.meta),
    side: clean(c.side),
    tags: c.tags?.length ? c.tags : undefined,
    // The source's own search text, kept: it carries the synonyms a mechanic
    // types ("crow s foot", "seal head") that no tokeniser would invent.
    search: c.w,
    components: (c.comps || []).map(comp => drop({
      name: strip(comp.name),
      oils: (comp.oils || []).map(([name, use]) => drop({ name: strip(name), use: clean(use) })),
      rows: (comp.rows || []).map(r => drop({
        part: strip(r.p),
        nm: clean(r.nm),
        inlb: clean(r.il),
        tool: clean(r.tool),
        text: clean(r.txt),
        flag: r.flag || undefined,
        ...parseNote(r.note),
      })),
    })),
    ifp: c.ifp ? drop({
      head: c.ifp.head,
      pressure: (c.ifp.pressure || []).map(row => row.map(strip)),
      depth: (c.ifp.depth || []).map(row => row.map(strip)),
      note: clean(c.ifp.note),
    }) : undefined,
    notes: (c.notes || []).map(strip).filter(Boolean),
    docs: c.docs && Object.keys(c.docs).length ? c.docs : undefined,
    extra: c.extra?.length ? c.extra : undefined,
  }))

  // Per-brand IFP tables carry markup in every cell; flatten to text.
  const ifpTables = Object.fromEntries(Object.entries(raw.ifp || {}).map(([brand, rows]) => [
    brand,
    (rows || []).map(r => drop({
      id: r.id, name: strip(r.name), years: clean(r.years),
      pressure: clean(r.p), depth: clean(r.d), oil: clean(r.o),
    })),
  ]))

  return redactOrigin(validate({
    version: 1,
    // Where the figures came from, named no further than they can be verified:
    // the dates are in the export, a person's name was a guess.
    origin: {
      label: 'Origin',
      ...origin,
      built: raw.built ?? null,
      read: raw.read ?? null,
      imported: new Date().toISOString().slice(0, 10),
    },
    brands: raw.brands,
    cards,
    flags: raw.flags,
    codes: raw.codes,
    oils: raw.oils,
    bath: raw.bath,
    ifpTables,
  }))
}

/**
 * Citations inside the data name the app the figures were compiled in. We call
 * that "Origin" and nothing else, so a name is never asserted anywhere — here
 * or on screen — that cannot be checked against a manufacturer's document.
 */
export function redactOrigin(data, names = ['The Workshop']) {
  const rename = v => names.reduce((s, n) => s.split(n).join('Origin'), v)
  const walk = v => {
    if (typeof v === 'string') return rename(v)
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    return v
  }
  return walk(data)
}

/** Every document host the cards point at, most used first. */
export function sourceHosts(data) {
  const hosts = {}
  JSON.stringify(data?.cards ?? []).replace(/https?:\/\/([^/"\\\s]+)/g, (_, h) => { hosts[h] = (hosts[h] || 0) + 1 })
  return Object.entries(hosts).sort((a, b) => b[1] - a[1]).map(([host, count]) => ({ host, count }))
}
