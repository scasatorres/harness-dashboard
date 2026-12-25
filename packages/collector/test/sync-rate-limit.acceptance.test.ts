import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INGEST_LIMITS } from '@harness-dashboard/shared'
import { collect } from '../src/collect'
import { sync, type SyncTarget } from '../src/sync'
import { assistant, jsonl, tempHome, user } from './fixtures'

// A 429 does not lose sync data: whatever the limit turns away arrives later.
// Everything here is invented.
const SESSIONS = INGEST_LIMITS.sessions * 2 + 1
const READINGS = INGEST_LIMITS.quota * 2 + 1
const LESSONS = '| Lección | Ámbito | Veces | Proyectos | Estado |\n| --- | --- | --- | --- | --- |\n'
const DEFECTS = '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|\n'

let home: Awaited<ReturnType<typeof tempHome>>
let server: Server
let target: SyncTarget
/** Requests the firewall still lets through in the current window. */
let left: number
let accepted: any[]

beforeEach(async () => {
  home = await tempHome()
  accepted = []
  server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => (body += chunk))
    req.on('end', () => {
      if (left-- <= 0) {
        res.writeHead(429, { 'content-type': 'text/html' }).end('<!doctype html><title>Too Many Requests</title>')
        return
      }
      accepted.push(JSON.parse(body))
      res.end('{"ok":true}')
    })
  }).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  target = { endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ingest`, token: 'invented' }
})

afterEach(async () => {
  server.close()
  await home.cleanup()
})

describe('sync against a rate limit', () => {
  it.each([0, 1, 2])('delivers everything over several windows of %i and then has nothing left', async (perWindow) => {
    for (let i = 0; i < SESSIONS; i++)
      await home.put(`.claude/projects/demo/s${i}.jsonl`, jsonl(user('2026-03-10', 'hola'), assistant('2026-03-10', `msg_${i}`)))
    const readings = Array.from({ length: READINGS }, (_, i) =>
      JSON.stringify({ at: i + 1, fiveHour: { usedPercentage: 5, resetsAt: 9 } }),
    )
    await home.put('.local/share/harness-dashboard/quota.jsonl', `${readings.join('\n')}\n`)
    await home.put('.claude/skills/alpha/SKILL.md', '---\nname: alpha\n---\n')
    await home.put('vault/Aprendizajes/Agentes/coder.md', `${LESSONS}| Lección inventada. | general | 1 | demo | activa |\n`)
    await home.put(
      'vault/Aprendizajes/Agentes/Defectos.md',
      `${DEFECTS}| 2026-03-10 | demo | https://example.com/demo/pull/1 | 1/0/2 | — | anotada |\n`,
    )
    await collect(home.config())

    let turnedAway = 0
    let done = false
    for (let window = 0; window < 20 && !done; window++) {
      // A limit of 0 is a window already spent; the next ones let one through.
      left = window === 0 ? perWindow : Math.max(perWindow, 1)
      try {
        await sync(home.config(), target, { retryDelays: [1, 1] })
        done = true
      } catch (error) {
        expect(String(error)).toContain('429')
        turnedAway++
      }
    }
    expect(done).toBe(true)
    expect(turnedAway).toBeGreaterThan(0)

    const ids = new Set(accepted.flatMap((b) => b.sessions ?? []).map((s) => s.id))
    expect(ids.size).toBe(SESSIONS)
    const at = new Set(accepted.flatMap((b) => b.quota ?? []).map((r) => r.at))
    expect(at.size).toBe(READINGS)
    expect(accepted.some((b) => b.catalog?.skills.includes('alpha'))).toBe(true)
    expect(accepted.some((b) => b.defects?.rows.length === 1)).toBe(true)
    expect(accepted.some((b) => b.learnings?.coder.rows?.length === 1)).toBe(true)

    left = 100
    accepted = []
    await sync(home.config(), target, { retryDelays: [1, 1] })
    expect(accepted).toEqual([])
  }, 60_000) // Hundreds of invented files are written and read.
})
