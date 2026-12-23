import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import express, { Router, type Request, type RequestHandler, type Response } from 'express'
import { OAuth2Client } from 'google-auth-library'

/** What this app reads of a Google ID token. */
export interface Claims {
  iss?: string
  aud?: string | string[]
  /** Seconds since the epoch. */
  exp?: number
  email?: string
  email_verified?: boolean
}

/** Checks the signature of an ID token and returns its claims; throws if it is not valid. */
export type TokenVerifier = (idToken: string, clientId: string) => Promise<Claims | undefined>

export const googleVerifier: TokenVerifier = (() => {
  const client = new OAuth2Client()
  return async (idToken: string, clientId: string) =>
    (await client.verifyIdToken({ idToken, audience: clientId })).getPayload()
})()

export const MIN_SECRET_LENGTH = 32
export const SESSION_SECONDS = 7 * 24 * 3600
const COOKIE = '__Host-hd_session'
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com']

export interface LoginOptions {
  clientId: string
  allowedEmail: string
  secret: string
  verify: TokenVerifier
  now?: () => number
}

export interface Login {
  /** `/session`: who is in, sign in with a Google token, and sign out. */
  routes: Router
  /** Lets the allowed user through, and answers 401 to anyone else. */
  authenticate: RequestHandler
}

const same = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())

function cookieOf(req: Request): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=')
    if (name === COOKIE) return value.join('=')
  }
  return null
}

const setCookie = (res: Response, value: string, maxAge: number) =>
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`)

/**
 * Another site cannot add this header without a CORS preflight, which is never
 * granted; the browser's own account of where the request comes from must agree.
 */
const sameOrigin: RequestHandler = (req, res, next) => {
  const site = req.headers['sec-fetch-site']
  if (req.headers['x-requested-with'] === 'harness-dashboard' && (site === undefined || site === 'same-origin')) return next()
  res.status(403).json({ error: 'forbidden-origin' })
}

export function createLogin({ clientId, allowedEmail, secret, verify, now = Date.now }: LoginOptions): Login {
  if (!clientId) throw new Error('GOOGLE_CLIENT_ID is missing.')
  const allowed = allowedEmail.trim().toLowerCase()
  if (!allowed) throw new Error('ALLOWED_EMAIL is missing.')
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`HARNESS_DASHBOARD_SESSION_SECRET needs ${MIN_SECRET_LENGTH} characters or more.`)
  }
  const sign = (data: string) => createHmac('sha256', secret).update(data).digest('base64url')
  const seconds = () => Math.floor(now() / 1000)

  /** Nothing is kept on the server: the cookie says who and until when, signed. */
  function signedIn(req: Request): boolean {
    const [data, signature, ...rest] = cookieOf(req)?.split('.') ?? []
    if (!data || !signature || rest.length > 0 || !same(signature, sign(data))) return false
    try {
      const { email, exp } = JSON.parse(Buffer.from(data, 'base64url').toString()) as { email: string; exp: number }
      // A change of the allowed address closes the sessions of the previous one.
      return exp > seconds() && exp <= seconds() + SESSION_SECONDS && same(email, allowed)
    } catch {
      return false
    }
  }

  const authenticate: RequestHandler = (req, res, next) => {
    if (signedIn(req)) return next()
    res.status(401).json({ error: 'unauthorized' })
  }

  const routes = Router()
  routes.get('/session', (req, res) => {
    res.json({ mode: 'cloud', clientId, signedIn: signedIn(req) })
  })
  routes.post('/session', sameOrigin, express.json({ limit: '16kb' }), async (req, res) => {
    const credential: unknown = req.body?.credential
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
    if (!valid) {
      res.status(401).json({ error: 'unauthorized' })
      return
    }
    const email = claims!.email!.toLowerCase()
    if (!same(email, allowed)) {
      // The address that tried, never the allowed one.
      res.status(403).json({ error: 'forbidden-account', email: claims!.email })
      return
    }
    const data = Buffer.from(JSON.stringify({ email, exp: seconds() + SESSION_SECONDS })).toString('base64url')
    setCookie(res, `${data}.${sign(data)}`, SESSION_SECONDS)
    res.json({ ok: true })
  })
  routes.delete('/session', sameOrigin, (_req, res) => {
    setCookie(res, '', 0)
    res.json({ ok: true })
  })
  return { routes, authenticate }
}
