import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../../src/http/app'
import type { Claims } from '../../src/services/google'
import { SESSION_SECONDS, createLogin } from '../../src/services/session'
import type { Database } from '../../src/data/db'
import { pgStore } from '../../src/data/pg-store'
import { fileStore } from '../../src/data/file-store'
import { testDatabase } from '../support/cloud-fixtures'
import { closeServers, EMAIL, listen as serve, testLogin } from '../support/app'

// Everything here is invented; no request leaves this machine.
const CLIENT = 'invented.apps.googleusercontent.com'
const NOW = Date.parse('2026-05-01T10:00:00Z')

const claims = (extra: Partial<Claims> = {}): Claims => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT,
  exp: NOW / 1000 + 600,
  email: EMAIL,
  email_verified: true,
  ...extra,
})

let db: Database
let web: string
let time = NOW
const PAGE = '<!doctype html><script>var a = 1</script>'

beforeAll(async () => {
  db = await testDatabase()
  web = await mkdtemp(join(tmpdir(), 'hd-web-'))
  await writeFile(join(web, 'index.html'), PAGE)
}, 60_000)
afterAll(async () => {
  closeServers()
  await db.end()
  await rm(web, { recursive: true, force: true })
})

const listen = async (app: ReturnType<typeof createApp>) => (await serve(app)).url

/** The fake verifier takes the token as the name of the claims to return. */
function cloud(tokens: Record<string, Claims> = { good: claims() }, allowedEmail = EMAIL) {
  const store = pgStore(db)
  const login = testLogin({
    clientId: CLIENT,
    allowedEmail,
    now: () => time,
    verify: async (token, clientId) => {
      expect(clientId).toBe(CLIENT)
      if (!tokens[token]) throw new Error('Invalid token signature: secret-part')
      return tokens[token]
    },
  })
  return listen(createApp({ store, cloud: { store, ingestToken: 'x'.repeat(40), login }, vaultDir: null, mandatorySkills: [], webDir: web }))
}

const own = { 'x-requested-with': 'harness-dashboard', 'content-type': 'application/json' }
const signIn = (url: string, credential: unknown, headers: Record<string, string> = own) =>
  fetch(`${url}/api/session`, { method: 'POST', headers, body: JSON.stringify({ credential }) })
const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0]!
const read = async (url: string, cookie?: string) =>
  (await fetch(`${url}/api/overview`, { headers: cookie ? { cookie } : {} })).status

