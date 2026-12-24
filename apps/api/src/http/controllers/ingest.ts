import type { RequestHandler } from 'express'
import type { Ingest } from '../../services/ingest'

export const ingestController =
  (ingest: Ingest): RequestHandler =>
  async (req, res) => {
    const result = await ingest(req.body)
    if ('invalid' in result) {
      res.status(400).json({ error: 'invalid-payload', at: result.invalid })
      return
    }
    res.json(result)
  }
