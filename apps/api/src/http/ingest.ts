import { createHash, timingSafeEqual } from 'node:crypto'
import express, { type RequestHandler } from 'express'
import { INGEST_LIMITS as MAX, MIN_TOKEN_LENGTH } from '@harness-dashboard/shared'
import type { CloudStore } from '../data/store'
import { parseIngest } from '../services/ingest-payload'

const digest = (s: string) => createHash('sha256').update(s).digest()

export function ingestRoute(store: CloudStore, token: string): RequestHandler[] {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`The ingest token needs ${MIN_TOKEN_LENGTH} characters or more.`)
  const expected = digest(`Bearer ${token}`)
  const empty = new WeakSet<object>()
  return [
    // Before reading the body: nothing is parsed for a stranger.
    (req, res, next) => {
      // Digests have the same length, so the comparison takes constant time.
      if (timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) return next()
      res.status(401).json({ error: 'unauthorized' })
    },
    // The parser turns an empty body into {}, which would pass as "nothing to send".
    express.json({ limit: MAX.bytes, verify: (req, _res, body) => void (body.length === 0 && empty.add(req)) }),
    async (req, res) => {
      if (empty.has(req)) {
        res.status(400).json({ error: 'invalid-payload', at: 'body' })
        return
      }
      const parsed = parseIngest(req.body)
      if ('invalid' in parsed) {
        res.status(400).json({ error: 'invalid-payload', at: parsed.invalid })
        return
      }
      await store.ingest(parsed.payload)
      res.json({ ok: true })
    },
  ]
}
