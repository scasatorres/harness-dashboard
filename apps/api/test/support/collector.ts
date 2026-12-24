// Invented logs and a fake cloud for the tests that run the real client.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { assistant, jsonl, type tempHome, user } from '../../../../packages/collector/test/fixtures'
import { listen, TOKEN } from './app'

type Home = Awaited<ReturnType<typeof tempHome>>

export const today = () => new Date().toLocaleDateString('sv')

export async function writeSession(home: Home, id: string, { day = today(), project = 'demo', title = `Title ${id}`, extra = [] as object[] } = {}) {
  await home.put(
    `.claude/projects/${project}/${id}.jsonl`,
    jsonl(
      user(day, 'hello', { cwd: `/home/nobody/${project}` }),
      { ...assistant(day, `msg_${id}`), cwd: `/home/nobody/${project}` },
      { type: 'ai-title', aiTitle: title },
      ...extra,
    ),
  )
}

export const envFor = (home: Home, url: string, more: object = {}) => ({
  PATH: process.env.PATH,
  HOME: home.home,
  HARNESS_DASHBOARD_SYNC_URL: url,
  HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
  HARNESS_DASHBOARD_NO_OPEN: '1',
  ...more,
})

/** What the cloud replies to a delivery it stored. */
const OK = '{"ok":true}'
export const accept = (res: ServerResponse) => void res.writeHead(200, { 'content-type': 'application/json' }).end(OK)

/** A server that records bodies; `handle` decides each answer. */
export async function capture(handle: (body: string, res: ServerResponse, req: IncomingMessage) => void = (_b, res) => accept(res)) {
  const bodies: string[] = []
  const { url } = await listen(
    createServer((req, res) => {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        bodies.push(body)
        handle(body, res, req)
      })
    }),
  )
  return { bodies, url }
}
