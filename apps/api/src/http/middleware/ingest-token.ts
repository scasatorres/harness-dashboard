import { createHash, timingSafeEqual } from 'node:crypto'
import type { RequestHandler } from 'express'
import { MIN_TOKEN_LENGTH } from '@harness-dashboard/shared'

const digest = (s: string) => createHash('sha256').update(s).digest()

export function requireIngestToken(token: string): RequestHandler {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`The ingest token needs ${MIN_TOKEN_LENGTH} characters or more.`)
  const expected = digest(`Bearer ${token}`)
  return (req, res, next) => {
    // Digests have the same length, so the comparison takes constant time.
    if (timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) return next()
    res.status(401).json({ error: 'unauthorized' })
  }
}
