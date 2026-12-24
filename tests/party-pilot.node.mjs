import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { makeBooking, onPilotRequest } from '../functions/pilot/router.mjs'

const now = Date.parse('2027-01-02T10:00:00Z')
const starts = Date.parse('2027-01-02T14:00:00Z')
const finish = starts + 120 * 60_000
const later = starts + 130 * 60_000
const hash = (value) => createHash('sha256').update(value).digest('hex')
const secrets = { owner: 'a'.repeat(64), staff: 'b'.repeat(64), outside: 'c'.repeat(64) }
const initial = { slotId:'ap1',packageId:'p1',guardianName:'Test roditelj',guardianEmail:'parent@example.test',celebrant:'Test',guestCount:10,addonIds:['dec'] }

function fixture(t) {
  const sqlite = new DatabaseSync(':memory:')
  t.after(() => sqlite.close())
  sqlite.exec(readFileSync(new URL('../functions/pilot/001-pilot.sql', import.meta.url), 'utf8'))
  sqlite.exec("INSERT INTO pilot_venues VALUES ('v1','igra-test','Igra Test','Testna 1',1),('v2','drugi-test','Drugi Test','Testna 2',1)")
  sqlite.exec(readFileSync(new URL('../functions/pilot/002-payment-bridge.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../functions/pilot/003-member-email.sql', import.meta.url), 'utf8'))
  sqlite.exec(readFileSync(new URL('../functions/pilot/004-rsvp-snapshot.sql', import.meta.url), 'utf8'))
  const addMember = sqlite.prepare('INSERT INTO pilot_members(id,venue_id,name,role,access_hash) VALUES (?,?,?,?,?)')
  addMember.run('owner','v1','Vlasnik','owner',hash(secrets.owner))
  addMember.run('staff','v1','Animator','staff',hash(secrets.staff))
  addMember.run('outside','v2','Drugi','owner',hash(secrets.outside))
  sqlite.exec("INSERT INTO pilot_packages VALUES ('p1','v1','Paket A',120,12000,8,500,3000,1),('p2','v2','Paket B',120,13000,8,500,3000,1)")
  sqlite.exec("INSERT INTO pilot_addons VALUES ('dec','v1','Dekoracija',1500,1),('foreign','v2','Tuđi dodatak',5000,1)")
  const addSlot = sqlite.prepare("INSERT INTO pilot_slots VALUES (?,?,?,?,?,?,?,1)")
  addSlot.run('ap1','v1','Soba A',starts,finish,finish+30*60_000,20)
  addSlot.run('ap2','v1','Soba A',later,later+120*60_000,later+150*60_000,20)
  addSlot.run('bp1','v2','Soba A',starts,finish,finish+30*60_000,20)
  const db = { prepare(sql) { return { bind(...args) { const stmt = sqlite.prepare(sql); return {
    first: async () => stmt.get(...args) ?? null,
    all: async () => ({results:stmt.all(...args)}),
    run: async () => ({meta:stmt.run(...args)}),
  } } } } }
  const env = { PARTY_PILOT_ENABLED:'true', PARTY_PILOT_CODE_LOGIN:'true', PARTY_PILOT_PUBLIC_CATALOG:'true', PARTY_PILOT_DB:db }
  const request = (path, data, cookie, opts={}) => {
    const headers = {}
    if (cookie) headers.Cookie = cookie
    if (data !== undefined) { headers.Origin = opts.origin ?? 'https://test.invalid'; headers['CF-Connecting-IP']='192.0.2.1'; headers['Content-Type']='application/json' }
    const req = new Request('https://test.invalid/api/party-pilot/'+path,{method:data===undefined?'GET':'POST',headers,body:data===undefined?undefined:JSON.stringify(data)})
    return onPilotRequest(req,opts.env ?? env,path.split('?')[0].split('/'),opts.now ?? now)
  }
  async function login(person) {
    const r = await request('session',{key:secrets[person]})
    assert.equal(r.status,200)
    assert.match(r.headers.get('set-cookie'),/Secure; HttpOnly; SameSite=Strict/)
    return r.headers.get('set-cookie').split(';')[0]
  }
  return { db, request, login, sqlite, env }
}

