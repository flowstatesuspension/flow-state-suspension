import { supabase } from './supabase'
import { loadSpecs, clearSpecsCache } from './specs'

/** Read a manufacturer's PDF into a draft card. Nothing is saved by this. */
export async function extractFromPdf(file, { brand = '', hint = '' } = {}) {
  const { data: { session } } = await supabase.auth.getSession()
  const token = session?.access_token
  if (!token) throw new Error('Sign in again to read a manual.')
  if (file.size > 4_000_000) {
    throw new Error('That PDF is over 4 MB — send just the service procedure rather than a whole manual.')
  }

  const data = await toBase64(file)
  const res = await fetch('/api/extract-spec', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ data, brand, hint, filename: file.name }),
  })

  const text = await res.text()
  let out
  try { out = JSON.parse(text) } catch {
    throw new Error('Reading manuals only works on the deployed app, not the dev server.')
  }
  if (!res.ok) throw new Error(out?.error || `Reading the document failed (${res.status}).`)
  return out
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read that file.'))
    // The data URL prefix has to come off; the API wants the payload alone.
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.readAsDataURL(file)
  })
}

const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

/** An id of our own, so a drafted card never collides with an imported one. */
export function draftId(card) {
  return ['own', card.brand || 'x', slug(card.name) || 'card', card.to || card.from || ''].filter(Boolean).join('-')
}

/**
 * Put a reviewed card into the set, keeping everything else. Written back
 * whole because the cards are one JSON document — there is no row per card to
 * update, and at this size there does not need to be.
 */
export async function saveCard(card) {
  const specs = await loadSpecs()
  const cards = [...specs.cards]
  const at = cards.findIndex(c => c.id === card.id)
  if (at >= 0) cards[at] = card
  else cards.push(card)

  const brands = { ...specs.brands }
  if (!brands[card.brand]) brands[card.brand] = { name: card.brand.toUpperCase(), count: 0 }
  Object.keys(brands).forEach(key => {
    brands[key] = { ...brands[key], count: cards.filter(c => c.brand === key).length }
  })

  const next = { ...specs, cards, brands, stored: undefined, storedLabel: undefined, storedAt: undefined }
  const { error } = await supabase.from('spec_data').upsert({
    id: 1,
    data: next,
    label: specs.storedLabel || 'Edited in Work State',
    card_count: cards.length,
    updated_at: new Date().toISOString(),
  })
  if (error) {
    throw new Error(error.code === 'PGRST205' || error.code === '42P01'
      ? 'Run supabase-specs.sql in the SQL editor first.'
      : error.message)
  }
  clearSpecsCache()
  return next
}
