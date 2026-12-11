import { supabase } from './supabase'
import { normaliseSpecs } from './specsImport'
import { guessKind } from './unitKind'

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

async function fromBuild() {
  const res = await fetch('/specs.json', { cache: 'no-cache' })
  if (!res.ok) throw new Error(`Spec cards failed to load (${res.status})`)
  const data = await res.json()
  return { ...data, stored: false }
}

/**
 * An uploaded set beats the one in the build, so a newer file put in on the
 * laptop is on the phone too. Anything wrong with the table — not created,
 * offline, empty — falls back to what shipped, because a mechanic wanting a
 * torque figure should never be told to fix a database.
 */
async function fromDatabase() {
  const { data, error } = await supabase
    .from('spec_data')
    .select('data, label, updated_at')
    .eq('id', 1)
    .maybeSingle()
  if (error || !data?.data) return null
  return { ...data.data, stored: true, storedLabel: data.label || null, storedAt: data.updated_at }
}

export async function loadSpecs() {
  if (cache) return cache
  if (!inflight) {
    inflight = (async () => {
      let out = null
      try { out = await fromDatabase() } catch { out = null }
      if (!out) out = await fromBuild()
      cache = out
      inflight = null
      return out
    })().catch(e => { inflight = null; throw e })
  }
  return inflight
}

/** Replace the stored set from a file. Returns what was read. */
export async function uploadSpecs(file) {
  const text = await file.text()
  let raw
  try { raw = JSON.parse(text) } catch { throw new Error('That file is not JSON.') }

  const data = normaliseSpecs(raw, { label: file.name })
  const { error } = await supabase.from('spec_data').upsert({
    id: 1,
    data,
    label: file.name,
    card_count: data.cards.length,
    updated_at: new Date().toISOString(),
  })
  if (error) {
    throw new Error(error.code === 'PGRST205' || error.code === '42P01'
      ? 'Run supabase-specs.sql in the SQL editor first.'
      : error.message)
  }
  clearSpecsCache()
  return data
}

