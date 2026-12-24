import { describe, expect, it, vi } from 'vitest'
import type { Claims } from '../../src/services/google'
import { createLogin } from '../../src/services/session'

// Everything here is invented.
const CLIENT = 'invented.apps.googleusercontent.com'
const EMAIL = 'ana.pruebas@example.com'
const NOW = Date.parse('2026-05-01T10:00:00Z')
const WEEK_MS = 7 * 24 * 3600 * 1000

const good: Claims = { iss: 'https://accounts.google.com', aud: CLIENT, exp: NOW / 1000 + 600, email: EMAIL, email_verified: true }

const login = ({ claims = good, now = NOW, allowedEmail = EMAIL } = {}) =>
  createLogin({ clientId: CLIENT, allowedEmail, secret: 'invented-session-secret-'.repeat(2), verify: async () => claims, now: () => now })

async function sessionOf(service = login()) {
  const result = await service.signIn('credential')
  if (!('session' in result)) throw new Error(result.rejected)
  return result.session
}

describe('session service', () => {
  it('accepts the session it signed', async () => {
    expect(login().signedIn(await sessionOf())).toBe(true)
    expect(login().signedIn(null)).toBe(false)
  })

  it('rejects an altered signature or content', async () => {
    const [data, signature] = (await sessionOf()).split('.') as [string, string]
    const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)
    const forged = Buffer.from(JSON.stringify({ email: EMAIL, exp: NOW / 1000 + 60 })).toString('base64url')
    for (const value of [`${data}.${flipped}`, `${forged}.${signature}`, data, `${data}.${signature}.x`]) {
      expect(login().signedIn(value)).toBe(false)
    }
  })

  it('expires after seven days', async () => {
    const session = await sessionOf()
    expect(login({ now: NOW + WEEK_MS - 1000 }).signedIn(session)).toBe(true)
    expect(login({ now: NOW + WEEK_MS }).signedIn(session)).toBe(false)
  })

  it('closes the sessions of a previous allowed address', async () => {
    expect(login({ allowedEmail: 'lucia.pruebas@example.com' }).signedIn(await sessionOf())).toBe(false)
  })

  it.each<[string, Partial<Claims>]>([
    ['issuer', { iss: 'https://example.com' }],
    ['audience', { aud: 'other' }],
    ['expiry', { exp: NOW / 1000 }],
    ['missing expiry', { exp: undefined }],
    ['unverified address', { email_verified: false }],
    ['missing address', { email: undefined }],
  ])('rejects Google claims with a wrong %s', async (_name, wrong) => {
    expect(await login({ claims: { ...good, ...wrong } }).signIn('credential')).toEqual({ rejected: 'unauthorized' })
  })

  it('names another account that tried', async () => {
    const claims = { ...good, email: 'Lucia.Pruebas@example.com' }
    expect(await login({ claims }).signIn('credential')).toEqual({ rejected: 'forbidden-account', email: 'Lucia.Pruebas@example.com' })
  })

  it('does not ask Google about something that is not a token', async () => {
    const verify = vi.fn(async () => good)
    const service = createLogin({ clientId: CLIENT, allowedEmail: EMAIL, secret: 'a'.repeat(32), verify })
    for (const credential of [undefined, '', 1, {}]) expect(await service.signIn(credential)).toEqual({ rejected: 'unauthorized' })
    expect(verify).not.toHaveBeenCalled()
  })
})
