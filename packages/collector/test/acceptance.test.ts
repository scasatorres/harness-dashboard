import { execFileSync, spawnSync } from 'node:child_process'
import { appendFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildAgents, buildOverview, buildSessionDetail, buildSkills, type Filters } from '@harness-dashboard/shared'
import { collect } from '../src/collect'
import { loadConfig } from '../src/config'
import { collectAndDigest } from '../src/run'
import { setup } from '../src/setup'
import { readCatalog, readSummaries } from '../src/storage'
import { writeDigest } from '../src/digest'
import { DECOY, assistant, jsonl, tempHome, toolUse, user } from './fixtures'

const DAY = '2026-03-10'
const NOW = new Date(`${DAY}T18:00:00`)
const NEXT = new Date('2026-03-11T18:00:00')
const ALL: Filters = { period: 'all', project: null, includeTests: false }

let env: Awaited<ReturnType<typeof tempHome>>
beforeEach(async () => {
  env = await tempHome()
})
afterEach(() => env.cleanup())

const data = () => env.config().dataDir
const log = (path: string, ...lines: unknown[]) => env.put(`.claude/projects/demo/${path}.jsonl`, jsonl(...lines))
const skill = (name: string) => env.put(`.claude/skills/${name}/SKILL.md`, 'x')

/** path -> mtime and content of every file below dir. */
async function snapshot(dir: string) {
  const out: Record<string, string> = {}
  for (const file of await readdir(dir, { recursive: true })) {
    const info = await stat(join(dir, file))
    if (info.isFile()) out[file] = `${info.mtimeMs}:${await readFile(join(dir, file), 'utf8')}`
  }
  return out
}

const usage = (input: number, w5: number, w1: number, read: number, output: number) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: w5 + w1,
  cache_creation: { ephemeral_5m_input_tokens: w5, ephemeral_1h_input_tokens: w1 },
})

// [input, write5m, write1h, read, output] x USD per million, from the price table.
const usd = (tokens: number[], prices: number[]) => tokens.reduce((sum, t, i) => sum + t * prices[i]!, 0) / 1e6
const SONNET = [2, 2.5, 4, 0.1, 10]
const HAIKU = [0.1, 0.125, 0.2, 0.01, 0.5]
const HAIKU_LONG = [0.5, 0.625, 1, 0.05, 2.5]
const OPUS = [4, 5, 8, 0.2, 20]

describe('tokens and cost against an independent calculation', () => {
  const M1 = [1000, 2000, 3000, 40_000, 500]
  const H1 = [40_000, 0, 0, 60_000, 100] // prompt of exactly 100k: cheap tier
  const H2 = [40_001, 0, 0, 60_000, 100] // over 100k: long tier
  const O1 = [10, 20, 30, 40, 50]
  const OLD = [1, 700, 0, 0, 1] // no cache_creation detail: 5 minute writes

  async function build() {
    const u = (t: number[]) => usage(t[0]!, t[1]!, t[2]!, t[3]!, t[4]!)
    await log(
      's1',
      // One line per content block, same id; output grows while streaming.
      assistant(DAY, 'm1', { usage: u([1000, 2000, 3000, 40_000, 5]) }),
      assistant(DAY, 'm1', { usage: u(M1) }),
      assistant(DAY, 'm1', { usage: u(M1) }),
      assistant(DAY, 'old', {
        usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 700 },
      }),
      assistant(DAY, 'syn', { model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 } }),
    )
    await log(
      's1/subagents/agent-a',
      assistant(DAY, 'h1', { model: 'claude-haiku-5-5', usage: u(H1) }),
      assistant(DAY, 'h2', { model: 'claude-haiku-5-5', usage: u(H2) }),
    )
    await log('s1/subagents/workflows/wf_1/agent-b', assistant(DAY, 'o1', { model: 'claude-opus-5-6', usage: u(O1) }))
    await collect(env.config())
    return buildSessionDetail((await readSummaries(data()))[0]!, [])
  }

  it('matches tokens with deduplication and subagents', async () => {
    const detail = await build()
    const sum = (i: number) => [M1, H1, H2, O1, OLD].reduce((s, t) => s + t[i]!, 0)
    expect(detail.tokens).toEqual({
      input: sum(0),
      cacheWrite5m: sum(1),
      cacheWrite1h: sum(2),
      cacheRead: sum(3),
      output: sum(4),
    })
  })

  it('matches cost with 5m and 1h cache and Haiku 5.5 tiers', async () => {
    const detail = await build()
    const expected =
      usd(M1, SONNET) + usd(OLD, SONNET) + usd(H1, HAIKU) + usd(H2, HAIKU_LONG) + usd(O1, OPUS)
    expect(detail.costUsd).toBeCloseTo(expected, 9)
    expect(detail.unpricedModels).toEqual([])
  })

  it('reports an unpriced model as null, never 0', async () => {
    await log('s1', assistant(DAY, 'x', { model: 'claude-future-9' }))
    await collect(env.config())
    const overview = buildOverview(await readSummaries(data()), ALL, NOW)
    expect(overview.total.costUsd).toBeNull()
    expect(overview.agents[0]!.costUsd).toBeNull()
    expect(overview.models[0]!.costUsd).toBeNull()
    expect(overview.total.unpricedTokens).toBe(1100)
  })

  it('prices a dated model id', async () => {
    await log('s1', assistant(DAY, 'x', { model: 'claude-haiku-4-5-20251001' }))
    await collect(env.config())
    expect(buildAgents(await readSummaries(data()), ALL, NOW).total.costUsd).toBeCloseTo(usd([1000, 0, 0, 0, 100], [1, 1.25, 2, 0.1, 5]), 9)
  })
})