/** Throw the uploaded set away and go back to the one in the build. */
export async function revertSpecs() {
  const { error } = await supabase.from('spec_data').delete().eq('id', 1)
  if (error) throw new Error(error.message)
  clearSpecsCache()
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
  // Single characters count. "X" is the whole difference between a FLOAT and
  // a FLOAT X, and dropping it left the exact card ranked below its cousins.
  .filter(t => t.length > 0)

const codeText = v => String(v || '').toUpperCase().replace(/\s+/g, '')

const wordIn = (haystack, word) =>
  new RegExp(`(^|[^0-9a-z])${word}([^0-9a-z]|$)`).test(haystack)

/**
 * Which models a card is actually about.
 *
 * The family is a heading over a whole shelf — "Pike, Lyrik, ZEB, Revelation
 * and Yari" sits above every card in it, the Pike DJ one included. The card's
 * own name is the statement of what it covers. So when a name picks models
 * out of its family, those are the only ones it is for; when it names none
 * ("Flight Attendant forks"), it applies across the family.
 *
 * Returns an empty array for a card that is family-wide.
 */
const familyParts = family => String(family || '').toLowerCase()
  .split(/,|\band\b/)
  .map(part => part.trim())
  .filter(part => part.length > 1)

/**
 * Which of a family's models appear in some text, longest first and without
 * double-counting.
 *
 * "Super Deluxe" contains the word "deluxe", but RockShox file Deluxe and
 * Super Deluxe as two different shocks. So the longest name wins the span it
 * occupies, and the shorter one does not also get to claim it.
 */
function namesFound(text, parts) {
  let left = String(text || '').toLowerCase()
  const found = []
  for (const part of [...parts].sort((a, b) => b.length - a.length)) {
    if (wordIn(left, part)) {
      found.push(part)
      left = left.replace(new RegExp(part, 'g'), ' ')
    }
  }
  return found
}

function modelsNamedBy(card) {
  const parts = familyParts(card.family)
  if (!parts.length) return []
  return namesFound(card.name, parts)
}

/**
 * Cards that are never the reason you opened the sheet.
 *
 * The electronic systems, because most of what comes in is not electronic,
 * and they name their model — "Super Deluxe Ultimate Flight Attendant" — so
 * they would otherwise sort as specific cards near the top. And Fox's axles
 * and mud guards, which are real cards but not what you want first when a
 * fork is in bits on the bench.
 *
 * Matched on the card's name, not its family: Fox file the LIVE Valve shock
 * under "DPX2, LIVE Valve and VAN", and a DPX2 should still get its own card
 * at the top.
 */
const SIDESHOW = /flight attendant|live valve|\baxles\b|\bmud guards\b/i

// Fox put the chassis in the card's name — "36 FLOAT NA2", "38 FLOAT NA2" —
// and a damper card names every size it fits, or none at all when it fits
// the lot. A number is not a word: without this, a 36 answers with the 38.
const SIZES = /(^|[^0-9a-z])(3[02468]|40)([^0-9a-z]|$)/g
const sizesIn = text => {
  const found = new Set()
  for (const m of String(text || '').matchAll(SIZES)) found.add(m[2])
  return found
}

/**
 * Is this card for the thing being looked up?
 *
 * False only when the card names other models of its family and not this one
 * — a Pike DJ card has no business appearing for a ZEB, however much of the
 * family heading it shares.
 */
function cardCoversModel(card, terms) {
  if (!terms.length) return true
  const named = modelsNamedBy(card)
  if (!named.length) return true
  return named.some(model => terms.some(t => t === model || wordIn(model, t)))
}

function cardsForHits(specs, table, codes) {
  const out = []
  for (const code of codes) {
    const value = table[code]
    const ids = (Array.isArray(value) ? value : [value]).filter(v => typeof v === 'string')
    for (const id of ids) {
      const card = specs.cards.find(c => c.id === id)
      if (card && !out.some(x => x.card.id === card.id && x.code === code)) out.push({ card, code })
    }
  }
  return out
}

/**
 * A RockShox fork carries a model code on the lower leg sticker
 * (FS-35G-RL-A1). Where that code has been typed into the serial box it names
 * the card outright, which beats anything guessed from a model name.
 */
export function cardsForCode(specs, brand, serial) {
  const key = brandKey(brand)
  const table = specs?.codes?.[key]
  const text = codeText(serial)
  if (!table || text.length < 6) return []

  const hit = Object.keys(table).find(code => text === code || text.includes(code))
  return hit ? cardsForHits(specs, table, [hit]) : []
}

/**
 * The same codes, searched rather than matched.
 *
 * Typing the code off the fork is the fastest way to the right card, and it
 * used to find nothing: the codes live in their own table, and the search only
 * ever read the cards' own words. Partial codes count — the sticker is usually
 * read a few characters at a time.
 */
export function searchCodes(specs, query, brand = null) {
  const text = codeText(query)
  if (text.length < 3) return []
  const key = brand ? brandKey(brand) : null
  const tables = Object.entries(specs?.codes || {}).filter(([k, v]) => k !== 'read' && v && typeof v === 'object')

  const out = []
  for (const [tableKey, table] of tables) {
    if (key && tableKey !== key) continue
    const hits = Object.keys(table).filter(code => code.includes(text) || text.includes(code)).slice(0, 12)
    out.push(...cardsForHits(specs, table, hits))
  }
  return out.slice(0, 12)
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

  const mine = key ? rank(specs.cards.filter(c => c.brand === key), brand, model, terms) : []
  if (mine.length) return mine

  // Other brands only when this one turned up nothing. A Fox 36 was answering
  // with SR Suntour's Auron 36 and Manitou's Dorado 36 — different forks that
  // happen to share a number, offered as if they were the one on the bench.
  if (!key || allBrands) return rank(specs.cards, brand, model, terms)
  return []
}

function rank(cards, brand, model, terms) {
  let pool = cards

  // A Float X is a shock, and every Fox fork card has FLOAT in its name, so
  // without this a shock lookup answers with the 32, 34, 36 and 40. Only when
  // the name actually says which it is: a guess here hides the right card.
  const kind = guessKind(`${brand || ''} ${model || ''}`)
  if (kind) {
    const sameKind = pool.filter(c => c.cat === kind)
    if (sameKind.length) pool = sameKind
  }

  // Narrow to the family the model actually belongs to, where the families
  // are models: RockShox file Deluxe and Super Deluxe separately, and asking
  // for a Super Deluxe was answering with both. The longest family name that
  // the model mentions wins — "Super Deluxe" beats "Deluxe".
  const families = [...new Set(pool.map(c => c.family).filter(Boolean))]
  const hits = families
    .map(family => ({ family, part: namesFound(model, familyParts(family))[0] }))
    .filter(hit => hit.part)
  if (hits.length) {
    const longest = Math.max(...hits.map(h => h.part.length))
    const keep = new Set(hits.filter(h => h.part.length === longest).map(h => h.family))
    pool = pool.filter(c => keep.has(c.family))
  }

  // A 36 is not a 38. Where both the model and the card name a chassis size,
  // they have to agree; a damper card that names no size fits them all, which
  // is why this only bites when the card says.
  const wanted = sizesIn(model)
  if (wanted.size) {
    pool = pool.filter(c => {
      const theirs = sizesIn(c.name)
      return !theirs.size || [...theirs].some(size => wanted.has(size))
    })
  }

  const scored = pool.filter(card => cardCoversModel(card, terms)).map(card => {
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

    // A card that names this model is about it. One that names none —
    // "Flight Attendant forks", "Axles, remotes and adjusters" — applies
    // across the family and belongs under the ones that are specific,
    // however recent it is.
    const specific = modelsNamedBy(card).length > 0

    const sideshow = SIDESHOW.test(card.name)

    return { card, score, specific, sideshow }
  })

  return scored
    .filter(s => s.score > 0)
    .sort((a, b) =>
      (a.sideshow ? 1 : 0) - (b.sideshow ? 1 : 0) ||
      (b.specific ? 1 : 0) - (a.specific ? 1 : 0) ||
      b.score - a.score ||
      (b.card.to ?? 0) - (a.card.to ?? 0) ||
      a.card.name.localeCompare(b.card.name))
    .map(s => s.card)
}

/**
 * A key for one lookup's saved order.
 *
 * Brand and model, because that is what you were looking at when you dragged
 * them: the order you set for a Fox 36 is the order you get for a Fox 36.
 */
export const orderKey = (brand, model) =>
  `${brandKey(brand) || String(brand || '').toLowerCase().trim()}|${String(model || '').toLowerCase().trim()}`

/**
 * Put the cards in the order they were dragged into.
 *
 * Anything not in the saved order keeps its computed place, after the cards
 * that are — a card added to the catalogue later appears at the end rather
 * than vanishing or jumping to the top.
 */
export function applyOrder(cards, ids) {
  if (!Array.isArray(ids) || !ids.length) return cards
  const rank = new Map(ids.map((id, i) => [id, i]))
  const known = cards.filter(c => rank.has(c.id)).sort((a, b) => rank.get(a.id) - rank.get(b.id))
  const rest = cards.filter(c => !rank.has(c.id))
  return [...known, ...rest]
}

/** Brands that have cards, for browsing the lot. */
export function brandList(specs) {
  if (!specs?.cards) return []
  const counts = {}
  for (const card of specs.cards) {
    const b = (counts[card.brand] ||= { key: card.brand, fork: 0, shock: 0, post: 0, total: 0 })
    if (b[card.cat] !== undefined) b[card.cat]++
    b.total++
  }
  return Object.values(counts)
    .map(b => {
      // Some brands put a description where the years go — "service guides",
      // "oil & air chart and manuals". Only show it if it is actually years.
      const years = specs.brands?.[b.key]?.years || ''
      return { ...b, name: specs.brands?.[b.key]?.name || b.key, years: /\d{4}/.test(years) ? years : '' }
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

/** One brand's cards of one kind, newest first — for browsing, not matching. */
export function cardsIn(specs, brand, cat) {
  if (!specs?.cards) return []
  return specs.cards
    .filter(c => c.brand === brand && (!cat || c.cat === cat))
    .sort((a, b) => (b.to ?? 0) - (a.to ?? 0) || a.name.localeCompare(b.name))
}

/** Free search across everything, for when the model name gets us nowhere. */
export function searchCards(specs, query, { brand = null } = {}) {
  const terms = tokenise(query)
  if (!specs?.cards || !terms.length) return []
  // A model code is not words — it is matched against the code table instead,
  // and dragging its fragments through this would return noise.
  if (/^[a-z]{2}-/i.test(query.trim())) return []
  const within = brand ? specs.cards.filter(c => c.brand === brand) : specs.cards

  // Keep a search for "zeb" off the Pike DJ card — but only when the words
  // typed are a model. Searching for a part, a damper or "flight attendant"
  // must reach every card that mentions it, whatever model it belongs to.
  const namesAModel = within.some(c => namesFound(query, familyParts(c.family)).length)
  const pool = namesAModel ? within.filter(card => cardCoversModel(card, terms)) : within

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