test('disabled by default, session required, cross-site writes refused, expired sessions revoked', async t => {
  const f=fixture(t)
  assert.equal((await f.request('catalog/igra-test',undefined,undefined,{env:{}})).status,404)
  assert.equal((await f.request('day')).status,401)
  assert.equal((await f.request('session',{key:secrets.owner},undefined,{origin:'https://else.invalid'})).status,403)
  const auth=await f.login('owner')
  assert.equal((await f.request('day',undefined,auth,{now:now+8*60*60_000})).status,401)
  assert.equal((await f.request('logout',{},auth)).status,200)
  assert.equal((await f.request('day',undefined,auth)).status,401)
})

test('owner phone booking uses server price and never records payment; catalog respects cleanup', async t => {
  const f=fixture(t), owner=await f.login('owner')
  const r=await f.request('offline',{...initial,paymentState:'settled',totalCents:1},owner)
  assert.equal(r.status,201)
  const saved=await r.json()
  assert.equal(saved.totalCents,14500)
  assert.equal(saved.depositCents,3000)
  assert.equal(saved.paymentState,'unpaid')
  assert.equal(saved.state,'confirmed')
  assert.equal((await f.request('offline',{...initial,slotId:'ap2'},owner)).status,409)
  const catalog=await (await f.request('catalog/igra-test')).json()
  assert.equal(catalog.slots.length,0)
  assert.equal(JSON.stringify(catalog).includes('parent@example.test'),false)
  const other=await (await f.request('catalog/drugi-test')).json()
  assert.equal(other.slots.length,1)
  assert.equal((await f.request('hold/igra-test',initial)).status,401)
})

test('simultaneous overlapping holds have one winner; expired holds do not block the room', async t => {
  const f=fixture(t), venue={id:'v1'}
  const results=await Promise.all([makeBooking(f.db,venue,initial,now,false),makeBooking(f.db,venue,{...initial,slotId:'ap2'},now,false)])
  assert.deepEqual(results.map(x=>x.status).sort(),[201,409])
  const next=await makeBooking(f.db,venue,{...initial,slotId:'ap2'},now+15*60_000,false)
  assert.equal(next.status,201)
  const data=await next.json()
  assert.equal(data.state,'held')
  assert.equal(data.paymentState,'unpaid')
})

test('assignment and prep are venue-scoped; staff do not see money or contacts', async t => {
  const f=fixture(t), owner=await f.login('owner'), staff=await f.login('staff'), outside=await f.login('outside')
  assert.equal((await f.request('offline',initial,staff)).status,403)
  assert.equal((await f.request('offline',{...initial,addonIds:['foreign']},owner)).status,409)
  const item=await (await f.request('offline',initial,owner)).json()
  assert.equal((await f.request('prep/'+item.id,{prepared:true},staff)).status,404)
  assert.equal((await f.request('assign/'+item.id,{id:'staff'},outside)).status,409)
  assert.equal((await f.request('assign/'+item.id,{id:'outside'},owner)).status,409)
  assert.equal((await f.request('assign/'+item.id,{id:'staff'},owner)).status,200)
  assert.equal((await f.request('prep/'+item.id,{prepared:true},staff)).status,200)
  const a=await (await f.request('day',undefined,staff)).json()
  assert.equal(a.bookings.length,1)
  assert.equal(a.bookings[0].prepared,1)
  assert.equal('guardian_email' in a.bookings[0],false)
  assert.equal('total_cents' in a.bookings[0],false)
  assert.equal((await (await f.request('day',undefined,outside)).json()).bookings.length,0)
  assert.equal((await f.request('day?date=2027-02-31',undefined,owner)).status,400)
})

