// Starting the application, raw requests and the login, for tests and the browser test server.
import { createServer, request, type IncomingHttpHeaders, type RequestListener, type Server } from 'node:http'
import { createServer as createSocket, type AddressInfo } from 'node:net'
import type { Database } from '../../src/data/db'
import { pgStore } from '../../src/data/pg-store'
import { createApp } from '../../src/http/app'
import { createLogin } from '../../src/services/session'

// Everything here is invented.
export const TOKEN = 'invented-token-'.repeat(4)
export const SECRET = 'invented-session-secret-'.repeat(2)
export const EMAIL = 'ana.pruebas@example.com'

const servers: Server[] = []

/** Serves on a free loopback port until `closeServers`. */
export async function listen(handler: RequestListener | Server) {
  const server = typeof handler === 'function' ? createServer(handler) : handler
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  const { port } = server.address() as AddressInfo
  return { port, url: `http://127.0.0.1:${port}` }
}

export function closeServers() {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    server.close()
  }
}

/** A port nothing listens on, for a process that opens its own. */
export const freePort = () =>
  new Promise<number>((done) => {
    const s = createSocket().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => done(port))
    })
  })

/** A request sent exactly as written: `fetch` would normalise the path. */
export const raw = (port: number, path: string, method = 'GET', headers: Record<string, string> = {}, body?: Buffer | string) =>
  new Promise<{ status: number; text: string; headers: IncomingHttpHeaders }>((done, fail) => {
    // A given Host is sent as it is, even when empty.
    const req = request({ host: '127.0.0.1', port, path, method, headers, setHost: !('host' in headers) }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c))
      res.on('end', () => done({ status: res.statusCode!, text, headers: res.headers }))
    })
    req.on('error', fail)
    req.end(body)
  })

export const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }

export const post = (port: number, body: unknown, headers: Record<string, string> = auth) =>
  raw(port, '/api/ingest', 'POST', headers, typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body))

export const get = async (port: number, path: string) => {
  const { status, text } = await raw(port, path)
  return { status, body: status === 200 ? JSON.parse(text) : null }
}

export const ingest = (url: string, body: unknown, token: string | null = TOKEN, type = 'application/json') =>
  fetch(`${url}/api/ingest`, {
    method: 'POST',
    headers: { 'content-type': type, ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

/** The deployed app over `db`. `open` adds the test-only authenticator: nothing in the app provides one. */
export function serveCloud(db: Database, open: boolean, webDir?: string) {
  const store = pgStore(db)
  return listen(
    createApp({
      store,
      cloud: { store, ingestToken: TOKEN, authenticate: open ? (_req, _res, next) => next() : undefined },
      vaultDir: null,
      mandatorySkills: ['alpha'],
      webDir,
    }),
  )
}

/** A login with a verifier that accepts nothing, unless told otherwise. */
export const testLogin = (options: Partial<Parameters<typeof createLogin>[0]> = {}) =>
  createLogin({ clientId: 'invented', allowedEmail: EMAIL, secret: SECRET, verify: async () => undefined, ...options })
