import { onPilotRequest } from '../../pilot/router.mjs'

export async function onRequest({ request, env, params }) {
  // Pages supplies an array for a catch-all. String(array) would join segments
  // with commas and silently break nested owner and booking actions.
  const path = params.path ?? []
  const segments = (Array.isArray(path) ? path : path.split('/')).filter(Boolean)
  return onPilotRequest(request, env, segments)
}
