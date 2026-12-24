const IDENTITY_ORIGIN = 'https://api.vidimose.hr'

// The Pages runtime requires an unbound global fetch invocation. Service
// bindings, by contrast, must keep their receiver. Never forward a bearer
// token on an origin redirect.
export function fetchPilotIdentity(env, path, token) {
  const request = new Request(IDENTITY_ORIGIN + path, {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    redirect: 'manual',
  })
  if (env.PARTY_PILOT_IDENTITY) return env.PARTY_PILOT_IDENTITY.fetch(request)
  return fetch(request)
}
