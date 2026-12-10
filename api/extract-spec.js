import Anthropic from '@anthropic-ai/sdk'
import { signedIn, readBody } from './_lib.js'

/**
 * Read a manufacturer's service PDF and draft a spec card from it.
 *
 * Nothing it returns is saved anywhere. It comes back as a draft for review,
 * every figure carrying the page it was read from and the line it was read in,
 * because a torque figure nobody checked is worse than no torque figure: the
 * first tells you to tighten a customer's fork to a number no one verified.
 *
 * Set ANTHROPIC_API_KEY in the Vercel project. Costs roughly 10-20p per manual.
 */

// Vercel caps a Hobby function at 60 seconds; a long procedure can need most
// of it. A document too big for that is better split than waited on.
export const config = { maxDuration: 60 }

const BRANDS = ['fox', 'rs', 'mrp', 'xf', 'mn', 'sr']

const ROW = {
  type: 'object',
  additionalProperties: false,
  required: ['part', 'nm', 'inlb', 'tool', 'note', 'text', 'threadlocker', 'page', 'quote'],
  properties: {
    part: { type: 'string', description: 'The fastener or step, as the document names it' },
    nm: { type: 'string', description: 'Torque in N·m exactly as printed, or "" if none is given' },
    inlb: { type: 'string', description: 'Torque in in-lb or ft-lb exactly as printed, including the unit when it is ft-lb. "" if none.' },
    tool: { type: 'string', description: 'Tool or socket size, or ""' },
    note: { type: 'string', description: 'Anything else printed about this fastener, or ""' },
    text: { type: 'string', description: 'Where a value is words rather than a number — "finger tight", "1–2 drops" — put it here and leave nm and inlb empty' },
    threadlocker: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'colour'],
      properties: {
        name: { type: 'string', description: 'e.g. "Loctite 243", or "" if none' },
        colour: { type: 'string', description: 'blue, red, green, purple, or ""' },
      },
    },
    page: { type: 'integer', description: 'The PDF page this was read from, counting from 1' },
    quote: { type: 'string', description: 'The exact words on that page giving this figure' },
  },
}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['brand', 'cat', 'name', 'family', 'years', 'from', 'to', 'summary', 'components', 'notes', 'unsure', 'document'],
  properties: {
    brand: { type: 'string', enum: BRANDS, description: 'fox, rs (RockShox), mrp, xf (X-Fusion), mn (Manitou), sr (SR Suntour)' },
    cat: { type: 'string', enum: ['fork', 'shock'] },
    name: { type: 'string', description: 'The component this card is about, as the document names it' },
    family: { type: 'string', description: 'A grouping heading, e.g. "Fork dampers" or "Air springs and chassis"' },
    years: { type: 'string', description: 'Model years the document covers, e.g. "2025–27", or ""' },
    from: { type: ['integer', 'null'] },
    to: { type: ['integer', 'null'] },
    summary: { type: 'string', description: 'One or two sentences on what this covers and what it fits' },
    components: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'oils', 'rows'],
        properties: {
          name: { type: 'string', description: 'e.g. "Cartridge", "Lowers", "Air spring"' },
          oils: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'use', 'volume', 'page'],
              properties: {
                name: { type: 'string', description: 'Oil as printed, e.g. "FOX 4wt"' },
                use: { type: 'string', description: 'What it is for, e.g. "bath", "cartridge fill"' },
                volume: { type: 'string', description: 'Volume as printed, e.g. "40 cc", or ""' },
                page: { type: 'integer' },
              },
            },
          },
          rows: { type: 'array', items: ROW },
        },
      },
    },
    notes: { type: 'array', items: { type: 'string' }, description: 'Warnings or caveats the document states' },
    unsure: {
      type: 'array',
      items: { type: 'string' },
      description: 'Anything you could not read with confidence, and why. Put it here rather than guessing.',
    },
    document: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'reference'],
      properties: {
        title: { type: 'string' },
        reference: { type: 'string', description: 'e.g. "SP 3214", or "" if not printed' },
      },
    },
  },
}

const SYSTEM = `You transcribe mountain bike suspension service documents into spec cards for a workshop.

The figures you return get used to tighten fasteners on other people's forks. A wrong one damages a customer's property, and a missing one is only an inconvenience. So:

- Transcribe only what is printed in this document. Never supply a figure from a similar model, another year, or your own knowledge.
- Where a torque is printed in both N·m and in-lb, give both exactly as printed, including a value in ft-lb where that is what it says.
- Where a value is given in words rather than numbers, put the words in "text" and leave the torque fields empty.
- Record the page each figure came from and quote the words it came from.
- If a figure is illegible, ambiguous, contradicted elsewhere in the document, or you are not certain which fastener it belongs to, leave the row out and describe it in "unsure". An omission is recoverable; a confident wrong number is not.
- If the document gives different figures for different models or years, say so in "notes" and keep the rows you are certain apply.`

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not set on the server.' })
  }
  if (!(await signedIn(req))) {
    return res.status(401).json({ error: 'Sign in again — reading a manual needs a live session.' })
  }

  const body = readBody(req)
  const data = String(body.data || '')
  if (!data) return res.status(400).json({ error: 'No file.' })
  if (data.length > 5_500_000) {
    return res.status(413).json({ error: 'That PDF is too big to send in one go — split it, or use just the procedure you need.' })
  }

  const client = new Anthropic()

  try {
    const message = await client.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } },
          {
            type: 'text',
            text: [
              'Draft a spec card from this document.',
              body.brand ? `The workshop believes this is a ${body.brand} document.` : '',
              body.hint ? `Context from the job it was opened for: ${body.hint}` : '',
            ].filter(Boolean).join(' '),
          },
        ],
      }],
    })

    if (message.stop_reason === 'refusal') {
      return res.status(422).json({ error: 'That document was declined. Try the specific service procedure rather than a whole manual.' })
    }

    const text = message.content.filter(b => b.type === 'text').map(b => b.text).join('')
    let card
    try { card = JSON.parse(text) } catch {
      return res.status(502).json({ error: 'The reply was not the card shape expected. Try again, or a shorter document.' })
    }

    return res.status(200).json({
      card,
      usage: {
        input: message.usage?.input_tokens ?? null,
        output: message.usage?.output_tokens ?? null,
      },
    })
  } catch (e) {
    const status = e?.status
    if (status === 401) return res.status(500).json({ error: 'Anthropic rejected the key. Check ANTHROPIC_API_KEY in Vercel.' })
    if (status === 429) return res.status(429).json({ error: 'Rate limited by Anthropic. Try again shortly.' })
    if (status === 413) return res.status(413).json({ error: 'That PDF is too large for one request — split it.' })
    return res.status(502).json({ error: e?.message || 'Reading the document failed.' })
  }
}
