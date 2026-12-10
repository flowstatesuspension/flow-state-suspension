#!/usr/bin/env node
/**
 * Build public/specs.json — the spec cards that ship with the app.
 *
 *   node scripts/import-specs.mjs <source-export.json>
 *
 * The conversion itself lives in src/lib/specsImport.js, so that uploading a
 * file in Settings and building the shipped copy here cannot drift apart.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { normaliseSpecs } from '../src/lib/specsImport.js'

const raw = JSON.parse(readFileSync(process.argv[2] ?? 'data.json', 'utf8'))
const out = normaliseSpecs(raw)
writeFileSync('public/specs.json', JSON.stringify(out))

const rows = out.cards.reduce((t, c) => t + (c.components || []).reduce((n, k) => n + (k.rows?.length || 0), 0), 0)
console.log(`public/specs.json: ${out.cards.length} cards, ${rows} torque rows, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`)
