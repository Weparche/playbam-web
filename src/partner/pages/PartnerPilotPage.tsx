import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { getMyInvitations, sendOtp, verifyOtp } from '../../lib/invitationApi'
import '../styles/pilot.css'

type Member = { name: string; venue: string; slug: string; address: string; role: 'owner' | 'staff' }
type Booking = {
  id: string; package_name: string; celebrant: string; guest_count: number; prepared: number;
  assigned_member: string | null; room: string; starts_at: number; ends_at: number; addons_json: string;
  guardian_name?: string; guardian_email?: string; total_cents?: number;
  deposit_cents?: number; payment_state?: string; attending_count: number | null; response_count: number | null; synced_at: number | null;
}
type Day = { member: Member; date: string; nextDate: string | null; bookings: Booking[]; team: { id: string; name: string; active: number }[] }
type Slot = { id: string; room: string; starts_at: number; ends_at: number; capacity: number }
type Package = { id: string; name: string; duration_min: number; base_cents: number; included_guests: number; extra_guest_cents: number }
type Addon = { id: string; name: string; cents: number }
type Catalog = { venue: { name: string; address: string }; packages: Package[]; slots: Slot[]; addons: Addon[]; testCheckout?: boolean }

const time = new Intl.DateTimeFormat('hr-HR', { timeZone: 'Europe/Zagreb', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const slotDay = new Intl.DateTimeFormat('hr-HR', { timeZone: 'Europe/Zagreb', weekday: 'short', day: 'numeric', month: 'numeric' })
const eur = new Intl.NumberFormat('hr-HR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 })
const money = (c: number) => eur.format(c / 100)
const api = '/api/party-pilot/'
class PilotError extends Error {
  code: number
  constructor(code: number, message: string) { super(message); this.code = code }
}
async function request<T>(path: string, value?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(api + path, value
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), signal, cache: 'no-store' }
    : { signal, cache: 'no-store' })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data) throw new PilotError(res.status, data?.error || 'Radna ploča trenutačno nije dostupna.')
  return data as T
}
function errorText(err: unknown) { return err instanceof PilotError ? err.message : 'Ne mogu dohvatiti podatke. Pokušaj ponovno.' }
function extras(raw: string): Addon[] {
  try { const value: unknown = JSON.parse(raw); return Array.isArray(value) ? value : [] } catch { return [] }
}

