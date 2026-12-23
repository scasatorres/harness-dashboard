import { mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collect } from '../src/collect'
import { loadConfig } from '../src/config'
import { writeDigest } from '../src/digest'
import { DECOY, assistant, jsonl, tempHome, user } from './fixtures'

const DAY = '2026-03-10'
const NOW = new Date(`${DAY}T18:00:00`)
const NEXT = new Date('2026-03-11T18:00:00')

let env: Awaited<ReturnType<typeof tempHome>>
const note = () => join(env.vault, 'Proyectos/harness-dashboard/Resumen de uso.md')
const session = (id: string, ...messages: string[]) =>
  env.put(
    `.claude/projects/demo/${id}.jsonl`,
    jsonl(
      user(DAY, `${DECOY} prompt`),
      ...messages.map((m) => assistant(DAY, m)),
      { type: 'ai-title', aiTitle: `${DECOY} ai` },
      { type: 'custom-title', customTitle: `${DECOY} custom` },
      { type: 'pr-link', prNumber: 1, prUrl: `https://example.invalid/${DECOY}`, prRepository: DECOY },
    ),
  )

beforeEach(async () => {
  env = await tempHome()
  await mkdir(env.vault, { recursive: true })
  await session('s1', 'm1')
  await collect(env.config())
})
afterEach(() => env.cleanup())

describe('usage digest', () => {
  it('has figures but no titles, links or paths', async () => {
    expect(await writeDigest(env.config(), false, NOW)).toBe(true)
    const text = await readFile(note(), 'utf8')
    expect(text).toContain('tipo: resumen\ngenerado: 2026-03-10')
    expect(text).toContain('Sesión principal')
    expect(text).toContain('| 2026-03-10 | demo |')
    expect(text).not.toContain(DECOY)
    expect(text).not.toContain('/home/')
    expect(text).not.toContain(env.home)
  })

  it('is only rewritten when the data changes, once a day while running', async () => {
    await writeDigest(env.config(), false, NOW)
    const before = (await stat(note())).mtimeMs
    expect(await writeDigest(env.config(), false, NOW)).toBe(false)
    expect((await stat(note())).mtimeMs).toBe(before)

    await session('s1', 'm1', 'm2')
    await collect(env.config())
    expect(await writeDigest(env.config(), true, NOW)).toBe(false)
    expect(await writeDigest(env.config(), true, NEXT)).toBe(true)
  })

  it('can be disabled or redirected, and needs a vault', async () => {
    expect(await writeDigest(loadConfig({ HOME: env.home, HARNESS_DASHBOARD_DIGEST: 'off' }), false, NOW)).toBe(false)
    const other = join(env.home, 'other/note.md')
    expect(await writeDigest(loadConfig({ HOME: env.home, HARNESS_DASHBOARD_DIGEST: other }), false, NOW)).toBe(true)
    const missing = loadConfig({ HOME: env.home, HARNESS_DASHBOARD_VAULT_DIR: join(env.home, 'nowhere') })
    expect(await writeDigest(missing, false, NOW)).toBe(false)
  })
})
