import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { Claims, TokenVerifier } from './google'

export const MIN_SECRET_LENGTH = 32
export const SESSION_SECONDS = 7 * 24 * 3600
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com']

export interface LoginOptions {
  clientId: string
  allowedEmail: string
  secret: string
  verify: TokenVerifier
  now?: () => number
}

/** The signed value of a new session, or why there is none. */
export type SignIn =
  | { session: string }
  | { rejected: 'unauthorized' }
  | { rejected: 'forbidden-account'; email: string }

export interface Login {
  /** Public: the page needs it to show Google's button. */
  clientId: string
  /** Whether a session value is genuine, current and of the allowed user. */
  signedIn(session: string | null): boolean
  /** Starts a session from a Google ID token. */
  signIn(credential: unknown): Promise<SignIn>
}

const same = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

export function createLogin({ clientId, allowedEmail, secret, verify, now = Date.now }: LoginOptions): Login {
  if (!clientId) throw new Error('GOOGLE_CLIENT_ID is missing.')
  const allowed = allowedEmail.trim().toLowerCase()
  if (!allowed) throw new Error('ALLOWED_EMAIL is missing.')
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`HARNESS_DASHBOARD_SESSION_SECRET needs ${MIN_SECRET_LENGTH} characters or more.`)
  }
  const sign = (data: string) => createHmac('sha256', secret).update(data).digest('base64url')
  const seconds = () => Math.floor(now() / 1000)

  return {
    clientId,
    /** Nothing is kept on the server: the session says who and until when, signed. */
    signedIn(session) {
      const [data, signature, ...rest] = session?.split('.') ?? []
      if (!data || !signature || rest.length > 0 || !same(signature, sign(data))) return false
      try {
        const { email, exp } = JSON.parse(Buffer.from(data, 'base64url').toString()) as { email: string; exp: number }
        // A change of the allowed address closes the sessions of the previous one.
        return exp > seconds() && exp <= seconds() + SESSION_SECONDS && same(email, allowed)
      } catch {
        return false
      }
    },
    async signIn(credential) {
      let claims: Claims | undefined
      try {
        if (typeof credential === 'string' && credential) claims = await verify(credential, clientId)
      } catch (error) {
        // Only the reason: the rest of the message may hold the token or the address.
        console.warn('Token de Google rechazado:', String((error as Error).message).split(':')[0])
      }
      const valid =
        !!claims &&
        ISSUERS.includes(claims.iss ?? '') &&
        claims.aud === clientId &&
        typeof claims.exp === 'number' &&
        claims.exp > seconds() &&
        claims.email_verified === true &&
        !!claims.email
      if (!valid) return { rejected: 'unauthorized' }
      const email = claims!.email!.toLowerCase()
      // The address that tried, never the allowed one.
      if (!same(email, allowed)) return { rejected: 'forbidden-account', email: claims!.email! }
      const data = Buffer.from(JSON.stringify({ email, exp: seconds() + SESSION_SECONDS })).toString('base64url')
      return { session: `${data}.${sign(data)}` }
    },
  }
}
