import { appendFile, chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION, buildAgents, buildSessions, buildSkills, type Filters } from '@harness-dashboard/shared'
import { collect } from '../src/collect'
import { renderDigest } from '../src/digest'
import { readCatalog, readSummaries, sessionFile, writeAtomic } from '../src/storage'
import { assistant, jsonl, tempHome, toolUse, user } from './fixtures'

const DAY = '2026-03-10'
const NOW = new Date(`${DAY}T18:00:00`)
const ALL: Filters = { period: 'all', project: null, includeTests: false }

let env: Awaited<ReturnType<typeof tempHome>>
beforeEach(async () => {
  env = await tempHome()
})
afterEach(() => env.cleanup())

const data = () => env.config().dataDir
const log = (id: string, ...lines: unknown[]) => env.put(`.claude/projects/demo/${id}.jsonl`, jsonl(...lines))
const skill = (path: string) => env.put(`${path}/SKILL.md`, 'x')
const report = async () =>
  buildSkills(await readSummaries(data()), await readCatalog(data()), [], ALL, NOW)
const inputOf = async (id: string) => {
  const summary = (await readSummaries(data())).find((s) => s.id === id)!
  return buildAgents([summary], ALL, NOW).total.tokens.input
}

const history = () => [
  user(DAY, '<command-name>/pm</command-name>', { uuid: 'u1' }),
  assistant(DAY, 'm1', { content: [{ ...toolUse('Skill', { skill: 'git' }), id: 'toolu_1' }] }),
]

describe('forked sessions', () => {
  beforeEach(async () => {
    await skill('.claude/skills/pm')
    await skill('.claude/skills/git')
  })

  it('does not count copied skill invocations twice', async () => {
    await log('a', ...history())
    await collect(env.config())
    await log('b', ...history(), assistant(DAY, 'm2'))
    await collect(env.config())
    const uses = Object.fromEntries((await report()).chosen.map((s) => [s.name, [s.uses, s.sessions]]))
    expect(uses).toEqual({ pm: [1, 1], git: [1, 1] })
  })

  // Sorting by id would put the fork first: only the creation time tells them apart.
  async function forkThenKeepUsingTheOriginal() {
    const original = await log('z-original', assistant(DAY, 'm1'))
    await sleep(20)
    await log('a-fork', assistant(DAY, 'm1'), assistant(DAY, 'f1'))
    await sleep(20)
    await appendFile(original, jsonl(assistant(DAY, 'm2')))
  }

  it('gives shared history to the original when both are first seen together', async () => {
    await forkThenKeepUsingTheOriginal()
    await collect(env.config())
    expect(await inputOf('z-original')).toBe(2000)
    expect(await inputOf('a-fork')).toBe(1000)
  })

  it('reassigns wrongly owned history after a schema change', async () => {
    await forkThenKeepUsingTheOriginal()
    await collect(env.config())
    const stale = await readSummaries(data())
    for (const s of stale) {
      s.schemaVersion = 2
      s.parts.main!.messageIds = s.id === 'a-fork' ? ['m1', 'f1'] : ['m2']
      await writeAtomic(sessionFile(data(), s.id), JSON.stringify(s))
    }
    await collect(env.config())
    expect(await inputOf('z-original')).toBe(2000)
    expect(await inputOf('a-fork')).toBe(1000)
  })

  it('treats lines that name another collected session as copies', async () => {
    const copied = assistant(DAY, 'm1', { extra: { forkedFrom: { sessionId: 'origin' } } })
    await log('a-fork', copied, assistant(DAY, 'f1'))
    await sleep(20)
    await log('origin', assistant(DAY, 'm1'))
    await collect(env.config())
    expect(await inputOf('origin')).toBe(1000)
    expect(await inputOf('a-fork')).toBe(1000)
  })
})

describe('copied lines whose original log is gone', () => {
  const copied = () => assistant(DAY, 'm1', { extra: { forkedFrom: { sessionId: 'origin' } } })
  const origin = async () => {
    await log('origin', assistant(DAY, 'm0'))
    await env.put('.claude/projects/demo/origin/subagents/agent-a.jsonl', jsonl(assistant(DAY, 's1')))
  }

  it('counts them in the fork when only subagent logs remain', async () => {
    await origin()
    await rm(join(env.home, '.claude/projects/demo/origin.jsonl'))
    await log('fork', copied())
    await collect(env.config())
    expect(await inputOf('fork')).toBe(1000)
  })

  it('leaves them out if the original summary already has them', async () => {
    await log('origin', assistant(DAY, 'm1'))
    await collect(env.config())
    await rm(join(env.home, '.claude/projects/demo/origin.jsonl'))
    await log('fork', copied(), assistant(DAY, 'f1'))
    await collect(env.config())
    expect(await inputOf('origin')).toBe(1000)
    expect(await inputOf('fork')).toBe(1000)
  })

  it('keeps them in the fork through a schema upgrade', async () => {
    await origin()
    await log('fork', copied())
    await collect(env.config())
    await rm(join(env.home, '.claude/projects/demo/origin.jsonl'))
    for (const s of await readSummaries(data())) {
      s.schemaVersion = 2
      if (s.id === 'fork') s.parts.main!.messageIds = ['m1']
      await writeAtomic(sessionFile(data(), s.id), JSON.stringify(s))
    }
    await collect(env.config())
    expect(await inputOf('fork')).toBe(1000)
  })
})