const RECEIPT_KEY = 'vidimose:party-test-receipt'
function BookingForm({ slug, save, close, online = false }: { slug: string; save?: (day: string) => void; close?: () => void; online?: boolean }) {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState('')
  const [pkgId, setPkgId] = useState('')
  const [slotId, setSlotId] = useState('')
  const [guestCount, setGuestCount] = useState(8)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const reload = useCallback((signal?: AbortSignal) => {
    request<Catalog>(online ? 'catalog/' + encodeURIComponent(slug) : 'owner/catalog', undefined, signal).then(setCatalog, err => {
      if (!signal?.aborted) setError(errorText(err))
    })
  }, [slug,online])
  useEffect(() => { const c = new AbortController(); reload(c.signal); return () => c.abort() }, [reload])
  const pkg = catalog?.packages.find(x => x.id === pkgId)
  const slots = catalog?.slots.filter(x => pkg && x.ends_at - x.starts_at === pkg.duration_min * 60_000 && x.capacity >= guestCount)
  const estimated = pkg && pkg.base_cents + Math.max(0, guestCount - pkg.included_guests) * pkg.extra_guest_cents +
    (catalog?.addons.filter(x => selected.includes(x.id)).reduce((acc, x) => acc + x.cents, 0) ?? 0)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fd = new FormData(event.currentTarget)
    setBusy(true); setError('')
    try {
      const result = await request<{ url?: string; receipt?: string }>(online ? 'checkout/' + encodeURIComponent(slug) : 'offline', {
        slotId, packageId: pkgId, guestCount, addonIds: selected,
        guardianName: fd.get('guardian'), guardianEmail: fd.get('email'), celebrant: fd.get('celebrant'),
      })
      if (online) {
        if (!result.url || !result.receipt) throw new Error('Checkout unavailable')
        sessionStorage.setItem(RECEIPT_KEY, result.receipt)
        window.location.assign(result.url)
      } else {
        const match = slots?.find(s => s.id === slotId)
        const day = match ? zagrebDay(match.starts_at) : ''
        save?.(day)
      }
    } catch (err) {
      setError(errorText(err))
      if (err instanceof PilotError && err.code === 409) { setSlotId(''); reload() }
    } finally { setBusy(false) }
  }
  if (online && catalog && !catalog.testCheckout) return <p className="pp-panel">Online testna rezervacija za ovu igraonicu nije uključena.</p>
  return <section className="pp-panel" aria-labelledby="pp-phone">
    <h2 id="pp-phone">{online ? catalog?.venue.name ?? 'Odaberi termin' : 'Telefonska rezervacija'}</h2>
    <p>{online ? 'Testna rezervacija. Ne koristi stvarne podatke ni karticu. Termin je potvrđen tek nakon provjere uplate.' : 'Potvrđuje termin u kalendaru. Uplata se ne evidentira ovim obrascem.'}</p>
    {!catalog && !error && <p role="status">Učitavam pakete i termine…</p>}
    {error && <p className="pp-error" role="alert">{error}</p>}
    {catalog && <form className="pp-fields" onSubmit={submit}>
      <label>Paket<select aria-label="Paket" value={pkgId} onChange={e => { setPkgId(e.target.value); setSlotId('') }} required>
        <option value="">Odaberi paket</option>
        {catalog.packages.map(x => <option key={x.id} value={x.id}>{x.name} · {money(x.base_cents)}</option>)}
      </select></label>
      <label>Broj djece<input type="number" min="1" max="200" value={guestCount} required onChange={e => { setGuestCount(e.target.valueAsNumber || 0); setSlotId('') }} /></label>
      <label className="pp-wide">Termin<select aria-label="Termin" value={slotId} onChange={e => setSlotId(e.target.value)} required disabled={!pkg || !slots?.length}>
        <option value="">{pkg && !slots?.length ? 'Nema slobodnih termina za ovaj paket i broj djece' : 'Odaberi slobodan termin'}</option>
        {slots?.map(s => <option key={s.id} value={s.id}>{slotDay.format(s.starts_at)} · {time.format(s.starts_at)} · {s.room}</option>)}
      </select></label>
      <label>Ime roditelja<input name="guardian" maxLength={100} required /></label>
      <label>E-mail roditelja<input name="email" type="email" maxLength={160} required /></label>
      <label>Ime slavljenika<input name="celebrant" maxLength={45} required /></label>
      {catalog.addons.length > 0 && <fieldset className="pp-wide pp-extras"><legend>Dodaci</legend>
        {catalog.addons.map(x => <label key={x.id}>
          <input type="checkbox" checked={selected.includes(x.id)} onChange={e => setSelected(e.target.checked ? [...selected, x.id] : selected.filter(id => id !== x.id))} />
          {x.name} · {money(x.cents)}
        </label>)}
      </fieldset>}
      <div className="pp-actions pp-wide">
        {estimated !== undefined && <strong>Procjena: {money(estimated)}</strong>}
        <button type="submit" className="pp-primary" disabled={busy || !slotId}>{busy ? 'Spremam…' : online ? 'Nastavi na testnu uplatu' : 'Potvrdi termin'}</button>
        {close && <button type="button" onClick={close}>Zatvori</button>}
      </div>
    </form>}
    {!catalog && close && <button type="button" onClick={close}>Zatvori</button>}
  </section>
}

