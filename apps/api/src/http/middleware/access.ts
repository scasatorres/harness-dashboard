import type { RequestHandler } from 'express'
import type { Login } from '../../services/session'
import { sessionCookie } from '../cookies'

export const denyAll: RequestHandler = (_req, res) => {
  res.status(401).json({ error: 'unauthorized' })
}

/** Lets the allowed user through, and answers 401 to anyone else. */
export const requireSession =
  (login: Login): RequestHandler =>
  (req, res, next) => {
    if (login.signedIn(sessionCookie(req))) return next()
    denyAll(req, res, next)
  }