describe('damaged logs', () => {
  it('skips odd lines and still counts the good ones', async () => {
    await log(
      's1',
      '{truncated',
      'null',
      '5',
      '[]',
      '"text"',
      '{}',
      { type: 'assistant', message: null },
      { type: 'assistant', message: { id: 'b', model: 'claude-sonnet-5-6', usage: null } },
      { type: 'user', message: null },
      { ...assistant(DAY, 'bad-date'), timestamp: 'not-a-date' },
      assistant(DAY, 'good'),
    )
    await expect(collect(env.config())).resolves.toMatchObject({ sessions: 1 })
    const total = buildAgents(await readSummaries(data()), ALL, NOW).total
    expect(total.tokens.input).toBeGreaterThanOrEqual(1000)
    expect(Number.isFinite(total.costUsd)).toBe(true)
  })

  it('picks up a line that was half written on the previous run', async () => {
    const line = JSON.stringify(assistant(DAY, 'm2'))
    const path = await log('s1', assistant(DAY, 'm1'))
    await appendFile(path, line.slice(0, 40))
    await collect(env.config())
    await appendFile(path, line.slice(40) + '\n')
    await collect(env.config())
    expect(buildAgents(await readSummaries(data()), ALL, NOW).total.tokens.input).toBe(2000)
  })
})

describe('keeping history and incremental collection', () => {
  it('keeps every figure after the whole projects folder is removed', async () => {
    await log('s1', assistant(DAY, 'm1'))
    await log('s1/subagents/agent-a', assistant(DAY, 'a1'))
    await collect(env.config())
    const before = buildAgents(await readSummaries(data()), ALL, NOW)
    await rm(join(env.home, '.claude/projects'), { recursive: true })
    await collect(env.config())
    expect(buildAgents(await readSummaries(data()), ALL, NOW)).toEqual(before)
  })

  it('rewrites nothing and takes under 2 s with 500 unchanged sessions', async () => {
    for (let s = 0; s < 500; s++) {
      await log(`s${s}`, user(DAY, 'x'), ...Array.from({ length: 60 }, (_, m) => assistant(DAY, `s${s}-m${m}`)))
    }
    await log('fork', assistant(DAY, 's1-m1'), assistant(DAY, 'fork-m'))
    await collectAndDigest(env.config())
    await rm(join(env.home, '.claude/projects/demo/s7.jsonl'))
    await collectAndDigest(env.config())
    const before = await snapshot(data())
    await mkdir(env.vault, { recursive: true })
    const started = performance.now()
    const result = await collectAndDigest(env.config())
    const elapsed = performance.now() - started
    expect(result.written).toBe(0)
    expect(await snapshot(data())).toEqual(before)
    expect(elapsed).toBeLessThan(2000)
  }, 60_000)
})

describe('test sessions', () => {
  it('are left out of rankings, skills and totals by default, with their share reported', async () => {
    await skill('pm')
    await log('real', assistant(DAY, 'r1'))
    for (const [i, cwd] of ['/private/tmp/a', '/tmp/b', '/var/folders/x/y/T/c'].entries()) {
      const extra = { cwd }
      await log(
        `t${i}`,
        user(DAY, '<command-name>/pm</command-name>', extra),
        assistant(DAY, `t${i}`, { extra }),
      )
    }
    await collect(env.config())
    const sessions = await readSummaries(data())
    const overview = buildOverview(sessions, ALL, NOW)
    expect(overview.total.tokens.input).toBe(1000)
    expect(overview.tests).toMatchObject({ included: false, sessions: 3 })
    expect(overview.tests.sharePercentage).toBeCloseTo(75)
    expect(buildSkills(sessions, await readCatalog(data()), [], ALL, NOW).chosen[0]).toMatchObject({ uses: 0, sessions: 0 })
    expect(buildOverview(sessions, { ...ALL, includeTests: true }, NOW).total.tokens.input).toBe(4000)
  })
})

