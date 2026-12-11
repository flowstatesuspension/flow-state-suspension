/**
 * Royal Mail Click & Drop, server side.
 *
 * The API key never leaves this function. It cannot go in the front end: every
 * VITE_ variable is baked into the JavaScript the browser downloads, and
 * anyone could read it and spend postage on the account. Click & Drop is also
 * server-to-server — a browser call would be refused by CORS anyway.
 *
 * Set CLICKDROP_API_KEY in the Vercel project's environment variables.
 *
 * Docs: https://api.parcel.royalmail.com/  (OpenAPI: /doc/v1/click-and-drop-api-v1.yaml)
 */

const BASE = 'https://api.parcel.royalmail.com/api/v1'

// The Click & Drop package format values are lower camel case; the OLP service
// list reports the same formats capitalised. One map, both directions.
const FORMATS = {
  letter: 'Letter',
  largeLetter: 'LargeLetter',
  smallParcel: 'SmallParcel',
  mediumParcel: 'MediumParcel',
  largeParcel: 'LargeParcel',
  parcel: 'Parcel',
}

function message(status, data) {
  const detail = data?.message || data?.title ||
    (Array.isArray(data) && data[0]?.message) ||
    (Array.isArray(data?.errors) && data.errors[0]?.message)
  if (status === 401) return 'Royal Mail rejected the API key. Check CLICKDROP_API_KEY in Vercel, and that the integration still exists in Click & Drop.'
  if (status === 403) return 'Your Click & Drop account type does not allow that. Labels and returns are OBA only; order creation is not.'
  if (status === 429) return 'Click & Drop is rate limiting (5 calls a second). Try again in a moment.'
  if (status === 503) return 'Royal Mail says the service is unavailable right now.'
  return detail || `Click & Drop returned ${status}.`
}

async function royalMail(path, { method = 'GET', body } = {}) {
  // Authorization carries the bare key — no "Bearer". The help article's own
  // curl example is `--header 'Authorization: aaaaaa-bbbb-...'`.
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: process.env.CLICKDROP_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = null }
  if (!res.ok) {
    const err = new Error(message(res.status, data))
    err.status = res.status
    throw err
  }
  return data
}

/**
 * This endpoint spends money, so it is not open to the internet: the caller
 * has to hold a live Work State session. Asking Supabase to identify the token
 * avoids keeping a JWT secret here.
 */
async function signedIn(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) return false
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !anon) return false
  try {
    const res = await fetch(`${url}/auth/v1/user`, {
      headers: { Authorization: `Bearer ${token}`, apikey: anon },
    })
    return res.ok
  } catch {
    return false
  }
}