describe('google sign-in', () => {
  it('opens the reads to the allowed account with a protected cookie', async () => {
    time = NOW
    const url = await cloud()
    expect(await (await fetch(`${url}/api/session`)).json()).toEqual({ mode: 'cloud', clientId: CLIENT, signedIn: false })
    expect(await read(url)).toBe(401)
    const response = await signIn(url, 'good')
    expect(response.status).toBe(200)
    const set = response.headers.get('set-cookie')!
    for (const part of ['__Host-hd_session=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', `Max-Age=${7 * 24 * 3600}`]) {
      expect(set).toContain(part)
    }
    const cookie = cookieOf(response)
    expect(await read(url, `other=1; ${cookie}`)).toBe(200)
    expect(await (await fetch(`${url}/api/session`, { headers: { cookie } })).json()).toMatchObject({ signedIn: true })
  })

  it('compares the address without regard to capitals', async () => {
    const url = await cloud({ good: claims({ email: 'Ana.Pruebas@Example.com' }) }, ' ANA.pruebas@example.com ')
    expect((await signIn(url, 'good')).status).toBe(200)
  })

  it('names the rejected account, never the allowed one', async () => {
    const url = await cloud({ other: claims({ email: 'lucia@example.com' }) })
    const response = await signIn(url, 'other')
    expect(response.status).toBe(403)
    expect(await response.text()).toBe('{"error":"forbidden-account","email":"lucia@example.com"}')
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it.each([
    ['another audience', { aud: 'someone-else' }],
    ['another issuer', { iss: 'https://evil.example.com' }],
    ['an expired token', { exp: NOW / 1000 - 1 }],
    ['no expiry', { exp: undefined }],
    ['an unverified address', { email_verified: false }],
    ['no address', { email: undefined }],
  ])('refuses %s', async (_name, extra) => {
    time = NOW
    const url = await cloud({ bad: claims(extra as Partial<Claims>) })
    const response = await signIn(url, 'bad')
    expect(response.status).toBe(401)
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('refuses what the verifier does not accept, and no credential', async () => {
    const url = await cloud()
    for (const credential of ['forged', '', 7, undefined]) expect((await signIn(url, credential)).status).toBe(401)
  })

  it('refuses a session that was altered, has expired or belongs to a previous address', async () => {
    time = NOW
    const url = await cloud()
    const cookie = cookieOf(await signIn(url, 'good'))
    const [name, value] = cookie.split('=') as [string, string]
    const [data, signature] = value.split('.') as [string, string]
    const forged = Buffer.from(JSON.stringify({ email: EMAIL, exp: NOW / 1000 + 10 * SESSION_SECONDS })).toString('base64url')
    for (const bad of [`${forged}.${signature}`, `${data}.${signature.slice(1)}x`, data, `${data}.${signature}.x`, '']) {
      expect(await read(url, `${name}=${bad}`), bad).toBe(401)
    }
    expect(await read(await cloud({}, 'other@example.com'), cookie)).toBe(401)
    time = NOW + SESSION_SECONDS * 1000 + 1000
    expect(await read(url, cookie)).toBe(401)
  })

  it('only changes the session for requests of its own page', async () => {
    time = NOW
    const url = await cloud()
    const foreign: Record<string, string>[] = [
      { 'content-type': 'application/json' },
      { 'content-type': 'text/plain' },
      { ...own, 'sec-fetch-site': 'cross-site' },
      { ...own, 'sec-fetch-site': 'same-site' },
    ]
    for (const headers of foreign) {
      expect((await signIn(url, 'good', headers)).status).toBe(403)
      expect((await fetch(`${url}/api/session`, { method: 'DELETE', headers })).status).toBe(403)
    }
    expect((await signIn(url, 'good', { ...own, 'sec-fetch-site': 'same-origin' })).status).toBe(200)
    const out = await fetch(`${url}/api/session`, { method: 'DELETE', headers: own })
    expect(out.status).toBe(200)
    expect(out.headers.get('set-cookie')).toMatch(/^__Host-hd_session=; .*Max-Age=0/)
  })

  it('does not start with a missing setting or a short secret', () => {
    const good = { clientId: CLIENT, allowedEmail: EMAIL, secret: 'a'.repeat(32), verify: async () => undefined }
    expect(() => createLogin(good)).not.toThrow()
    expect(() => createLogin({ ...good, clientId: '' })).toThrow('GOOGLE_CLIENT_ID')
    expect(() => createLogin({ ...good, allowedEmail: '  ' })).toThrow('ALLOWED_EMAIL')
    expect(() => createLogin({ ...good, secret: 'a'.repeat(31) })).toThrow('32')
  })
})

describe('headers of the deployed app', () => {
  it('allow only its own content, its inline script and the Google button', async () => {
    const response = await fetch(await cloud())
    const csp = response.headers.get('content-security-policy')!
    const hash = createHash('sha256').update('var a = 1').digest('base64')
    expect(csp).toContain(`script-src 'self' https://accounts.google.com/gsi/client 'sha256-${hash}';`)
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin-allow-popups')
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })
})

describe('local panel', () => {
  it('has nothing to sign in to', async () => {
    const url = await listen(createApp({ store: fileStore(join(web, 'none')), vaultDir: null, mandatorySkills: [] }))
    const response = await fetch(`${url}/api/session`)
    expect(await response.json()).toEqual({ mode: 'local' })
    expect(response.headers.get('content-security-policy')).toBeNull()
    expect((await signIn(url, 'good')).status).toBe(404)
  })
})

describe('what the routes of the deployed app answer besides their data', () => {
  it('lists the methods of /api/session for OPTIONS, without granting a preflight', async () => {
    time = NOW
    const response = await fetch(`${await cloud()}/api/session`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example.com', 'access-control-request-method': 'POST' },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('allow')).toBe('DELETE, GET, HEAD, POST')
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(await response.text()).toBe('DELETE, GET, HEAD, POST')
  })

  it('answers OPTIONS of a read route with 404, not with its methods', async () => {
    time = NOW
    const url = await cloud()
    const cookie = cookieOf(await signIn(url, 'good'))
    const response = await fetch(`${url}/api/meta`, { method: 'OPTIONS', headers: { cookie } })
    expect(response.status).toBe(404)
    expect(response.headers.get('allow')).toBeNull()
    expect(await response.json()).toEqual({ error: 'not-found' })
  })

  it('checks the origin of a sign-in before reading its body', async () => {
    const response = await fetch(`${await cloud()}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{broken',
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'forbidden-origin' })
  })

  it('refuses a broken sign-in body, and one over 16 kB', async () => {
    const url = await cloud()
    const send = (body: string) => fetch(`${url}/api/session`, { method: 'POST', headers: own, body })
    for (const [body, status] of [['{broken', 400], [JSON.stringify({ credential: 'x'.repeat(16 * 1024) }), 413]] as const) {
      const response = await send(body)
      expect(response.status).toBe(status)
      expect(await response.json()).toEqual({ error: 'bad-request' })
    }
  })
})
