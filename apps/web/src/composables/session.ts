import { computed, reactive } from 'vue'
import { ApiError, getJson, onUnauthorized } from '../lib/api'
import { DEFAULT_FILTERS, filters } from './filters'

/** `local` is the panel of this machine, where there is nothing to sign in to. */
export type SessionStatus = 'checking' | 'local' | 'signed-in' | 'signed-out' | 'unreachable'

type SessionResponse = { mode: 'local' } | { mode: 'cloud'; clientId: string; signedIn: boolean }

export const session = reactive({
  status: 'checking' as SessionStatus,
  /** Set only on the deployed copy. */
  clientId: '',
  /** Why the access screen is shown. */
  reason: null as 'expired' | 'closed' | null,
})

export const isCloud = computed(() => session.clientId !== '')

/** The screens are removed with their data; the chosen project is data too, also in the address. */
function signedOut(reason: NonNullable<typeof session.reason>): void {
  Object.assign(filters, DEFAULT_FILTERS)
  session.reason = reason
  session.status = 'signed-out'
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]']

export async function checkSession(): Promise<void> {
  try {
    const answer = await getJson<SessionResponse>('/api/session')
    if (answer.mode === 'local') session.status = 'local'
    else {
      session.clientId = answer.clientId
      // Not `signedOut`: a link opened without a session keeps its filters until sign-in.
      session.status = answer.signedIn ? 'signed-in' : 'signed-out'
    }
  } catch {
    // On this machine the screens explain it themselves, as they always have.
    session.status = LOOPBACK.includes(window.location.hostname) ? 'local' : 'unreachable'
  }
}

onUnauthorized(() => {
  if (session.status === 'signed-in') signedOut('expired')
  else if (session.status === 'local') void checkSession()
})

const send = (method: 'POST' | 'DELETE', body?: object) =>
  fetch('/api/session', {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'harness-dashboard' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })

export type SignInResult = { status: 'ok' | 'failed' | 'offline' } | { status: 'account'; email: string }

export async function signIn(credential: string): Promise<SignInResult> {
  let response: Response
  try {
    response = await send('POST', { credential })
  } catch {
    return { status: 'offline' }
  }
  if (response.ok) {
    session.reason = null
    session.status = 'signed-in'
    return { status: 'ok' }
  }
  if (response.status === 403) {
    const answer = (await response.json().catch(() => null)) as { email?: string } | null
    if (answer?.email) return { status: 'account', email: answer.email }
  }
  return { status: 'failed' }
}

/** Throws if the session is still open. */
export async function signOut(): Promise<void> {
  const response = await send('DELETE')
  if (!response.ok) throw new ApiError(response.status)
  signedOut('closed')
}