test('schedule uses Zagreb local date, including late summer bookings', async t => {
  const f=fixture(t), owner=await f.login('owner')
  const x=Date.parse('2027-07-07T21:15:00Z') // 23:15 in Zagreb
  f.sqlite.prepare('INSERT INTO pilot_slots VALUES (?,?,?,?,?,?,?,1)').run('late','v1','Soba B',x,x+120*60000,x+140*60000,20)
  assert.equal((await f.request('offline',{...initial,slotId:'late'},owner)).status,201)
  const day=await (await f.request('day?date=2027-07-07',undefined,owner)).json()
  assert.equal(day.bookings.length,1)
  const other=await (await f.request('day?date=2027-07-08',undefined,owner)).json()
  assert.equal(other.bookings.length,0)
})

test('staff cannot be assigned to simultaneous events in two rooms', async t => {
  const f=fixture(t), owner=await f.login('owner')
  f.sqlite.prepare('INSERT INTO pilot_slots VALUES (?,?,?,?,?,?,?,1)').run('overlap','v1','Soba B',starts,finish,finish,20)
  const first=await (await f.request('offline',initial,owner)).json()
  const second=await (await f.request('offline',{...initial,slotId:'overlap'},owner)).json()
  assert.equal((await f.request('assign/'+first.id,{id:'staff'},owner)).status,200)
  assert.equal((await f.request('assign/'+second.id,{id:'staff'},owner)).status,409)
})

function testBilling(f, options = {}) {
  let status='pending', paidAt=now, latest=null
  const env = {...f.env,PARTY_PILOT_CHECKOUT:'test',PARTY_PILOT_CHECKOUT_ORIGIN:'https://test.invalid',
    PARTY_PILOT_RATE_LIMIT:{limit:async()=>({success:!options.rateDenied})},
    PARTY_PILOT_BILLING:{async fetch(url, req) {
      const input=JSON.parse(req.body)
      if (url.endsWith('/checkout')) {
        if (options.unavailable) return new Response(null,{status:503})
        latest=input
        return Response.json({...input,checkoutRef:'checkout-test',url:options.url ?? 'https://checkout.stripe.com/c/pay/cs_test_example'})
      }
      assert.equal(input.checkoutRef,'checkout-test')
      return Response.json({...latest,checkoutRef:input.checkoutRef,status,paymentRef:'pi_test_paid',paidAt,
        ...(options.amountMismatch ? { amountCents: 1 } : {})})
    }},
  }
  return {env,setStatus(value, at = now) { status=value; paidAt=at }}
}

test('sandbox checkout waits for trusted evidence, confirms once and does not trust browser values', async t => {
  const f=fixture(t), b=testBilling(f)
  assert.equal((await f.request('checkout/igra-test',initial)).status,404)
  const r=await f.request('checkout/igra-test',{...initial,totalCents:1,paymentState:'settled'},undefined,{env:b.env})
  assert.equal(r.status,201)
  const {receipt}=await r.json()
  assert.equal((await (await f.request('receipt',{receipt,status:'paid'},undefined,{env:b.env})).json()).status,'pending')
  b.setStatus('paid')
  const results=await Promise.all([f.request('receipt',{receipt},undefined,{env:b.env}),f.request('receipt',{receipt},undefined,{env:b.env})])
  for (const result of results) assert.equal((await result.json()).status,'confirmed')
  const saved=f.sqlite.prepare('SELECT payment_state,deposit_cents,payment_ref FROM pilot_bookings').get()
  assert.equal(saved.payment_state,'settled')
  assert.equal(saved.deposit_cents,3000)
  assert.equal(saved.payment_ref,'pi_test_paid')
})

test('failed sandbox payment and checkout errors free a room; unsafe redirects and rate limit rejected', async t => {
  const f=fixture(t), b=testBilling(f)
  const denied=testBilling(f,{rateDenied:true})
  assert.equal((await f.request('checkout/igra-test',initial,undefined,{env:denied.env})).status,429)
  const unavailable=testBilling(f,{unavailable:true})
  assert.equal((await f.request('checkout/igra-test',initial,undefined,{env:unavailable.env})).status,502)
  const badRedirect=testBilling(f,{url:'https://other.invalid/c/pay/cs_test_example'})
  assert.equal((await f.request('checkout/igra-test',initial,undefined,{env:badRedirect.env})).status,502)
  const r=await f.request('checkout/igra-test',initial,undefined,{env:b.env})
  assert.equal(r.status,201)
  b.setStatus('failed')
  const {receipt}=await r.json()
  assert.equal((await (await f.request('receipt',{receipt},undefined,{env:b.env})).json()).status,'failed')
  const owner=await f.login('owner')
  assert.equal((await f.request('offline',initial,owner)).status,201)
})

