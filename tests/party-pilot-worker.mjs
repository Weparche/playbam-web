import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const { Miniflare, createFetchMock } = await import(process.env.PILOT_MINIFLARE_MODULE
  ? pathToFileURL(process.env.PILOT_MINIFLARE_MODULE).href : 'miniflare')

// No credentials or real network calls. Mock only the origin; do not mock
// global fetch or the worker runtime's Request constructor.
const fetchMock = createFetchMock()
fetchMock.disableNetConnect()
const origin = fetchMock.get('https://api.vidimose.hr')
const bearer = token => ({ authorization: 'Bearer ' + token })
origin.intercept({ path: '/api/auth/me', method: 'GET', headers: bearer('fixture-valid-owner-session') })
  .reply(200, { email: 'test-owner@example.test' })
origin.intercept({ path: '/api/auth/me', method: 'GET', headers: bearer('fixture-expired-owner-session') })
  .reply(401, { error: 'Invalid or expired session' })
origin.intercept({ path: '/api/auth/me', method: 'GET', headers: bearer('fixture-redirect-owner-session') })
  .reply(302, '', { headers: { Location: 'https://other.invalid/token-must-not-be-forwarded' } })

const files = ['router', 'checkout', 'rsvp', 'identity']
const mf = new Miniflare({
  modules: [
    { type: 'ESModule', path: 'main.mjs', contents:
      `import { onPilotRequest } from './router.mjs'; export default { fetch(request,env) {
        return onPilotRequest(request,env,new URL(request.url).pathname.split('/').filter(Boolean))
      } }` },
    ...await Promise.all(files.map(async name => ({ type: 'ESModule', path: name + '.mjs',
      contents: await readFile(new URL('../functions/pilot/' + name + '.mjs', import.meta.url), 'utf8') }))),
  ],
  compatibilityDate: '2024-09-23',
  fetchMock,
  d1Databases: { PARTY_PILOT_DB: 'vidimose-auth-test' },
  bindings: { PARTY_PILOT_ENABLED: 'true', PARTY_PILOT_ACCOUNTS: 'true' },
  host: '127.0.0.1',
})
try {
  const db = await mf.getD1Database('PARTY_PILOT_DB')
  for (const migration of ['001-pilot', '002-payment-bridge', '003-member-email', '004-rsvp-snapshot']) {
    const source = (await readFile(new URL('../functions/pilot/' + migration + '.sql', import.meta.url), 'utf8'))
      .split('\n').filter(line => !line.startsWith('--')).join(' ').replace('RAISE(IGNORE);','RAISE(IGNORE)__TRIGGER_SEMI__')
    for (const sql of source.split(';').map(s => s.trim()).filter(Boolean)) {
      await db.prepare(sql.replace('__TRIGGER_SEMI__',';')).run()
    }
  }
  await db.prepare("INSERT INTO pilot_venues VALUES ('fixture-venue','fixture','Testna igraonica','Testna 1',1)").run()
  await db.prepare(`INSERT INTO pilot_members(id,venue_id,name,role,access_hash,email)
    VALUES ('fixture-owner','fixture-venue','Test','owner','fixture-disabled-code','test-owner@example.test')`).run()
  const exchange = token => mf.dispatchFetch('https://localhost/session', {
    method: 'POST', headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountToken: token }),
  })
  const expired = await exchange('fixture-expired-owner-session')
  assert.equal(expired.status, 401, await expired.clone().text())
  assert.equal(expired.headers.get('Set-Cookie'), null)
  const redirect = await exchange('fixture-redirect-owner-session')
  assert.equal(redirect.status, 502)
  assert.equal(redirect.headers.get('Set-Cookie'), null)
  const authenticated = await exchange('fixture-valid-owner-session')
  assert.equal(authenticated.status, 200, await authenticated.clone().text())
  const session = authenticated.headers.get('Set-Cookie')
  assert.match(session, /Secure; HttpOnly; SameSite=Strict/)
  const day = await mf.dispatchFetch('https://localhost/day', { headers: { Cookie: session.split(';')[0] } })
  assert.equal(day.status, 200, await day.clone().text())
  assert.equal((await day.json()).member.role, 'owner')
  fetchMock.assertNoPendingInterceptors()
  console.log('PASS: Workerd global identity fetch, redirect refusal, expired token 401, verified fixture owner opens protected D1 board.')
} finally {
  await mf.dispose()
  await fetchMock.close()
}