// Root reads files whatever their mode.
describe.skipIf(process.getuid?.() === 0)('a log that cannot be read', () => {
  it('is retried after a schema upgrade and keeps its messages meanwhile', async () => {
    const original = await log('origin', assistant(DAY, 'm1'))
    await collect(env.config())
    const [stale] = await readSummaries(data())
    stale!.schemaVersion = 2
    await writeAtomic(sessionFile(data(), 'origin'), JSON.stringify(stale))
    await sleep(20)
    await log('fork', assistant(DAY, 'm1'), assistant(DAY, 'f1'))
    await chmod(original, 0o000)
    expect((await collect(env.config())).failedFiles).toBe(1)
    let summaries = await readSummaries(data())
    expect(summaries.find((s) => s.id === 'origin')!.schemaVersion).toBe(2)
    expect(await inputOf('origin')).toBe(1000)
    expect(await inputOf('fork')).toBe(1000)

    await chmod(original, 0o600)
    await collect(env.config())
    summaries = await readSummaries(data())
    expect(summaries.find((s) => s.id === 'origin')!.schemaVersion).toBe(SCHEMA_VERSION)
    expect(await inputOf('origin')).toBe(1000)
  })
})

describe('skills', () => {
  it('counts several reads of one skill file in a turn once', async () => {
    await skill('.claude/skills/pm')
    const read = () => toolUse('Read', { file_path: join(env.home, '.claude/skills/pm/SKILL.md') })
    await log('s1', user(DAY, 'x'), assistant(DAY, 'm1', { content: [read(), read()] }), assistant(DAY, 'm2', { content: [read()] }))
    await collect(env.config())
    expect((await report()).chosen[0]).toMatchObject({ name: 'pm', uses: 1 })
  })

  it('resolves a preloaded skill written without its plugin prefix', async () => {
    for (const plugin of ['kit', 'other']) {
      await skill(`plugins/${plugin}/skills/tdd`)
    }
    await env.put('plugins/kit/agents/dev.md', '---\nskills: [tdd]\n---\n')
    await env.put('.claude/agents/me.md', '---\nskills: [lint]\n---\n')
    await skill('plugins/kit/skills/lint')
    await env.put('.claude/settings.json', JSON.stringify({ enabledPlugins: { 'kit@m': true, 'other@m': true } }))
    await env.put(
      '.claude/plugins/installed_plugins.json',
      JSON.stringify({
        plugins: Object.fromEntries(
          ['kit', 'other'].map((p) => [`${p}@m`, [{ installPath: join(env.home, 'plugins', p) }]]),
        ),
      }),
    )
    await collect(env.config())
    expect((await readCatalog(data())).preloadedBy).toEqual({ 'kit:tdd': ['kit:dev'], 'kit:lint': ['me'] })
    expect((await report()).chosen.find((s) => s.name === 'kit:tdd')!.status).toBe('unknown')
  })

  it('does not count test sessions as days of data', async () => {
    await skill('.claude/skills/idle')
    await log('t', assistant('2026-01-01', 't', { extra: { cwd: '/tmp/x' } }))
    await log('s1', assistant(DAY, 'm1'))
    await collect(env.config())
    const res = await report()
    expect(res.daysOfData).toBe(1)
    expect(res.chosen[0]!.status).toBe('insufficient')
  })
})

describe('most expensive sessions', () => {
  it('uses only the spend inside the period', async () => {
    const big = { usage: { input_tokens: 50_000_000 } }
    await env.put(
      '.claude/projects/demo/old.jsonl',
      jsonl(
        assistant('2026-01-01', 'o1', big),
        assistant(DAY, 'o2', { extra: { cwd: '/home/nobody/longlived' } }),
      ),
    )
    await log('new', assistant(DAY, 'n1', { usage: { input_tokens: 1_000_000 } }))
    await collect(env.config())
    const sessions = await readSummaries(data())
    const month = buildSessions(sessions, { ...ALL, period: '30d' }, NOW).sessions
    const old = month.find((s) => s.id === 'old')!
    expect(old.costUsd).toBeGreaterThan(100)
    expect(old.periodCostUsd).toBeCloseTo(0.003)
    expect(old.periodFirstDay).toBe(DAY)
    const note = renderDigest(sessions, await readCatalog(data()), [], NOW)
    const top = note.split('## Sesiones más caras')[1]!
    expect(top).not.toContain('2026-01-01')
    expect(top.indexOf('2,00 US$')).toBeLessThan(top.indexOf('0,00 US$'))
  })
})
