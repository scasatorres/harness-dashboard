import type { RequestHandler } from 'express'
import { SESSION_SECONDS, type Login } from '../../services/session'
import { sessionCookie, setSessionCookie } from '../cookies'

/** Tells the web page that there is nothing to sign in to. */
export const localSession: RequestHandler = (_req, res) => {
  res.json({ mode: 'local' })
}

export function sessionController(login: Login) {
  return {
    state: (req, res) => {
      res.json({ mode: 'cloud', clientId: login.clientId, signedIn: login.signedIn(sessionCookie(req)) })
    },
    signIn: async (req, res) => {
      const result = await login.signIn(req.body?.credential)
      if ('rejected' in result) {
        if (result.rejected === 'unauthorized') res.status(401).json({ error: result.rejected })
        else res.status(403).json({ error: result.rejected, email: result.email })
        return
      }
      setSessionCookie(res, result.session, SESSION_SECONDS)
      res.json({ ok: true })
    },
    signOut: (_req, res) => {
      setSessionCookie(res, '', 0)
      res.json({ ok: true })
    },
  } satisfies Record<string, RequestHandler>
}

export type SessionController = ReturnType<typeof sessionController>
