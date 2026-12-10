#!/usr/bin/env node
/**
 * Build public/specs.json — the workshop spec cards.
 *
 *   node scripts/import-specs.mjs <source-data.json>
 *
 * The first import came from The Workshop, a reference app built by a
 * colleague (William), used with his permission. The point of this script is
 * that it is the only thing that knows his shape: it reads his export and
 * writes ours. When these cards are rebuilt from Fox and SRAM's own service
 * documents, only the reading half changes and the app does not move at all.
 *
 * Ours differs from his in one way that matters: his values carry HTML, for
 * threadlocker pills and the like. Markup in a data file has to be either
 * injected into the page or thrown away, and injecting someone else's markup
 * is how you end up with a hole. So it is parsed into fields here, once.
 */

import { readFileSync, writeFileSync } from 'node:fs'

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
// Named and numeric both: the source has &#x27; in places and &amp; in others,
// and &amp;amp; where it has been escaped twice.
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

const src = JSON.parse(readFileSync(process.argv[2] ?? 'data.json', 'utf8'))

const cards = src.cards.map(c => drop({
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
  // His search blob, kept: it carries the synonyms a mechanic actually types
  // ("crow s foot", "seal head") that no amount of tokenising would invent.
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

// The per-brand IFP tables carry markup in every cell; flatten to text.
const ifpTables = Object.fromEntries(Object.entries(src.ifp || {}).map(([brand, rows]) => [
  brand,
  (rows || []).map(r => drop({
    id: r.id, name: strip(r.name), years: clean(r.years),
    pressure: clean(r.p), depth: clean(r.d), oil: clean(r.o),
  })),
]))

const out = {
  version: 1,
  source: {
    app: 'The Workshop',
    by: 'William',
    url: 'https://workshop-app-test.netlify.app/',
    permission: 'Shared for use in Work State, December 2026',
    built: src.built ?? null,
    read: src.read ?? null,
    imported: new Date().toISOString().slice(0, 10),
  },
  brands: src.brands,
  cards,
  flags: src.flags,
  codes: src.codes,
  oils: src.oils,
  bath: src.bath,
  ifpTables,
}

const target = 'public/specs.json'
writeFileSync(target, JSON.stringify(out))
const rows = cards.reduce((t, c) => t + (c.components || []).reduce((n, k) => n + (k.rows?.length || 0), 0), 0)
console.log(`${target}: ${cards.length} cards, ${rows} torque rows, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`)
