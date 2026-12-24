import type { RequestHandler } from 'express'

/**
 * Another site cannot add this header without a CORS preflight, which is never
 * granted; the browser's own account of where the request comes from must agree.
 */
export const sameOrigin: RequestHandler = (req, res, next) => {
  const site = req.headers['sec-fetch-site']
  if (req.headers['x-requested-with'] === 'harness-dashboard' && (site === undefined || site === 'same-origin')) return next()
  res.status(403).json({ error: 'forbidden-origin' })
}
