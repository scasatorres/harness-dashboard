// The app as one Vercel Function: scripts/vercel-build.mjs bundles this file.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createCloudApp } from './cloud'

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown

// One app per instance, built on the first request.
let ready: Promise<Handler> | null = null

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  let app: Handler
  try {
    ready ??= createCloudApp(process.env).then(({ app }) => app as Handler)
    app = await ready
  } catch (error) {
    // The next request tries again, such as after the database wakes up.
    ready = null
    console.error('No se puede arrancar:', (error as Error).message)
    res.writeHead(500, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end('{"error":"internal"}')
    return
  }
  app(req, res)
}