const money = n => Math.max(0, Math.round((Number(n) || 0) * 100) / 100)
const trim = (v, max) => String(v ?? '').trim().slice(0, max)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!process.env.CLICKDROP_API_KEY) {
    return res.status(500).json({ error: 'CLICKDROP_API_KEY is not set on the server.' })
  }
  if (!(await signedIn(req))) {
    return res.status(401).json({ error: 'Sign in again — Click & Drop needs a live session.' })
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})

  try {
    // ── Services available to this account, with prices ─────────────────────
    if (body.action === 'services') {
      const q = new URLSearchParams({ country: 'GBR' })
      if (body.weightInGrams) q.set('weight', String(Math.round(body.weightInGrams)))
      if (body.postcode) q.set('postcode', String(body.postcode))
      if (body.packageFormat && FORMATS[body.packageFormat]) q.set('packageFormat', FORMATS[body.packageFormat])
      const data = await royalMail(`/services/olp?${q}`)
      return res.status(200).json({
        guidance: data?.guidanceText ?? null,
        services: (data?.services ?? []).map(s => ({
          serviceCode: s.serviceCode,
          serviceName: s.serviceName,
          brand: s.brand,
          packageFormat: s.packageFormat,
          cost: s.cost,
          vatCost: s.vatCost,
          maxWeightGrams: s.maxWeightGrams,
        })),
      })
    }

    // ── Push one job to Click & Drop ────────────────────────────────────────
    if (body.action === 'create') {
      const o = body.order || {}
      if (!o.addressLine1 || !o.city) {
        return res.status(400).json({ error: 'Address line 1 and town are both required by Royal Mail.' })
      }
      const weight = Math.round(Number(o.weightInGrams) || 0)
      if (!(weight >= 1 && weight <= 30000)) {
        return res.status(400).json({ error: 'Weight must be between 1g and 30kg.' })
      }

      // Correcting the town in the panel can leave the same word on line 2,
      // which prints twice on the label. Harmless to Royal Mail, untidy to read.
      const line2 = trim(o.addressLine2, 100)
      const city = trim(o.city, 100)

      const address = {
        fullName: trim(o.fullName, 210),
        addressLine1: trim(o.addressLine1, 100),
        addressLine2: line2.toLowerCase() === city.toLowerCase() ? '' : line2,
        city,
        county: trim(o.county, 100),
        postcode: trim(o.postcode, 20),
        countryCode: 'GBR',
      }
      const emailAddress = trim(o.email, 254)
      const phoneNumber = trim(o.phone, 25)

      const order = {
        orderReference: trim(o.reference, 40),
        orderDate: new Date().toISOString(),
        recipient: { address, emailAddress, phoneNumber },
        // The customer is paying for their own service, so the billing address
        // is the delivery address. Sent explicitly rather than relying on the
        // integration's "use shipping address for billing" setting, which this
        // account has off — without it Royal Mail refuses the order outright.
        billing: { address, emailAddress, phoneNumber },
        packages: [{
          weightInGrams: weight,
          packageFormatIdentifier: FORMATS[o.packageFormat] ? o.packageFormat : 'smallParcel',
          // SKUs of the products already set up in Click & Drop, so an order
          // lands against them rather than creating something new each time.
          ...(Array.isArray(o.contents) && o.contents.length
            ? {
                contents: o.contents.slice(0, 20).map(c => ({
                  name: trim(c.name, 200),
                  SKU: trim(c.SKU, 100),
                  quantity: Math.max(1, Math.round(Number(c.quantity) || 1)),
                  unitValue: money(c.unitValue),
                  unitWeightInGrams: Math.max(0, Math.round(Number(c.unitWeightInGrams) || 0)),
                })),
              }
            : {}),
        }],
        // The serviced unit is the customer's own property coming home: its
        // value is what the service cost, which is what you insure. Postage
        // billed to the customer is not part of that — it has its own field.
        subtotal: money(o.value),
        shippingCostCharged: money(o.shippingCostCharged),
        total: money(o.value) + money(o.shippingCostCharged),
        currencyCode: 'GBP',
        specialInstructions: trim(o.specialInstructions, 500),
        postageDetails: {
          ...(o.serviceCode ? { serviceCode: trim(o.serviceCode, 10) } : {}),
          sendNotificationsTo: 'recipient',
          // Carrying the phone number is not the same as asking Royal Mail to
          // use it: both notifications have to be requested, and they are only
          // worth requesting when there is something to send them to.
          receiveEmailNotification: Boolean(emailAddress),
          receiveSmsNotification: Boolean(phoneNumber),
        },
      }

      const data = await royalMail('/orders', { method: 'POST', body: { items: [order] } })
      const created = data?.createdOrders?.[0]
      if (!created) {
        // The reason is in errorMessage, not message, and the offending field
        // is named alongside it. Getting this wrong turned every rejection
        // into "accepted the call but created no order", which says nothing.
        const reasons = (data?.failedOrders || []).flatMap(f => (f.errors || []).flatMap(e => [
          e.errorMessage || e.message,
          ...(e.fields || []).map(x => (x.fieldName ? `${x.fieldName}${x.value ? ` (${x.value})` : ''}` : null)),
        ])).filter(Boolean)

        return res.status(400).json({
          error: reasons.length
            ? `Royal Mail refused it: ${[...new Set(reasons)].join(' · ')}`
            : `Click & Drop created no order and gave no reason. Raw reply: ${JSON.stringify(data).slice(0, 400)}`,
        })
      }
      return res.status(200).json({
        orderIdentifier: created.orderIdentifier,
        orderReference: created.orderReference ?? null,
        trackingNumber: created.trackingNumber ?? null,
        // Present only on OBA accounts; OLP buys the label in Click & Drop.
        labelErrors: created.labelErrors ?? null,
      })
    }

    // ── What Click & Drop knows about an order now ──────────────────────────
    // On pay as you go the tracking number does not exist until the label is
    // bought, so it is never in the create response — it has to be asked for.
    if (body.action === 'status') {
      if (!body.orderIdentifier) return res.status(400).json({ error: 'No order identifier.' })
      const data = await royalMail(`/orders/${encodeURIComponent(Number(body.orderIdentifier))}`)
      const info = Array.isArray(data) ? data[0] : data
      if (!info) return res.status(404).json({ error: 'Click & Drop has no order with that number.' })
      return res.status(200).json({
        orderIdentifier: info.orderIdentifier,
        trackingNumber: info.trackingNumber ?? info.shippingDetails?.trackingNumber ?? null,
        trackingStatus: info.shippingDetails?.shippingTrackingStatus ?? null,
        printedOn: info.printedOn ?? null,
        shippedOn: info.shippedOn ?? null,
        manifestedOn: info.manifestedOn ?? null,
      })
    }

    // ── Several orders at once, for the Send It list ────────────────────────
    if (body.action === 'statuses') {
      const ids = (Array.isArray(body.orderIdentifiers) ? body.orderIdentifiers : [])
        .map(Number).filter(Number.isFinite)
      if (!ids.length) return res.status(200).json({ orders: [] })

      // The endpoint takes up to 100 identifiers separated by semicolons, so
      // a whole screen of parcels costs one call rather than one each — and
      // Royal Mail allow five calls a second.
      // One-off probe: /orders/{id}/full is documented as ChannelShipper only
      // and is the response that carries orderStatus and shippingDetails. If
      // it answers for this account, delivery status is reachable; if it
      // refuses, it is not, and we stop looking.
      let fullProbe = null
      if (body.probeFull) {
        try {
          const probe = await royalMail(`/orders/${ids[0]}/full`)
          const one = Array.isArray(probe) ? probe[0] : probe
          fullProbe = { ok: true, keys: Object.keys(one || {}), orderStatus: one?.orderStatus ?? null,
                        shippingTrackingStatus: one?.shippingDetails?.shippingTrackingStatus ?? null }
        } catch (e) {
          fullProbe = { ok: false, error: String(e.message).slice(0, 160) }
        }
      }

      const orders = []
      for (let i = 0; i < ids.length; i += 100) {
        const batch = ids.slice(i, i + 100)
        const data = await royalMail(`/orders/${batch.join(';')}`)
        for (const info of (Array.isArray(data) ? data : [data]).filter(Boolean)) {
          orders.push({
            orderIdentifier: info.orderIdentifier,
            orderStatus: info.orderStatus ?? null,
            // Where the parcel actually is — the same words the portal shows
            // along the top of an order. Nested under shippingDetails, which
            // is why it is easy to miss.
            trackingStatus: info.shippingDetails?.shippingTrackingStatus ?? null,
            trackingUpdatedOn: info.shippingDetails?.shippingUpdateSuccessDate ?? null,
            trackingNumber: info.trackingNumber ?? info.shippingDetails?.trackingNumber ?? null,
            createdOn: info.createdOn ?? null,
            postageAppliedOn: info.postageAppliedOn ?? null,
            printedOn: info.printedOn ?? null,
            manifestedOn: info.manifestedOn ?? null,
            shippedOn: info.shippedOn ?? null,
            despatchedByOtherCourierOn: info.despatchedByOtherCourierOn ?? null,
            // Everything Click & Drop says about the shipping, so the app can
            // show what actually arrives rather than me guessing which field
            // carries the delivery state. No names or addresses in here.
            shippingDetails: info.shippingDetails ?? null,
            // Every field this endpoint actually returns, so there is no
            // third guess about which one holds the delivery state.
            fields: Object.keys(info),
          })
        }
      }
      return res.status(200).json({ orders, fullProbe })
    }

    // ── Mark an order despatched once it is in the post ─────────────────────
    if (body.action === 'despatch') {
      if (!body.orderIdentifier) return res.status(400).json({ error: 'No order identifier.' })
      const data = await royalMail('/orders/status', {
        method: 'PUT',
        body: { items: [{ orderIdentifier: Number(body.orderIdentifier), status: 'despatched' }] },
      })
      return res.status(200).json({ ok: true, result: data ?? null })
    }

    return res.status(400).json({ error: `Unknown action: ${String(body.action).slice(0, 40)}` })
  } catch (e) {
    // e.message is ours, built in message() — it never contains the key.
    return res.status(e.status && e.status < 500 ? e.status : 502).json({ error: e.message })
  }
}