test('unverified or late deposit cannot take a room away from the next family', async t => {
  const f=fixture(t), b=testBilling(f)
  const r=await f.request('checkout/igra-test',initial,undefined,{env:b.env})
  const {receipt,holdUntil}=await r.json()
  const owner=await f.login('owner')
  assert.equal((await f.request('offline',initial,owner,{now:holdUntil+1})).status,201)
  b.setStatus('paid',holdUntil+1)
  assert.equal((await (await f.request('receipt',{receipt},undefined,{env:b.env,now:holdUntil+2})).json()).status,'review')
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_bookings WHERE state='confirmed'").get().n,1)
  assert.equal(f.sqlite.prepare('SELECT reason FROM pilot_payment_reviews').get().reason,'late_or_invalid_payment')
})

test('wrong amount never settles a test payment', async t => {
  const f=fixture(t), b=testBilling(f,{amountMismatch:true})
  const r=await f.request('checkout/igra-test',initial,undefined,{env:b.env})
  const {receipt}=await r.json()
  b.setStatus('paid')
  assert.equal((await (await f.request('receipt',{receipt},undefined,{env:b.env})).json()).status,'review')
  assert.equal(f.sqlite.prepare('SELECT state FROM pilot_bookings').get().state,'held')
})

test('verified existing account grants only pre-provisioned membership', async t => {
  const f=fixture(t)
  f.sqlite.exec("UPDATE pilot_members SET email='worker@example.test' WHERE id='staff'")
  const env={...f.env,PARTY_PILOT_CODE_LOGIN:'false',PARTY_PILOT_ACCOUNTS:'true',PARTY_PILOT_IDENTITY:{async fetch(request){
    assert.equal(request.url,'https://api.vidimose.hr/api/auth/me')
    assert.equal(request.redirect,'manual')
    const email=request.headers.get('Authorization').endsWith('g') ? 'worker@example.test' : 'unlisted@example.test'
    return Response.json({email})
  }}}
  assert.equal((await f.request('session',{key:secrets.staff},undefined,{env})).status,401)
  assert.equal((await f.request('session',{accountToken:'unknown-test-token-x'},undefined,{env})).status,401)
  const r=await f.request('session',{accountToken:'verified-valid-token-g',role:'owner',email:'external@example.test'},undefined,{env})
  assert.equal(r.status,200)
  const cookie=r.headers.get('set-cookie').split(';')[0]
  assert.equal((await (await f.request('day',undefined,cookie,{env})).json()).member.role,'staff')
})