function zagrebDay(value: number) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zagreb', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value)
  const get = (type: string) => parts.find(part => part.type === type)?.value
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function PartyTestBookingPage() {
  const { slug = '' } = useParams()
  return <main className="pp-shell"><div className="pp-content">
    <div className="pp-hero"><p className="pp-kicker">VidimoSe za igraonice · test</p><h1>Rezerviraj rođendan</h1></div>
    <BookingForm slug={slug} online />
  </div></main>
}

type Receipt = { status: 'pending' | 'confirmed' | 'failed' | 'expired' | 'review'; venue?: string; address?: string; startsAt?: number; endsAt?: number }
const receiptLabels = {
  pending:'Uplata još nije potvrđena.',
  confirmed:'Termin je potvrđen.',
  failed:'Uplata nije uspjela. Termin nije potvrđen.',
  expired:'Vrijeme za rezervaciju je isteklo. Termin nije potvrđen.',
  review:'Rezervacija čeka ručnu provjeru. Nemoj ponoviti uplatu.',
}
function ReceiptRsvp({ startsAt, endsAt, venue, address }: { startsAt: number; endsAt: number; venue: string; address: string }) {
  const { session } = useAuth()
  const [message,setMessage] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [id,setId] = useState('')
  const [invites,setInvites] = useState<{id:string;title:string}[] | null>(null)
  if (!session) return <p>Za povezivanje pozivnice i potvrda dolaska prijavi se istim e-mailom koji si koristio za rezervaciju.</p>
  async function find() {
    setBusy(true);setError('');setMessage('')
    try {
      const result=await getMyInvitations()
      const compact=(x:string)=>x.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase()
      const same=result.invitations.filter(i=>i.date===zagrebDay(startsAt) && compact(i.location)===compact([venue,address].filter(Boolean).join(', ')) &&
        i.time.includes(time.format(startsAt)) && i.time.includes(time.format(endsAt)))
      setInvites(same.map(i=>({id:i.id,title:i.title})))
    } catch (err) { setError(errorText(err)) } finally {setBusy(false)}
  }
  async function sync(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!session?.token || !id) return
    setBusy(true);setError('');setMessage('')
    try {
      const result=await request<{attendingCount:number}>('receipt/rsvp',{receipt:sessionStorage.getItem(RECEIPT_KEY),accountToken:session.token,invitationId:id})
      setMessage(`U raspored je preneseno potvrda dolaska: ${result.attendingCount}.`)
    } catch (err) {setError(errorText(err))} finally {setBusy(false)}
  }
  return <section className="pp-panel" aria-label="Poveži potvrde dolaska">
    <h2>Potvrde dolaska</h2><p>U raspored šalješ samo ukupan broj potvrda, ne imena gostiju.</p>
    {!invites && <button type="button" onClick={() => void find()} disabled={busy}>Pronađi objavljenu pozivnicu</button>}
    {invites?.length === 0 && <p>Nema podudarne pozivnice. Nakon objave vrati se ovdje i osvježi popis.</p>}
    {invites && <button type="button" onClick={() => void find()} disabled={busy}>Osvježi popis</button>}
    {!!invites?.length && <form className="pp-fields" onSubmit={sync}>
      <label>Pozivnica<select value={id} onChange={e=>setId(e.target.value)} required>
        <option value="">Odaberi pozivnicu</option>{invites.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}
      </select></label><button type="submit" className="pp-primary" disabled={busy||!id}>Prenesi potvrde u raspored</button>
    </form>}
    {message && <p role="status">{message}</p>}
    {error && <p className="pp-error" role="alert">{error}</p>}
  </section>
}

