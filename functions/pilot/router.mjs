import { fetchPilotIdentity } from './identity.mjs'
import { syncRsvpSnapshot } from './rsvp.mjs'
import { allowedTraffic, checkoutReady, checkReceipt, openCheckout, releaseFailedCheckout } from './checkout.mjs'

const SESSION = '__Host-vidimose-pilot'
const TOKEN = /^[\da-f]{64}$/
const ID = /^[a-zA-Z0-9_-]{1,80}$/
const SLUG = /^[a-z0-9-]{1,80}$/
const HOLD_MS = 15 * 60_000
const SESSION_MS = 8 * 60 * 60_000
const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
const answer = (body, status = 200, extra = {}) => Response.json(body, { status, headers: { ...HEADERS, ...extra } })
const fail = (status, error) => answer({ error }, status)
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : ''
const hex = (bytes) => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('')
const token = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const digest = async (value) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
const cookie = (v, maxAge) => `${SESSION}=${v}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`
const cookieValue = (req) => (req.headers.get('Cookie') ?? '').split(';').map(x => x.trim())
  .find(x => x.startsWith(SESSION + '='))?.slice(SESSION.length + 1)
const query = (db, sql, ...bindings) => db.prepare(sql).bind(...bindings)
const all = async (q) => (await q.all()).results ?? []
const changes = (r) => Number(r.meta?.changes ?? 0)
const sameOrigin = (request) => request.headers.get('Origin') === new URL(request.url).origin
async function body(req) {
  if (req.headers.get('Content-Type')?.split(';')[0] !== 'application/json' || !req.body) return null
  const reader = req.body.getReader()
  const decode = new TextDecoder()
  let text = '', size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 6000) { await reader.cancel(); return null }
      text += decode.decode(value, { stream: true })
    }
    const result = JSON.parse(text + decode.decode())
    return result && typeof result === 'object' && !Array.isArray(result) ? result : null
  } catch { return null }
}
async function memberFor(req, db, now) {
  const key = cookieValue(req)
  if (!TOKEN.test(key ?? '')) return null
  return query(db, `SELECT m.id,m.venue_id,m.name,m.role,v.slug,v.address,v.name AS venue_name
    FROM pilot_sessions s JOIN pilot_members m ON m.id=s.member_id
    JOIN pilot_venues v ON m.venue_id=v.id
    WHERE s.hash=? AND s.expires_at>? AND m.active=1 AND v.enabled=1`, await digest(key), now).first()
}
async function catalog(db, venue, now) {
  return {
    venue,
    packages: await all(query(db, `SELECT id,name,duration_min,base_cents,included_guests,extra_guest_cents,deposit_cents
      FROM pilot_packages WHERE venue_id=? AND active=1 ORDER BY base_cents,id`, venue.id)),
    addons: await all(query(db, 'SELECT id,name,cents FROM pilot_addons WHERE venue_id=? AND active=1 ORDER BY name,id', venue.id)),
    slots: await all(query(db, `SELECT s.id,s.room,s.starts_at,s.ends_at,s.capacity FROM pilot_slots s
      WHERE s.venue_id=? AND s.active=1 AND s.starts_at>?
      AND NOT EXISTS (SELECT 1 FROM pilot_bookings b JOIN pilot_slots p ON p.id=b.slot_id
        WHERE b.venue_id=s.venue_id AND p.room=s.room AND p.starts_at<s.occupied_until
          AND s.starts_at<p.occupied_until AND (b.state='confirmed' OR (b.state='held' AND b.hold_until>?)))
      ORDER BY s.starts_at,s.id LIMIT 150`, venue.id, now, now)),
  }
}

