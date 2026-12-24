const compact = value => String(value ?? '').normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase()
const HEX = /^[0-9a-f]{64}$/
const ID = /^[A-Za-z0-9_-]{1,100}$/
const TOKEN = /^[A-Za-z0-9._~-]{16,512}$/
const tz = { timeZone:'Europe/Zagreb' }
const dayFormat = new Intl.DateTimeFormat('en-CA',{...tz,year:'numeric',month:'2-digit',day:'2-digit'})
const timeFormat = new Intl.DateTimeFormat('hr-HR',{...tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const dbQuery = (db, sql, ...args) => db.prepare(sql).bind(...args)
function dateKey(ts) {
  const part=dayFormat.formatToParts(ts)
  const get=type=>part.find(p=>p.type===type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}
function sameEvent(inv,b) {
  const t=String(inv.time??'').match(/^\s*(\d{2}:\d{2})\s*(?:-|–|—|do)\s*(\d{2}:\d{2})\s*$/)
  return inv.date===dateKey(b.starts_at) && t?.[1]===timeFormat.format(b.starts_at) &&
    t?.[2]===timeFormat.format(b.ends_at) && compact(inv.location)===compact([b.name,b.address].filter(Boolean).join(', '))
}
export async function syncRsvpSnapshot(db, env, data, now) {
  if (typeof data?.receipt!=='string' || typeof data?.accountToken!=='string' || typeof data?.invitationId!=='string' ||
      !HEX.test(data.receipt) || !TOKEN.test(data.accountToken) || !ID.test(data.invitationId))
    return { status:400,error:'Nedostaje dokaz rezervacije ili prijava organizatora.' }
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data.receipt)))
  const digest=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
  const b=await dbQuery(db,`SELECT b.id,b.guardian_email,s.starts_at,s.ends_at,v.name,v.address
    FROM pilot_bookings b JOIN pilot_slots s ON s.id=b.slot_id AND s.venue_id=b.venue_id
    JOIN pilot_venues v ON v.id=b.venue_id WHERE b.receipt_hash=? AND v.enabled=1 AND b.state='confirmed'
    AND b.payment_state='settled'`,digest).first()
  if (!b) return {status:404,error:'Potvrđena rezervacija nije dostupna.'}
  const scoped=env.PARTY_PILOT_IDENTITY ?? {fetch}
  const upstream=async path=>{
    const res=await scoped.fetch('https://api.vidimose.hr'+path,{
      headers:{ Authorization:'Bearer '+data.accountToken,Accept:'application/json'},redirect:'error',
    })
    return res.ok ? res.json() : null
  }
  const identity=await upstream('/api/auth/me')
  if (!identity || compact(identity.email)!==compact(b.guardian_email)) return {status:403,error:'Koristi račun s e-mailom iz rezervacije.'}
  const mine=await upstream('/api/my/invitations')
  const invitation=Array.isArray(mine?.invitations) ? mine.invitations.find(x=>x?.id===data.invitationId) : null
  if (!invitation || !sameEvent(invitation,b)) return {status:409,error:'Pozivnica nije tvoja ili ne odgovara datumu, vremenu i adresi rezervacije.'}
  const stats=await upstream('/api/invitations/'+encodeURIComponent(invitation.id)+'/host-summary')
  if (stats?.invitationId!==invitation.id || !Number.isSafeInteger(stats.attendingCount) || !Number.isSafeInteger(stats.responseCount) ||
      stats.attendingCount<0 || stats.responseCount<stats.attendingCount || stats.responseCount>10000)
    return {status:502,error:'Potvrde dolaska trenutačno nisu dostupne.'}
  const result=await dbQuery(db,`INSERT INTO pilot_rsvp_snapshots(booking_id,invitation_id,attending_count,response_count,synced_at)
    SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM pilot_rsvp_snapshots WHERE invitation_id=? AND booking_id<>?)
    ON CONFLICT(booking_id) DO UPDATE SET attending_count=excluded.attending_count,response_count=excluded.response_count,synced_at=excluded.synced_at
    WHERE pilot_rsvp_snapshots.invitation_id=excluded.invitation_id`,
    b.id,invitation.id,stats.attendingCount,stats.responseCount,now,invitation.id,b.id).run()
  if (!Number(result.meta?.changes ?? 0)) return {status:409,error:'Druga pozivnica je već povezana s ovom rezervacijom.'}
  return {status:200,attendingCount:stats.attendingCount,responseCount:stats.responseCount,syncedAt:now}
}