export function PartyTestReceiptPage() {
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const check = useCallback(async () => {
    setBusy(true); setError('')
    try {
      const proof = sessionStorage.getItem(RECEIPT_KEY)
      if (!proof) { setError('Otvori potvrdu u pregledniku u kojem si započeo rezervaciju.'); return }
      setReceipt(await request<Receipt>('receipt', { receipt: proof }))
    } catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  },[])
  const ran = useRef(false)
  useEffect(() => { if (!ran.current) { ran.current = true; void check() } },[check])
  const start = receipt?.startsAt
  const finish = receipt?.endsAt
  const link = receipt?.status === 'confirmed' && !!start && !!finish ? '/kreiraj-pozivnicu?' + new URLSearchParams({
    igraonica: receipt.venue ?? '', adresa: receipt.address ?? '', datum: zagrebDay(start), od: time.format(start), do: time.format(finish),
  }) : ''
  return <main className="pp-shell"><div className="pp-content">
    <div className="pp-hero"><p className="pp-kicker">VidimoSe za igraonice · test</p><h1>Potvrda rezervacije</h1></div>
    <section className="pp-panel">
      <p role="status">{busy ? 'Provjeravam uplatu…' : receipt ? receiptLabels[receipt.status] : ''}</p>
      {error && <p className="pp-error" role="alert">{error}</p>}
      {link && <Link to={link}>Otvori skicu pozivnice</Link>}
      {!link && <button disabled={busy} type="button" onClick={() => void check()}>Ponovno provjeri</button>}
    </section>
    {link && !!start && !!finish && <ReceiptRsvp startsAt={start} endsAt={finish} venue={receipt?.venue ?? ''} address={receipt?.address ?? ''} />}
  </div></main>
}

