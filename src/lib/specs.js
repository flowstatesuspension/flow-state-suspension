/**
 * Workshop spec cards: torques, oils and IFP figures per component.
 *
 * The data is built by scripts/import-specs.mjs into public/specs.json and
 * fetched on first use — half a megabyte has no business in the main bundle,
 * and most days nobody opens it. The service worker keeps a copy, so it works
 * on a bench with no signal once it has been opened once.
 */

let cache = null
let inflight = null

export async function loadSpecs() {
  if (cache) return cache
  if (!inflight) {
    inflight = fetch('/specs.json', { cache: 'no-cache' })
      .then(r => { if (!r.ok) throw new Error(`Spec cards failed to load (${r.status})`); return r.json() })
      .then(d => { cache = d; inflight = null; return d })
      .catch(e => { inflight = null; throw e })
  }
  return inflight
}

/** Forget the copy in memory so the next open re-reads the file. */
export function clearSpecsCache() { cache = null }

// The brand on a job is typed by hand; the cards use short keys.
const BRAND_KEYS = {
  fox: 'fox',
  rockshox: 'rs', 'rock shox': 'rs', rs: 'rs', sram: 'rs',
  mrp: 'mrp',
  manitou: 'mn', hayes: 'mn',
  'x-fusion': 'xf', xfusion: 'xf', 'x fusion': 'xf',
  'sr suntour': 'sr', suntour: 'sr', sr: 'sr',
}

export const brandKey = brand => BRAND_KEYS[String(brand || '').trim().toLowerCase()] || null

const tokenise = s => String(s || '')
  .toLowerCase()
  .replace(/[^a-z0-9.]+/g, ' ')
  .split(' ')
  .filter(t => t.length > 1 || /\d/.test(t))

/**
 * A RockShox fork carries a model code on the lower leg sticker
 * (FS-35G-RL-A1). Where that code has been typed into the serial box it names
 * the card outright, which beats anything guessed from a model name.
 */
export function cardsForCode(specs, brand, serial) {
  const key = brandKey(brand)
  const table = specs?.codes?.[key]
  const text = String(serial || '').toUpperCase().replace(/\s+/g, '')
  if (!table || text.length < 6) return []

  const hit = Object.keys(table).find(code => text === code || text.includes(code))
  if (!hit) return []
  const value = table[hit]
  const ids = (Array.isArray(value) ? value : [value]).filter(v => typeof v === 'string')
  return ids.map(id => specs.cards.find(c => c.id === id)).filter(Boolean).map(card => ({ card, code: hit }))
}

/**
 * Cards worth showing for a unit, best first.
 *
 * A fork is several cards — damper, air spring, chassis — so this ranks rather
 * than picks. Numbers in a model ("36", "38") are the strongest signal Fox
 * gives us; a word like "factory" is a trim level and says nothing about which
 * damper is inside.
 */
export function matchCards(specs, { brand, model, allBrands = false } = {}) {
  if (!specs?.cards) return []
  const key = brandKey(brand)
  const terms = tokenise(model)
  const pool = key && !allBrands ? specs.cards.filter(c => c.brand === key) : specs.cards

  const scored = pool.map(card => {
    const name = card.name.toLowerCase()
    const hay = `${name} ${card.family || ''} ${card.search || ''}`.toLowerCase()
    let score = 0
    for (const t of terms) {
      const digits = /\d/.test(t)
      // Word boundaries matter: "34" must not be found inside "340".
      const inName = new RegExp(`(^|[^0-9a-z])${t}([^0-9a-z]|$)`).test(name)
      const inHay = new RegExp(`(^|[^0-9a-z])${t}([^0-9a-z]|$)`).test(hay)
      if (inName) score += digits ? 6 : 3
      else if (inHay) score += digits ? 3 : 1
    }
    // A unit on the bench is far more likely to be current than ten years old,
    // and a model number alone cannot tell them apart: "36" is in the name of
    // a 2016 damper card and only in the body text of the one fitted today.
    const thisYear = new Date().getFullYear()
    if (score > 0 && (card.to ?? 0) >= thisYear - 1) score += 4
    else if (score > 0 && (card.to ?? 0) >= thisYear - 5) score += 2

    return { card, score }
  })

  return scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score || (b.card.to ?? 0) - (a.card.to ?? 0) || a.card.name.localeCompare(b.card.name))
    .map(s => s.card)
}

/** Free search across everything, for when the model name gets us nowhere. */
export function searchCards(specs, query, { brand = null } = {}) {
  const terms = tokenise(query)
  if (!specs?.cards || !terms.length) return []
  const pool = brand ? specs.cards.filter(c => c.brand === brand) : specs.cards
  return pool
    .map(card => {
      const hay = `${card.name} ${card.family || ''} ${card.search || ''}`.toLowerCase()
      const hits = terms.filter(t => hay.includes(t)).length
      return { card, hits, exact: card.name.toLowerCase().includes(terms.join(' ')) }
    })
    .filter(s => s.hits === terms.length)
    .sort((a, b) => (b.exact ? 1 : 0) - (a.exact ? 1 : 0) || a.card.name.localeCompare(b.card.name))
    .map(s => s.card)
    .slice(0, 40)
}

/** Cards grouped under their family heading, in the order given. */
export function groupByFamily(cards) {
  const out = []
  for (const card of cards) {
    const family = card.family || 'Other'
    const last = out[out.length - 1]
    if (last && last.family === family) last.cards.push(card)
    else out.push({ family, cards: [card] })
  }
  return out
}

/** Advisories the card list should carry — Fox changed the 2027 bath volumes. */
export function flagsFor(specs, brand, cat) {
  const key = brandKey(brand)
  return (specs?.flags?.[key] || []).filter(f => !f.cat || !cat || f.cat === cat)
}
