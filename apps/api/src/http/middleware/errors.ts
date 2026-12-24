import type { ErrorRequestHandler, RequestHandler } from 'express'

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'not-found' })
}

export const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  // Rejected request bodies: their content is not logged.
  if (error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ error: 'bad-request' })
    return
  }
  console.error(error)
  res.status(500).json({ error: 'internal' })
}
