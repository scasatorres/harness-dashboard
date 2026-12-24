import type { RequestHandler } from 'express'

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
