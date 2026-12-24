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