test('only booking guardian can sync matching invitation counts; staff see totals without guest identities', async t => {
  const f=fixture(t), b=testBilling(f)
  let time='15:00 - 17:00', count=2
  b.env.PARTY_PILOT_IDENTITY={async fetch(req) {
    const url=req.url
    if(url.endsWith('/auth/me')) return Response.json({email:req.headers.get('Authorization').endsWith('-good')?'parent@example.test':'other@example.test'})
    if(url.endsWith('/my/invitations')) return Response.json({invitations:[
      {id:'inv-test',date:'2027-01-02',time,location:'Igra Test, Testna 1'},
    ]})
    if(url.endsWith('/inv-test/host-summary')) return Response.json({invitationId:'inv-test',attendingCount:count,responseCount:4,guestNames:['do not store']})
    return new Response(null,{status:404})
  }}
  const start=await f.request('checkout/igra-test',initial,undefined,{env:b.env})
  const {receipt}=await start.json()
  b.setStatus('paid')
  assert.equal((await (await f.request('receipt',{receipt},undefined,{env:b.env})).json()).status,'confirmed')
  const sync=(accountToken,invitationId='inv-test')=>f.request('receipt/rsvp',{receipt,accountToken,invitationId,attendingCount:999},undefined,{env:b.env})
  assert.equal((await sync('valid-token-wrong')).status,403)
  assert.equal((await sync('valid-token-good','inv-other')).status,409)
  time='16:00 - 18:00'
  assert.equal((await sync('valid-token-good')).status,409)
  time='15:00 - 17:00'
  assert.equal((await (await sync('valid-token-good')).json()).attendingCount,2)
  count=4
  assert.equal((await (await sync('valid-token-good')).json()).attendingCount,4)
  const owner=await f.login('owner'), staff=await f.login('staff')
  const day=await (await f.request('day',undefined,owner)).json()
  assert.equal(await (await f.request('assign/'+day.bookings[0].id,{id:'staff'},owner)).status,200)
  const dayStaff=await (await f.request('day',undefined,staff)).json()
  assert.equal(dayStaff.bookings[0].attending_count,4)
  assert.equal(dayStaff.bookings[0].response_count,4)
  assert(!JSON.stringify(dayStaff).includes('guestNames'))
})

test('private owner settings create packages and Zagreb slots without publishing a catalog', async t => {
  const f=fixture(t), owner=await f.login('owner'), staff=await f.login('staff'), other=await f.login('outside')
  const env={...f.env,PARTY_PILOT_PUBLIC_CATALOG:'false'}
  assert.equal((await f.request('catalog/igra-test',undefined,undefined,{env})).status,404)
  assert.equal((await f.request('owner/catalog',undefined,staff,{env})).status,403)
  const pkg={name:'Novi paket',duration:90,guests:10,baseCents:10000,extraCents:250,depositCents:2000}
  const slot={room:'Soba C',date:'2027-07-07',clock:'15:10',duration:90,cleanup:30,capacity:18}
  assert.equal((await f.request('owner/package',pkg,owner,{env})).status,201)
  assert.equal((await f.request('owner/slot',slot,owner,{env})).status,201)
  assert.equal((await f.request('owner/slot',{...slot,room:'soba c'},owner,{env})).status,409)
  assert.equal((await f.request('owner/slot',{...slot,date:'2027-10-31',clock:'02:10'},owner,{env})).status,400)
  const catalog=await (await f.request('owner/catalog',undefined,owner,{env})).json()
  assert.equal(catalog.slots.find(x=>x.room==='Soba C').starts_at,Date.parse('2027-07-07T13:10:00Z'))
  assert.equal(catalog.packages.find(x=>x.name==='Novi paket').base_cents,10000)
  const outside=await (await f.request('owner/catalog',undefined,other,{env})).json()
  assert(!outside.slots.some(x=>x.room==='Soba C'))
})

test('owner can edit venue, add staff safely and revoke existing staff sign-ins', async t => {
  const f=fixture(t), owner=await f.login('owner'), staff=await f.login('staff'), outside=await f.login('outside')
  assert.equal((await f.request('owner/profile',{name:'My Venue',address:'Nova 2'},staff)).status,403)
  assert.equal((await f.request('owner/profile',{name:'My Venue',address:'Nova 2'},owner)).status,200)
  assert.equal((await f.request('owner/staff',{name:'New Host',email:'host@example.test',role:'owner'},owner)).status,201)
  assert.equal(f.sqlite.prepare("SELECT role FROM pilot_members WHERE email='host@example.test'").get().role,'staff')
  assert.equal((await f.request('owner/staff/staff',{active:false},outside)).status,404)
  assert.equal((await f.request('owner/staff/staff',{active:false},owner)).status,200)
  assert.equal((await f.request('day',undefined,staff)).status,401)
  assert.equal((await f.request('owner/staff/staff',{active:true},owner)).status,200)
  assert.equal((await f.request('day',undefined,staff)).status,401)
  const catalog=await (await f.request('owner/catalog',undefined,owner)).json()
  assert.equal(catalog.venue.address,'Nova 2')
})