export async function makeBooking(db, venue, data, now, privateCreate) {
  if (!data) return fail(400, 'Neispravni podaci.')
  const { slotId, packageId, guestCount, addonIds = [] } = data
  const guardian = str(data.guardianName, 100), email = str(data.guardianEmail, 160).toLowerCase()
  const celebrant = str(data.celebrant, 45)
  if (!ID.test(slotId ?? '') || !ID.test(packageId ?? '') || !Number.isInteger(guestCount) || guestCount < 1 ||
      !Array.isArray(addonIds) || addonIds.length > 10 || addonIds.some(x => typeof x !== 'string' || !ID.test(x)) ||
      new Set(addonIds).size !== addonIds.length || !guardian || !celebrant || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return fail(400, 'Provjeri paket, broj djece i podatke za kontakt.')
  const slot = await query(db, 'SELECT * FROM pilot_slots WHERE id=? AND venue_id=? AND active=1 AND starts_at>?', slotId, venue.id, now).first()
  const pkg = await query(db, 'SELECT * FROM pilot_packages WHERE id=? AND venue_id=? AND active=1', packageId, venue.id).first()
  if (!slot || !pkg || guestCount > slot.capacity || slot.ends_at - slot.starts_at !== pkg.duration_min * 60_000)
    return fail(409, 'Paket više nije dostupan za taj termin ili broj djece.')
  const availableAddons = await all(query(db, 'SELECT id,name,cents FROM pilot_addons WHERE venue_id=? AND active=1', venue.id))
  const addons = availableAddons.filter(x => addonIds.includes(x.id))
  if (addons.length !== addonIds.length) return fail(409, 'Odabrani dodatak nije dostupan.')
  const total = pkg.base_cents + Math.max(0, guestCount - pkg.included_guests) * pkg.extra_guest_cents + addons.reduce((a, x) => a + x.cents, 0)
  const id = crypto.randomUUID(), receipt = token()
  const holdUntil = Math.min(now + HOLD_MS, slot.starts_at)
  const state = privateCreate ? 'confirmed' : 'held'
  const result = await query(db, `INSERT INTO pilot_bookings
    (id,venue_id,slot_id,package_name,addons_json,guardian_name,guardian_email,celebrant,guest_count,total_cents,deposit_cents,state,hold_until,created_at,receipt_hash)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? FROM pilot_slots WHERE id=? AND venue_id=? AND active=1 AND starts_at>? AND ends_at=?`,
    id, venue.id, slot.id, pkg.name, JSON.stringify(addons), guardian, email, celebrant, guestCount, total, pkg.deposit_cents,
    state, holdUntil, now, await digest(receipt), slot.id, venue.id, now, slot.ends_at).run()
  if (!changes(result)) return fail(409, 'Termin je upravo zauzet. Odaberi drugi.')
  return answer({ id, receipt, state, paymentState: 'unpaid', holdUntil, totalCents: total, depositCents: pkg.deposit_cents }, 201)
}
function zagrebInstant(date, clock) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return null
  const base = Date.parse(date + 'T' + clock + ':00Z')
  if (!Number.isFinite(base)) return null
  const fmt = new Intl.DateTimeFormat('hr-HR',{timeZone:'Europe/Zagreb',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const matches = [1,2].map(offset=>base-offset*3_600_000).filter(ts=>localDateKey(ts)===date && fmt.format(ts)===clock)
  return matches.length===1 ? matches[0] : null
}
function localDateKey(ts) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zagreb', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ts)
  const get = type => p.find(x => x.type === type).value
  return `${get('year')}-${get('month')}-${get('day')}`
}
export async function onPilotRequest(req, env, path, now = Date.now()) {
  const db = env.PARTY_PILOT_DB
  if (env.PARTY_PILOT_CANONICAL_HOST && new URL(req.url).hostname !== env.PARTY_PILOT_CANONICAL_HOST)
    return fail(404, 'Pilot je dostupan na službenoj domeni VidimoSe.')
  if (env.PARTY_PILOT_ENABLED !== 'true' || !db) return fail(404, 'Pilot trenutno nije dostupan.')
  if (!['GET','POST'].includes(req.method)) return fail(405,'Metoda nije dostupna.')
  if (req.method === 'POST' && !sameOrigin(req)) return fail(403,'Zahtjev nije dopušten.')
  const route = path.join('/')
  try {
    if (path[0] === 'catalog' && path.length === 2 && req.method === 'GET' && SLUG.test(path[1])) {
      if (env.PARTY_PILOT_PUBLIC_CATALOG !== 'true') return fail(404,'Javne rezervacije nisu uključene.')
      const venue = await query(db, 'SELECT id,slug,name,address FROM pilot_venues WHERE slug=? AND enabled=1', path[1]).first()
      return venue ? answer({ ...(await catalog(db, venue, now)), testCheckout: checkoutReady(env, req) }) : fail(404,'Igraonica nije u pilotu.')
    }
    if (path[0] === 'checkout' && path.length === 2 && req.method === 'POST' && SLUG.test(path[1])) {
      if (env.PARTY_PILOT_PUBLIC_CATALOG !== 'true' || !checkoutReady(env, req)) return fail(404, 'Online naplata nije uključena.')
      if (!await allowedTraffic(env, req)) return fail(429,'Pokušaj ponovno kasnije.')
      const venue = await query(db, 'SELECT id FROM pilot_venues WHERE slug=? AND enabled=1', path[1]).first()
      if (!venue) return fail(404,'Igraonica nije u pilotu.')
      const hold = await makeBooking(db, venue, await body(req), now, false)
      if (!hold.ok) return hold
      const booking = await hold.json()
      try {
        if (booking.depositCents < 1) throw new Error('Deposit required')
        const url = await openCheckout(db, env, venue.id, booking)
        return answer({ url, receipt: booking.receipt, holdUntil: booking.holdUntil }, 201)
      } catch {
        await releaseFailedCheckout(db, booking.id, venue.id)
        return fail(502,'Testno plaćanje trenutačno nije dostupno. Termin nije potvrđen.')
      }
    }
    if (route === 'receipt' && req.method === 'POST') {
      if (!checkoutReady(env, req)) return fail(404, 'Online naplata nije uključena.')
      if (!await allowedTraffic(env, req)) return fail(429,'Pokušaj ponovno kasnije.')
      const receipt = await checkReceipt(db, env, (await body(req))?.receipt, now)
      return receipt ? answer(receipt) : fail(404,'Potvrda nije dostupna.')
    }
    if (route === 'receipt/rsvp' && req.method === 'POST') {
      if (!checkoutReady(env, req)) return fail(404, 'Povezivanje nije uključeno.')
      if (!await allowedTraffic(env, req)) return fail(429,'Pokušaj ponovno kasnije.')
      const result=await syncRsvpSnapshot(db,env,await body(req),now)
      return result.status === 200 ? answer(result) : fail(result.status,result.error)
    }
    if (route === 'access' && req.method === 'GET') return answer({
      accounts: env.PARTY_PILOT_ACCOUNTS === 'true',
      codes: env.PARTY_PILOT_CODE_LOGIN === 'true',
    })
    if (route === 'session' && req.method === 'POST') {
      const data = await body(req)
      if (!data) return fail(401,'Prijava nije potvrđena.')
      let member
      if (env.PARTY_PILOT_ACCOUNTS === 'true' && typeof data.accountToken === 'string') {
        if (!/^[A-Za-z0-9._~-]{16,512}$/.test(data.accountToken)) return fail(401,'Prijava nije potvrđena.')
        let auth
        try {
          auth = await fetchPilotIdentity(env, '/api/auth/me', data.accountToken)
        } catch {
          return fail(502,'Ne mogu provjeriti račun. Pokušaj ponovno za trenutak.')
        }
        if (auth.status === 401) return fail(401,'Prijava je istekla. Zatraži novi kod za prijavu.')
        if (!auth.ok) return fail(502,'Ne mogu provjeriti račun. Pokušaj ponovno za trenutak.')
        const identity = await auth.json().catch(() => null)
        if (!identity || typeof identity.email !== 'string') return fail(502,'VidimoSe nije mogao potvrditi račun.')
        const email = str(identity.email,160).toLowerCase()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(401,'Prijava nije potvrđena.')
        member = await query(db, `SELECT m.id FROM pilot_members m JOIN pilot_venues v ON v.id=m.venue_id
          WHERE m.email=? COLLATE NOCASE AND m.active=1 AND v.enabled=1`,email).first()
      } else if (env.PARTY_PILOT_CODE_LOGIN === 'true' && typeof data.key === 'string' && TOKEN.test(data.key)) {
        member = await query(db, `SELECT m.id FROM pilot_members m JOIN pilot_venues v ON v.id=m.venue_id
          WHERE m.access_hash=? AND m.active=1 AND v.enabled=1`, await digest(data.key)).first()
      }
      if (!member) return fail(401,'Račun nema pristup ovoj radnoj ploči.')
      const key = token()
      const current = cookieValue(req)
      if (TOKEN.test(current ?? '')) await query(db, 'DELETE FROM pilot_sessions WHERE hash=?', await digest(current)).run()
      await query(db, 'INSERT INTO pilot_sessions (hash,member_id,expires_at) VALUES (?,?,?)',
        await digest(key), member.id, now + SESSION_MS).run()
      return answer({ ok: true }, 200, { 'Set-Cookie': cookie(key, SESSION_MS / 1000) })
    }
    if (route === 'logout' && req.method === 'POST') {
      const key = cookieValue(req)
      if (TOKEN.test(key ?? '')) await query(db,'DELETE FROM pilot_sessions WHERE hash=?',await digest(key)).run()
      return answer({ ok:true }, 200, { 'Set-Cookie': cookie('',0) })
    }
    const member = await memberFor(req, db, now)
    if (!member) return fail(401,'Prijava je potrebna.')
    if (path[0] === 'owner') {
      if (member.role !== 'owner') return fail(403,'Postavke su dostupne vlasniku.')
      if (route === 'owner/catalog' && req.method === 'GET') {
        return answer(await catalog(db,{id:member.venue_id,slug:member.slug,name:member.venue_name,address:member.address},now))
      }
      if (route === 'owner/profile' && req.method === 'POST') {
        const d=await body(req), name=str(d?.name,100), address=str(d?.address,200)
        if (!name || !address) return fail(400,'Unesi naziv i adresu igraonice.')
        await query(db,'UPDATE pilot_venues SET name=?,address=? WHERE id=?',name,address,member.venue_id).run()
        return answer({ok:true})
      }
      if (route === 'owner/staff' && req.method === 'POST') {
        const d=await body(req), name=str(d?.name,80), email=str(d?.email,160).toLowerCase()
        if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400,'Unesi ime i valjani e-mail zaposlenika.')
        const result=await query(db,`INSERT INTO pilot_members(id,venue_id,name,role,access_hash,email)
          VALUES (?,?,?,'staff',?,?) ON CONFLICT DO NOTHING`,crypto.randomUUID(),member.venue_id,name,await digest(token()),email).run()
        return changes(result)?answer({ok:true},201):fail(409,'Taj račun je već dodan.')
      }
      if (path[1] === 'staff' && path.length === 3 && ID.test(path[2]) && req.method === 'POST') {
        const d=await body(req)
        if (typeof d?.active!=='boolean') return fail(400,'Provjeri pristup zaposlenika.')
        const result=await query(db,"UPDATE pilot_members SET active=? WHERE id=? AND venue_id=? AND role='staff'",d.active?1:0,path[2],member.venue_id).run()
        if (!changes(result)) return fail(404,'Zaposlenik nije u ovoj igraonici.')
        if (!d.active) await query(db,'DELETE FROM pilot_sessions WHERE member_id=?',path[2]).run()
        return answer({ok:true})
      }
      if (route === 'owner/package' && req.method === 'POST') {
        const d=await body(req)
        const name=str(d?.name,80)
        const num=(value,min,max)=>Number.isInteger(value) && value>=min && value<=max
        if (!name || !num(d.duration,30,300) || !num(d.baseCents,0,500000) || !num(d.guests,1,200) ||
            !num(d.extraCents,0,50000) || !num(d.depositCents,0,d.baseCents)) return fail(400,'Provjeri naziv, trajanje, cijenu i broj djece.')
        await query(db,"INSERT INTO pilot_packages (id,venue_id,name,duration_min,base_cents,included_guests,extra_guest_cents,deposit_cents) VALUES (?,?,?,?,?,?,?,?)",
          crypto.randomUUID(),member.venue_id,name,d.duration,d.baseCents,d.guests,d.extraCents,d.depositCents).run()
        return answer({ok:true},201)
      }
      if (route === 'owner/slot' && req.method === 'POST') {
        const d=await body(req)
        const room=str(d?.room,60), date=str(d?.date,10), clock=str(d?.clock,5)
        const start=zagrebInstant(date,clock)
        if (!start || start<=now || start>now+366*86_400_000 || !room ||
            !Number.isInteger(d.duration) || d.duration<30 || d.duration>300 ||
            !Number.isInteger(d.cleanup) || d.cleanup<0 || d.cleanup>180 ||
            !Number.isInteger(d.capacity) || d.capacity<1 || d.capacity>200) return fail(400,'Provjeri datum, vrijeme, trajanje i kapacitet.')
        const end=start+d.duration*60_000
        const occupied=end+d.cleanup*60_000
        if (localDateKey(occupied)!==date) return fail(400,'Termin i priprema moraju završiti isti dan.')
        const rooms=await all(query(db,'SELECT DISTINCT room FROM pilot_slots WHERE venue_id=? LIMIT 100',member.venue_id))
        const roomName=rooms.find(x=>x.room.toLocaleLowerCase('hr')===room.toLocaleLowerCase('hr'))?.room ?? room
        const result=await query(db,`INSERT INTO pilot_slots (id,venue_id,room,starts_at,ends_at,occupied_until,capacity)
          SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM pilot_slots WHERE venue_id=? AND room=? AND starts_at=? AND ends_at=? AND active=1)`,
          crypto.randomUUID(),member.venue_id,roomName,start,end,occupied,d.capacity,member.venue_id,roomName,start,end).run()
        return changes(result)?answer({ok:true},201):fail(409,'Taj termin već postoji.')
      }
      return fail(404,'Postavka nije dostupna.')
    }
    if (route === 'day' && req.method === 'GET') {
      const date = new URL(req.url).searchParams.get('date') || localDateKey(now)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0,10) !== date) return fail(400,'Neispravan datum.')
      const utc = Date.parse(date), owner = member.role === 'owner'
      const rows = await all(query(db, `SELECT b.id,b.package_name,b.addons_json,b.celebrant,b.guest_count,b.prepared,b.assigned_member,
        s.room,s.starts_at,s.ends_at,r.attending_count,r.response_count,r.synced_at ${owner ? ',b.guardian_name,b.guardian_email,b.total_cents,b.deposit_cents,b.payment_state' : ''}
        FROM pilot_bookings b JOIN pilot_slots s ON b.slot_id=s.id AND s.venue_id=b.venue_id
        LEFT JOIN pilot_rsvp_snapshots r ON r.booking_id=b.id
        WHERE b.venue_id=? AND b.state='confirmed' AND s.starts_at>=? AND s.starts_at<?
        ${owner ? '' : 'AND b.assigned_member=?'} ORDER BY s.starts_at,b.id`,
        member.venue_id, utc-3_600_000*3, utc+86_400_000, ...(owner ? [] : [member.id])))
      const team = owner ? await all(query(db, "SELECT id,name,active FROM pilot_members WHERE venue_id=? AND role='staff' ORDER BY name", member.venue_id)) : []
      const following=await query(db,`SELECT s.starts_at FROM pilot_bookings b
        JOIN pilot_slots s ON b.slot_id=s.id AND s.venue_id=b.venue_id
        WHERE b.venue_id=? AND b.state='confirmed' AND s.starts_at>=?
        ${owner ? '' : 'AND b.assigned_member=?'} ORDER BY s.starts_at LIMIT 1`,
        member.venue_id,Math.max(now,(zagrebInstant(date,'23:59')??utc)+60_000),...(owner?[]:[member.id])).first()
      return answer({ nextDate:following ? localDateKey(following.starts_at) : null, member: { name: member.name, role: member.role, venue: member.venue_name, slug: member.slug, address: member.address },
        date, bookings: rows.filter(r => localDateKey(r.starts_at) === date), team })
    }
    if (route === 'offline' && req.method === 'POST') {
      if (member.role !== 'owner') return fail(403,'Samo vlasnik može dodati telefonsku rezervaciju.')
      return makeBooking(db, { id: member.venue_id }, await body(req), now, true)
    }
    if (path[0] === 'prep' && path.length === 2 && ID.test(path[1]) && req.method === 'POST') {
      const data = await body(req)
      if (typeof data?.prepared !== 'boolean') return fail(400,'Neispravan status pripreme.')
      const r = await query(db,`UPDATE pilot_bookings SET prepared=? WHERE id=? AND venue_id=? AND state='confirmed'
        AND (?='owner' OR assigned_member=?)`, data.prepared ? 1 : 0, path[1], member.venue_id, member.role, member.id).run()
      return changes(r) ? answer({ok:true}) : fail(404,'Rezervacija nije dostupna.')
    }
    if (path[0] === 'assign' && path.length === 2 && ID.test(path[1]) && req.method === 'POST') {
      if (member.role !== 'owner') return fail(403,'Dodjela je dostupna vlasniku.')
      const data = await body(req)
      if (!data || (data.id !== null && (typeof data.id !== 'string' || !ID.test(data.id)))) return fail(400,'Neispravna dodjela.')
      const r = await query(db,`UPDATE pilot_bookings SET assigned_member=? WHERE id=? AND venue_id=? AND state='confirmed'
        AND (? IS NULL OR (
          EXISTS (SELECT 1 FROM pilot_members WHERE id=? AND venue_id=? AND active=1 AND role='staff')
          AND NOT EXISTS (
            SELECT 1 FROM pilot_bookings other
            JOIN pilot_slots a ON a.id=other.slot_id
            JOIN pilot_slots b ON b.id=pilot_bookings.slot_id
            WHERE other.id<>pilot_bookings.id AND other.venue_id=pilot_bookings.venue_id
              AND other.assigned_member=? AND other.state='confirmed'
              AND a.starts_at<b.ends_at AND b.starts_at<a.ends_at
          )
        ))`, data.id,path[1],member.venue_id,data.id,data.id,member.venue_id,data.id).run()
      return changes(r) ? answer({ok:true}) : fail(409,'Rezervacija ili zaposlenik nisu dostupni u tom terminu.')
    }
    return fail(404,'Ova mogućnost nije dostupna.')
  } catch {
    return fail(500,'Dogodila se pogreška. Pokušaj ponovno.')
  }
}
