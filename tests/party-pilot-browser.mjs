import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve, extname, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from '@playwright/test'
import { onRequest } from '../functions/api/party-pilot/[[path]].js'

const sqlite = new DatabaseSync(':memory:')
sqlite.exec(readFileSync('functions/pilot/001-pilot.sql','utf8'))
sqlite.exec(readFileSync('functions/pilot/003-member-email.sql','utf8'))
sqlite.exec(readFileSync('functions/pilot/004-rsvp-snapshot.sql','utf8'))
const today = Date.now()
const start = new Date(today+14*86_400_000)
start.setUTCHours(14,0,0,0)
const firstDate=start.toISOString().slice(0,10)
const secondDate=new Date(start.getTime()+86_400_000).toISOString().slice(0,10)
const asClock=(date)=>new Intl.DateTimeFormat('hr-HR',{timeZone:'Europe/Zagreb',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date)
const t0=asClock(start)
const t1=asClock(start.getTime()+120*60_000)
const access = { owner:'a'.repeat(64), staff:'b'.repeat(64) }
const digest = x => createHash('sha256').update(x).digest('hex')
sqlite.exec("INSERT INTO pilot_venues VALUES ('v1','igra-test','Igra Test','Testna 1',1)")
sqlite.prepare('INSERT INTO pilot_members(id,venue_id,name,role,access_hash) VALUES (?,?,?,?,?)').run('owner','v1','Vlasnik','owner',digest(access.owner))
sqlite.prepare('INSERT INTO pilot_members(id,venue_id,name,role,access_hash) VALUES (?,?,?,?,?)').run('staff','v1','Animator Test','staff',digest(access.staff))
sqlite.exec("UPDATE pilot_members SET email='test-owner@example.test' WHERE id='owner'")
sqlite.exec("INSERT INTO pilot_packages VALUES ('p1','v1','Paket A',120,12000,8,500,3000,1)")
sqlite.exec("INSERT INTO pilot_addons VALUES ('dec','v1','Dekoracija',1500,1)")
sqlite.prepare('INSERT INTO pilot_slots VALUES (?,?,?,?,?,?,?,1)').run('slot1','v1','Soba A',start.getTime(),start.getTime()+120*60_000,start.getTime()+150*60_000,20)
const db = { prepare(sql) { return { bind(...args) { const stmt=sqlite.prepare(sql); return {
  first:async()=>stmt.get(...args) ?? null, all:async()=>({results:stmt.all(...args)}), run:async()=>({meta:stmt.run(...args)}),
} } } } }
const root=resolve('dist')
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'}
const http=createServer(async (req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost:'+http.address().port)
    if(url.pathname.startsWith('/api/party-pilot/')){
      const chunks=[]
      for await (const chunk of req) chunks.push(chunk)
      const accountCase = req.headers['x-vidimose-test-existing-account'] === '1'
      const env={PARTY_PILOT_DB:db,PARTY_PILOT_ENABLED:'true',
        PARTY_PILOT_CODE_LOGIN:accountCase?'false':'true', PARTY_PILOT_ACCOUNTS:accountCase?'true':'false',
        PARTY_PILOT_IDENTITY:{fetch:async r=>{
          assert.equal(r.url,'https://api.vidimose.hr/api/auth/me')
          const valid=r.headers.get('Authorization')==='Bearer fixture-browser-owner-valid'
          return valid ? Response.json({ email:'test-owner@example.test' }) : Response.json({}, {status:401})
        }},
      }
      const result=await onRequest({request:new Request(url,{method:req.method,headers:req.headers,
        body:chunks.length?Buffer.concat(chunks):undefined}), env,
        params:{path:url.pathname.slice('/api/party-pilot/'.length).split('/')}})
      res.writeHead(result.status,Object.fromEntries(result.headers))
      res.end(Buffer.from(await result.arrayBuffer()))
      return
    }
    if(url.pathname.startsWith('/api/')) { res.writeHead(404).end('{}');return }
    const p=extname(url.pathname)?resolve(root,'.'+decodeURIComponent(url.pathname)):resolve(root,'index.html')
    if(!p.startsWith(root+sep)){res.writeHead(403).end();return}
    const content=readFileSync(p)
    res.writeHead(200,{'Content-Type':mime[extname(p)]||'application/octet-stream'}).end(content)
  } catch { res.writeHead(404).end() }
})
await new Promise(r=>http.listen(0,r))
let browser
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH||undefined,args:['--no-sandbox']})
  const base='http://localhost:'+http.address().port
  const login=async (page,role)=>{
    await page.goto(base+'/partner/radni-dan')
    await page.getByLabel('Pristupni kod').fill(access[role])
    await page.getByRole('button',{name:'Prijavi se'}).click()
    await page.getByLabel('Datum rasporeda').waitFor()
  }
  const owner=await browser.newPage({locale:'hr-HR',viewport:{width:390,height:720}})
  await owner.route(url=>url.origin!==base,route=>route.abort())
  await login(owner,'owner')
  await owner.getByRole('button',{name:'Paketi i termini'}).click()
  await owner.getByRole('button',{name:'Dodaj paket'}).click()
  await owner.getByLabel('Naziv paketa').fill('Drugi paket')
  await owner.getByLabel('Cijena paketa (€)',{exact:true}).fill('120')
  await owner.getByRole('button',{name:'Spremi paket'}).click()
  await owner.getByText('Paket je spremljen.').waitFor()
  await owner.getByRole('button',{name:'Dodaj slobodan termin'}).click()
  await owner.getByLabel('Naziv sobe').fill('Soba B')
  await owner.getByLabel('Datum termina').fill(secondDate)
  await owner.getByLabel('Početak termina').fill('16:00')
  await owner.getByRole('button',{name:'Spremi termin'}).click()
  await owner.getByText('Termin je spremljen.').waitFor()
  await owner.getByRole('button',{name:'Telefonska rezervacija'}).click()
  await owner.getByLabel('Paket',{exact:true}).selectOption('p1')
  await owner.getByLabel('Termin',{exact:true}).selectOption('slot1')
  await owner.getByLabel('Ime roditelja').fill('Test roditelj')
  await owner.getByLabel('E-mail roditelja').fill('parent@example.test')
  await owner.getByLabel('Ime slavljenika').fill('Test Slavljenik')
  await owner.getByLabel('Dekoracija').check()
  await owner.getByRole('button',{name:'Potvrdi termin'}).click()
  await owner.getByRole('heading',{name:'Test Slavljenik · Paket A'}).waitFor()
  await owner.getByText('Uplata nije evidentirana',{exact:false}).waitFor()
  await owner.getByLabel('Zadužena osoba za Test Slavljenik').selectOption('staff')
  await owner.getByText('Zaduženje spremljeno.').waitFor()
  const invitationUrl=new URL(await owner.getByRole('link',{name:'Otvori skicu pozivnice'}).getAttribute('href'),base)
  assert.equal(invitationUrl.searchParams.get('datum'),firstDate)
  assert.equal(invitationUrl.searchParams.get('adresa'),'Testna 1')
  assert.equal(invitationUrl.searchParams.get('od'),t0)
  assert.equal(invitationUrl.searchParams.get('do'),t1)
  assert(!invitationUrl.href.includes('Slavljenik'))
  for (const width of [320,390,1280]) {
    await owner.setViewportSize({width,height:720})
    assert(await owner.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),'No horizontal overflow at '+width)
    if (process.env.PILOT_SCREENSHOTS) await owner.screenshot({path:process.env.PILOT_SCREENSHOTS+'/pilot-'+width+'.png',fullPage:true})
  }
  await owner.getByRole('link',{name:'Otvori skicu pozivnice'}).click()
  await owner.getByRole('heading',{name:'Napravi pozivnicu'}).waitFor()
  await owner.getByRole('button',{name:new RegExp('Datum i vrijeme.*'+t0+'.*'+t1)}).waitFor()
  await owner.getByRole('button',{name:/Lokacija.*Igra Test.*Testna 1/}).waitFor()
  const staff=await browser.newPage({locale:'hr-HR',viewport:{width:360,height:720}})
  await staff.route(url=>url.origin!==base,route=>route.abort())
  await login(staff,'staff')
  await staff.getByLabel('Datum rasporeda').fill(firstDate)
  assert.equal(await staff.getByRole('button',{name:'Paketi i termini'}).count(),0)
  await staff.getByRole('heading',{name:'Test Slavljenik · Paket A'}).waitFor()
  assert.equal(await staff.getByText('parent@example.test',{exact:false}).count(),0)
  assert.equal(await staff.getByRole('link',{name:'Otvori skicu pozivnice'}).count(),0)
  await staff.getByRole('button',{name:'Označi kao spremno'}).click()
  await staff.getByRole('button',{name:'Spremno',pressed:true}).waitFor()
  await staff.getByRole('button',{name:'Odjava'}).click()
  await staff.getByRole('heading',{name:'Prijava za tim'}).waitFor()
  for (const token of ['fixture-browser-owner-valid','fixture-browser-owner-expired']) {
    const account=await browser.newPage({locale:'hr-HR',viewport:{width:390,height:720},
      extraHTTPHeaders:{'x-vidimose-test-existing-account':'1'}})
    await account.route(url=>url.origin!==base,route=>route.abort())
    await account.addInitScript(token=>localStorage.setItem('vidimose-session',JSON.stringify({
      token,email:'test-owner@example.test',displayName:'Test user',
    })),token)
    await account.goto(base+'/partner/radni-dan')
    await account.getByRole('button',{name:'Nastavi VidimoSe računom'}).click()
    if (token.endsWith('valid')) {
      await account.getByRole('button',{name:'Paketi i termini'}).waitFor()
    } else {
      await account.getByRole('alert').getByText('Prijava je istekla.',{exact:false}).waitFor()
      await account.getByLabel('E-mail radnog računa').waitFor()
      await account.getByRole('button',{name:'Pošalji kod za prijavu'}).waitFor()
    }
    await account.close()
  }
  console.log('PASS: real browser + pilot handler + SQLite; owner booking, staff permissions and preparation, invitation handoff, 320/390/1280 widths')
} finally {
  await browser?.close()
  await new Promise(r=>http.close(r))
  sqlite.close()
}