function OwnerSetup({ date, member, team, onSaved }: { date: string; member: Member; team: Day['team']; onSaved: (text: string) => void }) {
  const [form,setForm] = useState<'package'|'slot'|'profile'|'staff'|null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [summary,setSummary] = useState<Catalog | null>(null)
  const refresh = useCallback((signal?: AbortSignal) => {
    request<Catalog>('owner/catalog',undefined,signal).then(setSummary, err=>{
      if(!signal?.aborted) setError(errorText(err))
    })
  },[])
  useEffect(()=>{
    const c=new AbortController();refresh(c.signal)
    return ()=>c.abort()
  },[refresh])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(!form || busy) return
    const fd=new FormData(event.currentTarget)
    const int=(k:string)=>Number(fd.get(k))
    const cents=(k:string)=>Math.round(Number(fd.get(k))*100)
    const values=form==='package' ? {name:fd.get('name'),duration:int('duration'),guests:int('guests'),baseCents:cents('base'),extraCents:cents('extra'),depositCents:cents('deposit')}
      : form==='slot' ? {room:fd.get('room'),date:fd.get('date'),clock:fd.get('clock'),duration:int('duration'),cleanup:int('cleanup'),capacity:int('capacity')}
      : form==='profile' ? {name:fd.get('name'),address:fd.get('address')} : {name:fd.get('name'),email:fd.get('email')}
    setBusy(true);setError('')
    try {
      await request('owner/'+form,values)
      onSaved(form==='package'?'Paket je spremljen.':form==='slot'?'Termin je spremljen.':form==='profile'?'Podaci igraonice su spremljeni.':'Zaposlenik je dodan. Poruka nije poslana.')
      setForm(null);refresh()
    } catch(err){setError(errorText(err))} finally {setBusy(false)}
  }
  async function access(id: string, active: boolean) {
    setBusy(true);setError('')
    try { await request('owner/staff/'+id,{active}); onSaved(active?'Pristup je uključen.':'Pristup je uklonjen.') }
    catch (err) {setError(errorText(err))} finally {setBusy(false)}
  }
  return <section className="pp-panel pp-setup" aria-labelledby="pp-setup">
    <h2 id="pp-setup">Pripremi igraonicu</h2>
    <p>{summary ? `Paketi: ${summary.packages.length} · budući slobodni termini: ${summary.slots.length}` : 'Učitavam pakete i termine…'}</p>
    <p className="pp-help">Dodani termini koriste se samo u ovoj konzoli. Javne rezervacije i naplata nisu uključene.</p>
    <div className="pp-actions">
      <button type="button" aria-expanded={form==='package'} disabled={busy} onClick={()=>{setForm(form==='package'?null:'package');setError('')}}>Dodaj paket</button>
      <button type="button" aria-expanded={form==='slot'} disabled={busy} onClick={()=>{setForm(form==='slot'?null:'slot');setError('')}}>Dodaj slobodan termin</button>
      <button type="button" aria-expanded={form==='profile'} disabled={busy} onClick={()=>{setForm(form==='profile'?null:'profile');setError('')}}>Naziv i adresa</button>
      <button type="button" aria-expanded={form==='staff'} disabled={busy} onClick={()=>{setForm(form==='staff'?null:'staff');setError('')}}>Pristup tima</button>
    </div>
    {error && <p className="pp-error" role="alert">{error}</p>}
    {form && <form className="pp-fields pp-setup-fields" onSubmit={submit} key={form}>
      {form==='package' ? <>
        <label>Naziv paketa<input name="name" required maxLength={80}/></label>
        <label>Uključeno djece<input type="number" name="guests" min={1} max={200} defaultValue={8} required/></label>
        <label>Cijena paketa (€)<input type="number" name="base" min={0} max={5000} step=".01" required/></label>
        <label>Cijena dodatnog djeteta (€)<input type="number" name="extra" min={0} max={500} step=".01" defaultValue={0} required/></label>
        <label>Planirani predujam (€)<input type="number" name="deposit" min={0} max={5000} step=".01" defaultValue={0} required/></label>
      </> : form==='slot' ? <>
        <label>Naziv sobe<input name="room" required maxLength={60}/></label>
        <label>Kapacitet djece<input name="capacity" type="number" min={1} max={200} defaultValue={16} required/></label>
        <label>Datum termina<input name="date" type="date" defaultValue={date} required/></label>
        <label>Početak termina<input name="clock" type="time" required/></label>
        <label>Priprema nakon proslave (min)<input name="cleanup" type="number" min={0} max={180} defaultValue={30} required/></label>
      </> : form==='profile' ? <>
        <label>Naziv igraonice<input name="name" defaultValue={member.venue} maxLength={100} required/></label>
        <label>Adresa igraonice<input name="address" defaultValue={member.address} maxLength={200} required/></label>
      </> : <>
        <p className="pp-wide pp-help">Zaposlenik se prijavljuje svojim e-mailom. Dodavanje pristupa ne šalje e-mail.</p>
        <label>Ime zaposlenika<input name="name" maxLength={80} required/></label>
        <label>E-mail zaposlenika<input type="email" name="email" maxLength={160} required/></label>
      </>}
      {(form==='package'||form==='slot') && <label>Trajanje proslave (min)<input name="duration" type="number" min={30} max={300} defaultValue={120} required/></label>}
      <div className="pp-wide"><button className="pp-primary" type="submit" disabled={busy}>{busy?'Spremam…':form==='package'?'Spremi paket':form==='slot'?'Spremi termin':form==='profile'?'Spremi igraonicu':'Dodaj zaposlenika'}</button></div>
    </form>}
    {form==='staff' && <ul className="pp-team">
      {team.map(person=><li key={person.id}><span>{person.name} · {person.active?'aktivan pristup':'bez pristupa'}</span><button type="button" disabled={busy} onClick={()=>void access(person.id,!person.active)}>{person.active?'Ukloni pristup':'Vrati pristup'}</button></li>)}
    </ul>}
  </section>
}

function moveDate(date: string, delta: number) {
  return new Date(Date.parse(date)+delta*86_400_000).toISOString().slice(0,10)
}

