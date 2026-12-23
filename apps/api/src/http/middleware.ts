import type { ErrorRequestHandler, RequestHandler } from 'express'

export const denyAll: RequestHandler = (_req, res) => {
  res.status(401).json({ error: 'unauthorized' })
}

export const setHeaders =
  (headers: Record<string, string>): RequestHandler =>
  (_req, res, next) => {
    res.set(headers)
    next()
  }

export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store')
  next()
}

/** Only answer requests addressed to this machine, against DNS rebinding. */
export const localHostOnly: RequestHandler = (req, res, next) => {
  const port = req.socket.localPort
  if (req.headers.host !== `127.0.0.1:${port}` && req.headers.host !== `localhost:${port}`) {
    res.status(403).json({ error: 'forbidden-host' })
    return
  }
  res.setHeader('X-Content-Type-Options', 'nosniff')
  next()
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
