import express, { type RequestHandler } from 'express'
import { INGEST_LIMITS as MAX } from '@harness-dashboard/shared'

export const signInBody = express.json({ limit: '16kb' })

const empty = new WeakSet<object>()
const parseIngestBody = express.json({
  limit: MAX.bytes,
  verify: (req, _res, body) => void (body.length === 0 && empty.add(req)),
})

/** The parser turns an empty body into {}, which would pass as "nothing to send": here it stays missing. */
export const ingestBody: RequestHandler = (req, res, next) => {
  parseIngestBody(req, res, (error?: unknown) => {
    if (!error && empty.has(req)) req.body = undefined
    next(error)
  })
}