describe('skills report', () => {
  async function build(firstDay: string) {
    for (const name of ['pm', 'never', 'preload', 'caveman', 'router']) await skill(name)
    await env.put('.claude/agents/coder.md', '---\nname: coder\nskills: [preload]\n---\n')
    await log('old', assistant(firstDay, 'o'))
    await log('s1', user(DAY, '<command-name>/pm</command-name>'), assistant(DAY, 'm1'))
    await collect(env.config())
    const res = buildSkills(await readSummaries(data()), await readCatalog(data()), env.config().mandatorySkills, ALL, NOW)
    return { res, by: Object.fromEntries(res.chosen.map((s) => [s.name, s])) }
  }

  it('lists caveman and router apart and marks candidates with 30 days of data', async () => {
    const { res, by } = await build('2026-01-01')
    expect(res.mandatory.map((s) => s.name).sort()).toEqual(['caveman', 'router'])
    expect(Object.keys(by).sort()).toEqual(['never', 'pm', 'preload'])
    expect(by.never).toMatchObject({ uses: 0, installed: true, status: 'candidate', lastUsed: null })
    expect(by.preload).toMatchObject({ uses: 0, status: 'unknown', preloadedBy: ['coder'] })
    expect(by.pm).toMatchObject({ uses: 1, status: 'used' })
  })

  it('says insufficient with under 30 days of data', async () => {
    const { by } = await build('2026-03-01')
    expect(by.never).toMatchObject({ uses: 0, status: 'insufficient' })
  })
})

describe('privacy of summaries and digest', () => {
  it('stores no decoy from any message field, and no title in the digest', async () => {
    const TITLE = 'TITULO-SENUELO'
    await mkdir(env.vault, { recursive: true })
    await env.put('vault/Proyectos/claude-harness/Informes/2026-03-10/a.md', `---\nsesion: s1\n---\n# ${DECOY}\n`)
    await skill('pm')
    await log(
      's1',
      { type: 'summary', summary: DECOY },
      { type: 'system', content: DECOY },
      { type: 'queue-operation', content: DECOY },
      { type: 'last-prompt', lastPrompt: DECOY },
      user(DAY, `${DECOY} please run <command-name>${DECOY}</command-name>`),
      user(DAY, `<command-name>/pm</command-name><command-args>${DECOY}</command-args>`),
      assistant(DAY, 'm1', {
        content: [
          { type: 'thinking', thinking: DECOY },
          toolUse('Skill', { skill: 'pm', args: DECOY }),
          toolUse('Read', { file_path: `/x/${DECOY}/.claude/skills/pm/SKILL.md` }),
          toolUse('Agent', { subagent_type: 'coder', prompt: DECOY, description: DECOY }),
          toolUse('Write', { content: DECOY }),
        ],
      }),
      { type: 'ai-title', aiTitle: `${TITLE}-ai` },
      { type: 'custom-title', customTitle: `${TITLE}-custom` },
    )
    await collectAndDigest(env.config())
    for (const [file, content] of Object.entries(await snapshot(data()))) {
      expect(content, file).not.toContain(DECOY)
    }
    const note = await readFile(env.config().digestFile!, 'utf8')
    expect(note).not.toContain(DECOY)
    expect(note).not.toContain(TITLE)
  })
})

