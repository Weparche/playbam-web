const REF = /^[a-zA-Z0-9_-]{1,140}$/
const REC = /^[a-f0-9]{64}$/
const q = (db, sql, ...args) => db.prepare(sql).bind(...args)
const count = r => Number(r.meta?.changes ?? 0)
const fingerprint = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
  byte => byte.toString(16).padStart(2, '0')).join('')

export function checkoutReady(env, request) {
  // This bridge is deliberately sandbox-only. No platform config enables it.
  const host=new URL(request.url).hostname
  if (host==='vidimose.hr' || host==='www.vidimose.hr') return false
  return env.PARTY_PILOT_CHECKOUT === 'test' && !!env.PARTY_PILOT_BILLING &&
    !!env.PARTY_PILOT_RATE_LIMIT && new URL(request.url).origin === env.PARTY_PILOT_CHECKOUT_ORIGIN
}
async function provider(env, method, data) {
  const res = await env.PARTY_PILOT_BILLING.fetch('https://billing.internal/v1/party/' + method, {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(data),
  })
  if (!res.ok) throw new Error('Billing unavailable')
  return res.json()
}
export async function allowedTraffic(env, req) {
  const ip = req.headers.get('CF-Connecting-IP')
  return !!ip && (await env.PARTY_PILOT_RATE_LIMIT.limit({ key: 'party-checkout:' + ip })).success === true
}
function stripeTestUrl(input) {
  try {
    const u = new URL(input)
    return u.origin === 'https://checkout.stripe.com' && !u.username && !u.password &&
      /^\/c\/pay\/cs_test_[a-zA-Z0-9]+$/.test(u.pathname) && u.search.length === 0
  } catch { return false }
}
export async function openCheckout(db, env, venueId, booking) {
  const origin = env.PARTY_PILOT_CHECKOUT_ORIGIN
  const result = await provider(env, 'checkout', {
    bookingId:booking.id, venueId, mode:'test', currency:'eur', amountCents:booking.depositCents,
    holdUntil:booking.holdUntil, returnUrl:origin + '/partner/pilot-placanje',
  })
  if (result.bookingId !== booking.id || result.venueId !== venueId || result.mode !== 'test' ||
      result.currency !== 'eur' || result.amountCents !== booking.depositCents ||
      !REF.test(result.checkoutRef ?? '') || !stripeTestUrl(result.url))
    throw new Error('Invalid billing response')
  const updated = await q(db, `UPDATE pilot_bookings SET checkout_ref=? WHERE id=? AND venue_id=?
    AND state='held' AND checkout_ref IS NULL`,result.checkoutRef,booking.id,venueId).run()
  if (!count(updated)) throw new Error('Hold no longer exists')
  return result.url
}
export async function releaseFailedCheckout(db, bookingId, venueId) {
  await q(db, `UPDATE pilot_bookings SET state='cancelled' WHERE id=? AND venue_id=?
    AND state='held' AND checkout_ref IS NULL`,bookingId,venueId).run()
}
async function review(db, id, ref, reason, now) {
  await q(db,`INSERT INTO pilot_payment_reviews(booking_id,reference,reason,recorded_at)
    VALUES(?,?,?,?) ON CONFLICT(booking_id) DO NOTHING`,id,REF.test(ref ?? '') ? ref : null,reason,now).run()
  return {status:'review'}
}
export async function checkReceipt(db, env, proof, now) {
  if (typeof proof !== 'string' || !REC.test(proof)) return null
  const b = await q(db,`SELECT b.id,b.venue_id,b.deposit_cents,b.hold_until,b.created_at,b.checkout_ref,b.payment_ref,b.state,
    s.starts_at,s.ends_at,v.slug,v.name,v.address
    FROM pilot_bookings b JOIN pilot_slots s ON s.id=b.slot_id AND s.venue_id=b.venue_id
    JOIN pilot_venues v ON v.id=b.venue_id WHERE b.receipt_hash=? AND v.enabled=1`,await fingerprint(proof)).first()
  if (!b || !b.checkout_ref) return null
  const evidence = await provider(env,'status',{ bookingId:b.id, venueId:b.venue_id, checkoutRef:b.checkout_ref, mode:'test' })
  if (evidence.bookingId!==b.id || evidence.venueId!==b.venue_id || evidence.checkoutRef!==b.checkout_ref ||
      evidence.mode!=='test' || evidence.currency!=='eur' || evidence.amountCents!==b.deposit_cents)
    return review(db,b.id,evidence.paymentRef,'evidence_mismatch',now)
  if (evidence.status==='failed' || evidence.status==='expired') {
    // A provider contradicting an already-settled state must never silently free a room.
    if (b.state==='confirmed') return review(db,b.id,evidence.paymentRef,'conflicting_provider_state',now)
    await q(db,"UPDATE pilot_bookings SET state='cancelled' WHERE id=? AND state='held'",b.id).run()
    return {status:'failed'}
  }
  if (evidence.status==='refunded') return review(db,b.id,evidence.paymentRef,'refund_review',now)
  if (evidence.status==='pending') return {status:b.state==='held' && b.hold_until>now ? 'pending' : 'expired'}
  const ref=evidence.paymentRef
  if (evidence.status!=='paid' || !REF.test(ref ?? '') || !Number.isSafeInteger(evidence.paidAt) ||
      evidence.paidAt<b.created_at || evidence.paidAt>b.hold_until || evidence.paidAt>now)
    return review(db,b.id,ref,'late_or_invalid_payment',now)
  if (b.state!=='confirmed') {
    const result=await q(db,`UPDATE pilot_bookings SET state='confirmed',payment_state='settled',payment_ref=?
      WHERE id=? AND checkout_ref=? AND state='held' AND NOT EXISTS (
        SELECT 1 FROM pilot_bookings other
        JOIN pilot_slots used ON used.id=other.slot_id
        JOIN pilot_slots current ON current.id=pilot_bookings.slot_id
        WHERE other.venue_id=pilot_bookings.venue_id AND other.id<>pilot_bookings.id AND used.room=current.room
          AND used.starts_at<current.occupied_until AND current.starts_at<used.occupied_until
          AND (other.state='confirmed' OR (other.state='held' AND other.hold_until>?))
      )
      AND NOT EXISTS (SELECT 1 FROM pilot_bookings used WHERE used.payment_ref=? AND used.id<>pilot_bookings.id)`,
      ref,b.id,b.checkout_ref,now,ref).run()
    if (!count(result)) {
      const current=await q(db,'SELECT state,payment_ref FROM pilot_bookings WHERE id=?',b.id).first()
      if (current?.state!=='confirmed' || current.payment_ref!==ref) return review(db,b.id,ref,'slot_or_reference_conflict',now)
    }
  } else if (b.payment_ref!==ref) return review(db,b.id,ref,'reference_conflict',now)
  return {status:'confirmed',venue:b.name,address:b.address,startsAt:b.starts_at,endsAt:b.ends_at}
}
