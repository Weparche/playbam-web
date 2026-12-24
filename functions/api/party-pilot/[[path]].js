import { onPilotRequest } from '../../pilot/router.mjs'

export async function onRequest({ request, env, params }) {
  const segments = String(params.path ?? '').split('/').filter(Boolean)
  return onPilotRequest(request, env, segments)
}