export default function PartnerPilotPage() {
  const { session } = useAuth()
  const [methods, setMethods] = useState<{ accounts: boolean; codes: boolean } | null>(null)
  const [pendingEmail, setPendingEmail] = useState('')
  const [useEmail, setUseEmail] = useState(false)
  const resumeAccount = !!session?.token && !useEmail && !pendingEmail
  const [data, setData] = useState<Day | null>(null)
  const [mode, setMode] = useState<'loading' | 'locked' | 'ready' | 'off' | 'error'>('loading')
  const [date, setDate] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [adding, setAdding] = useState(false)
  const [setup,setSetup] = useState(false)
  const [setupSaved,setSetupSaved] = useState('')
  const [busy, setBusy] = useState('')
  const revision = useRef(0)
  const load = useCallback(async (next?: string, signal?: AbortSignal) => {
    const current = ++revision.current
    try {
      const result = await request<Day>(next ? 'day?date=' + encodeURIComponent(next) : 'day', undefined, signal)
      if (signal?.aborted || current !== revision.current) return
      setData(result); setDate(result.date); setMode('ready')
    } catch (err) {
      if (signal?.aborted || current !== revision.current) return
      setData(null)
      if (err instanceof PilotError && err.code === 401) {
        setError(''); setMode('locked')
        request<{ accounts: boolean; codes: boolean }>('access', undefined, signal).then(setMethods, error => {
          if (!signal?.aborted) setError(errorText(error))
        })
      }
      else { setError(errorText(err)); setMode(err instanceof PilotError && err.code === 404 ? 'off' : 'error') }
    }
  }, [])
  useEffect(() => { const c = new AbortController(); void load(undefined, c.signal); return () => c.abort() }, [load])
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fd = new FormData(event.currentTarget)
    setBusy('session'); setError('')
    try { await request('session', { key: String(fd.get('key')).trim().toLowerCase() }); await load() }
    catch (err) { setError(errorText(err)) } finally { setBusy('') }
  }
  async function account(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fd = new FormData(event.currentTarget)
    setBusy('session'); setError('')
    try {
      if (resumeAccount && session) {
        await request('session', { accountToken: session.token })
        await load()
      } else if (!pendingEmail) {
        const email = String(fd.get('workEmail')).trim()
        await sendOtp(email); setPendingEmail(email)
      } else {
        const verified = await verifyOtp(pendingEmail, String(fd.get('otp')).trim())
        await request('session', { accountToken: verified.token })
        setPendingEmail(''); await load()
      }
    } catch (err) {
      if (resumeAccount && err instanceof PilotError && err.code === 401) setUseEmail(true)
      setError(err instanceof PilotError ? err.message : 'Ne mogu potvrditi prijavu. Provjeri kod i pokušaj ponovno.')
    } finally { setBusy('') }
  }
  async function mutate(path: string, value: Record<string, unknown>, message: string) {
    setBusy(path); setError(''); setNotice('')
    try {
      await request(path, value)
      if (path === 'logout') { setData(null); setMode('locked'); setAdding(false); setSetup(false); setSetupSaved('') }
      else { await load(date); setNotice(message) }
    } catch (err) { setError(errorText(err)); if (err instanceof PilotError && err.code === 401) await load() }
    finally { setBusy('') }
  }
  const owner = data?.member.role === 'owner'
  const today = zagrebDay(Date.now())
  const showDate = (next: string) => {
    if (!next || next === date) return
    setDate(next);setData(null);setMode('loading');setError('');setNotice('');setAdding(false);void load(next)
  }
  const formatHeaderDate = (iso: string) => new Intl.DateTimeFormat('hr-HR',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(iso))
  return <main className="pp-shell">
    <header className="pp-top"><Link to="/" className="pp-brand">VidimoSe<span>.</span></Link>
      {mode === 'ready' && <button disabled={!!busy} type="button" onClick={() => void mutate('logout', {}, '')}>Odjava</button>}
    </header>
    <div className="pp-content">
      <div className="pp-hero">
        <p className="pp-kicker">{data?.member.venue ?? 'VidimoSe za igraonice'} · {owner ? 'vlasnik' : data ? 'tim' : 'radna ploča'}</p>
        <h1>Raspored proslava</h1>
        {data && <p>{owner ? 'Potvrđene proslave, uplate i zaduženja na jednom mjestu.' : 'Tvoje potvrđene proslave i priprema za smjenu.'}</p>}
      </div>
      {mode === 'loading' && <p role="status">Učitavam raspored…</p>}
      {error && <p className="pp-error" role="alert">{error}</p>}
      {notice && <p className="pp-panel" role="status">{notice}</p>}
      {mode === 'error' && <button onClick={() => { setError(''); setMode('loading'); void load(date) }}>Pokušaj ponovno</button>}
      {mode === 'locked' && methods?.accounts && <form className="pp-panel pp-login" onSubmit={account}>
        <h2>Prijava za tim</h2>
        {!resumeAccount && !pendingEmail && <label>E-mail radnog računa<input name="workEmail" type="email" autoComplete="email" required /></label>}
        {pendingEmail && <label>Jednokratni kod s e-maila<input name="otp" type="text" inputMode="numeric" autoComplete="one-time-code" minLength={6} maxLength={6} pattern="[0-9]{6}" required /></label>}
        <button disabled={!!busy} className="pp-primary">{busy ? 'Pričekaj…' : resumeAccount ? 'Nastavi VidimoSe računom' : pendingEmail ? 'Potvrdi kod' : 'Pošalji kod za prijavu'}</button>
        {resumeAccount && <button type="button" disabled={!!busy} onClick={() => {setUseEmail(true);setError('')}}>Prijavi se e-mailom i novim kodom</button>}
        {pendingEmail && <button type="button" disabled={!!busy} onClick={() => {setPendingEmail('');setError('')}}>Promijeni e-mail</button>}
      </form>}
      {mode === 'locked' && !methods && <p role="status">Učitavam prijavu…</p>}
      {mode === 'locked' && methods && !methods.accounts && !methods.codes && <p className="pp-panel">Prijava za ovu radnu ploču nije uključena.</p>}
      {mode === 'locked' && methods?.codes && <form className="pp-panel pp-login" onSubmit={login}>
        <h2>Prijava za tim</h2>
        <label>Pristupni kod<input name="key" type="password" autoComplete="current-password" minLength={64} maxLength={64} required /></label>
        <button disabled={!!busy} className="pp-primary">{busy ? 'Prijavljujem…' : 'Prijavi se'}</button>
      </form>}
      {mode === 'ready' && data && <>
        <div className="pp-controls">
          <div className="pp-datenav">
            <button type="button" aria-label="Prethodni dan" disabled={!!busy} onClick={()=>showDate(moveDate(date,-1))}>‹</button>
            <label>Datum rasporeda<input type="date" value={date} disabled={!!busy} onChange={e =>showDate(e.target.value)} /></label>
            <button type="button" aria-label="Sljedeći dan" disabled={!!busy} onClick={()=>showDate(moveDate(date,1))}>›</button>
            <button type="button" disabled={!!busy||date===today} onClick={()=>showDate(today)}>Danas</button>
          </div>
          {owner && <div className="pp-actions pp-owner-actions">
            <button type="button" onClick={()=>{setSetup(v=>!v);setAdding(false)}} aria-expanded={setup}>Paketi i termini</button>
            <button type="button" className="pp-primary" aria-expanded={adding} onClick={() => {setAdding(v=>!v);setSetup(false)}}>{adding ? 'Sakrij obrazac' : '+ Telefonska rezervacija'}</button>
          </div>}
        </div>
        {owner && setup && <OwnerSetup date={date} member={data.member} team={data.team} onSaved={message=>{setSetupSaved(message);void load(date)}} />}
        {owner && !!setupSaved && setup && <p className="pp-panel" role="status">{setupSaved}</p>}
        {owner && adding && <BookingForm slug={data.member.slug} close={() => setAdding(false)} save={day => { setAdding(false); setNotice('Termin je potvrđen bez evidentirane uplate.'); void load(day || date) }} />}
        <header className="pp-dayTitle">
          <div><p className="pp-kicker">{formatHeaderDate(date)}</p><h2 className="pp-count">{data.bookings.length ? `Potvrđene proslave · ${data.bookings.length}` : 'Nema potvrđenih proslava'}</h2></div>
          {data.bookings.length > 0 && <p className="pp-ready"><strong>{data.bookings.filter(b=>!!b.prepared).length}/{data.bookings.length}</strong> spremno</p>}
        </header>
        {data.bookings.length === 0 && <div className="pp-panel pp-empty">
          <p>{owner ? 'Za ovaj datum nema rezervacija. Dodaj paket i slobodan termin za prvu telefonsku rezervaciju.' : 'Za ovaj datum nema proslava dodijeljenih tebi.'}</p>
          {data.nextDate && <button type="button" onClick={()=>showDate(data.nextDate!)}>Sljedeća proslava · {formatHeaderDate(data.nextDate)}</button>}
          {owner && !setup && !data.nextDate && <button type="button" onClick={()=>{setSetup(true);setAdding(false)}}>Otvori pakete i termine</button>}
        </div>}
        <ol className="pp-list">
          {data.bookings.map(b => {
            const start = time.format(b.starts_at), end = time.format(b.ends_at)
            const invite = new URLSearchParams({ igraonica: data.member.venue, adresa: data.member.address, datum: data.date, od: start, do: end })
            return <li className="pp-event" key={b.id}>
              <div className="pp-slot"><strong>{start}</strong><span>do {end}</span></div>
              <article className="pp-panel pp-party" aria-label={`Proslava: ${b.celebrant}`}>
                <p className="pp-kicker">{b.room} · {b.guest_count} djece</p>
                <h3>{b.celebrant} · {b.package_name}</h3>
                {b.attending_count !== null && b.synced_at !== null && <p>Potvrdilo dolazak: <strong>{b.attending_count}</strong> · {b.response_count} odgovora <small>(osvježeno {slotDay.format(b.synced_at)} u {time.format(b.synced_at)})</small></p>}
                {extras(b.addons_json).length > 0 && <p>Pripremiti: {extras(b.addons_json).map(x => x.name).join(', ')}</p>}
                {owner && <div className="pp-owner">
                  <details className="pp-contact"><summary>Kontakt roditelja</summary><p>{b.guardian_name} · {b.guardian_email}</p></details>
                  <p><strong>{money(b.total_cents ?? 0)}</strong> ukupno · {b.payment_state === 'settled' ? 'Akontacija potvrđena' : 'Uplata nije evidentirana'}</p>
                  <label>Zadužena osoba<select aria-label={`Zadužena osoba za ${b.celebrant}`} value={b.assigned_member ?? ''} disabled={!!busy} onChange={e =>
                    void mutate('assign/' + b.id, { id: e.target.value || null }, 'Zaduženje spremljeno.')}>
                    <option value="">Nije dodijeljeno</option>
                    {data.team.filter(m=>m.active||m.id===b.assigned_member).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select></label>
                </div>}
                <div className="pp-actions">
                  <button type="button" aria-pressed={!!b.prepared} disabled={!!busy} onClick={() => void mutate('prep/' + b.id, { prepared: !b.prepared }, b.prepared ? 'Priprema ponovno otvorena.' : 'Označeno kao spremno.')}>
                    {b.prepared ? 'Spremno' : 'Označi kao spremno'}
                  </button>
                  {owner && <Link to={'/kreiraj-pozivnicu?' + invite}>Otvori skicu pozivnice</Link>}
                </div>
              </article>
            </li>
          })}
        </ol>
      </>}
    </div>
  </main>
}
