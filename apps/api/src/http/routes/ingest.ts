import type { Express, RequestHandler } from 'express'
import { ingestBody } from '../middleware/body'
import { requireIngestToken } from '../middleware/ingest-token'

export function ingestRoutes(app: Express, token: string, controller: RequestHandler) {
  // The token goes first: nothing of the body is read for a stranger.
  app.post('/api/ingest', requireIngestToken(token), ingestBody, controller)
}