describe('vault digest', () => {
  const NOTE = 'Proyectos/harness-dashboard/Resumen de uso.md'
  beforeEach(async () => {
    await env.put('vault/.git/HEAD', 'ref: refs/heads/main\n')
    await env.put('vault/Proyectos/other/Ficha.md', 'mine')
    await log('s1', assistant(DAY, 'm1'))
    await collect(env.config())
  })

  it('writes only its own file and runs no git', async () => {
    const before = await snapshot(env.vault)
    await writeDigest(env.config(), false, NOW)
    const after = await snapshot(env.vault)
    expect(Object.keys(after).filter((f) => !(f in before))).toEqual([NOTE])
    delete after[NOTE]
    expect(after).toEqual(before)
  })

  it('is not rewritten on a later day when no figure changed', async () => {
    await writeDigest(env.config(), false, NOW)
    expect(await writeDigest(env.config(), false, NEXT)).toBe(false)
    expect(await writeDigest(env.config(), true, NEXT)).toBe(false)
  })

  it('is not rewritten on a later day with 30 days of data and no new figure', async () => {
    await log('older', assistant('2026-01-01', 'o1'))
    await collect(env.config())
    await writeDigest(env.config(), false, NOW)
    expect(await writeDigest(env.config(), false, NEXT)).toBe(false)
  })

  it('periodic writes happen at most once a day', async () => {
    expect(await writeDigest(env.config(), true, NOW)).toBe(true)
    await log('s2', assistant(DAY, 'm2'))
    await collect(env.config())
    expect(await writeDigest(env.config(), true, NOW)).toBe(false)
    expect(await writeDigest(env.config(), true, NEXT)).toBe(true)
  })

  it('does not create a missing vault', async () => {
    await rm(env.vault, { recursive: true })
    await expect(collectAndDigest(env.config())).resolves.toMatchObject({ sessions: 1 })
    await expect(stat(env.vault)).rejects.toThrow()
  })
})

describe('status line setup', () => {
  const settingsPath = () => join(env.home, '.claude/settings.json')
  const settings = async () => JSON.parse(await readFile(settingsPath(), 'utf8'))
  const run = (command: string, input: string) =>
    spawnSync('sh', ['-c', command], { input, env: { PATH: process.env.PATH, HOME: env.home } })
  const quota = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 1, resets_at: 2000000000 } } })
  const backups = async () => (await readdir(join(env.home, '.claude'))).filter((f) => f.endsWith('.bak'))

  const commands = {
    'no trailing newline and ANSI': `printf '\\033[33mhola\\033[0m'`,
    'multi line with quotes': `printf '%s\\n' "it's" 'a "b"'\nprintf 'second'`,
    'echoes stdin byte for byte': 'cat',
    'fails with a status': `printf partial; exit 3`,
  }
  for (const [label, original] of Object.entries(commands)) {
    it(`keeps output and exit status: ${label}`, async () => {
      await env.put('.claude/settings.json', JSON.stringify({ statusLine: { type: 'command', command: original, padding: 2 } }))
      await setup(env.config())
      const installed = await settings()
      expect(installed.statusLine).toMatchObject({ type: 'command', padding: 2 })
      for (const input of [quota, `${quota}\n`, 'not json', '']) {
        const expected = run(original, input)
        const actual = run(installed.statusLine.command, input)
        expect(actual.stdout.toString()).toBe(expected.stdout.toString())
        expect(actual.stderr.toString()).toBe(expected.stderr.toString())
        expect(actual.status).toBe(expected.status)
      }
    })
  }

  it('preserves other settings and backs up the original exactly', async () => {
    const original = { permissions: { allow: ['a'] }, hooks: { x: [] }, statusLine: { type: 'command', command: 'cat' } }
    const text = JSON.stringify(original, null, 4)
    await env.put('.claude/settings.json', text)
    const first = await setup(env.config())
    expect(await readFile(first.backup!, 'utf8')).toBe(text)
    const { statusLine, ...rest } = await settings()
    const { statusLine: _, ...originalRest } = original
    expect(rest).toEqual(originalRest)
    const installed = await readFile(settingsPath(), 'utf8')
    await setup(env.config())
    await setup(env.config())
    expect(await readFile(settingsPath(), 'utf8')).toBe(installed)
    expect(await backups()).toHaveLength(1)
  })

  it('installs a minimal status line without settings.json', async () => {
    await setup(env.config())
    const { statusLine } = await settings()
    expect(statusLine.type).toBe('command')
    expect(run(statusLine.command, quota).stdout.toString()).toContain('1%')
  })

  for (const damaged of ['{nope', '[]', 'null', '"x"']) {
    it(`changes nothing when settings are ${JSON.stringify(damaged)}`, async () => {
      await env.put('.claude/settings.json', damaged)
      await setup(env.config()).catch(() => {})
      expect(await readFile(settingsPath(), 'utf8')).toBe(damaged)
      expect(await backups()).toEqual([])
    })
  }

  it('works when HOME has spaces and an apostrophe', async () => {
    const home = join(env.home, "o'brien home")
    await mkdir(join(home, '.claude'), { recursive: true })
    const config = loadConfig({ HOME: home })
    await setup(config)
    const { statusLine } = JSON.parse(await readFile(join(home, '.claude/settings.json'), 'utf8'))
    execFileSync('sh', ['-c', statusLine.command], { input: quota, env: { PATH: process.env.PATH, HOME: home } })
    expect(await readFile(join(config.dataDir, 'quota.jsonl'), 'utf8')).toContain('"usedPercentage":1')
  })
})
