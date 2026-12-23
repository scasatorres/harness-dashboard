import { mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildAgents, buildSessionDetail, buildSkills, type Filters } from '@harness-dashboard/shared'
import { collect } from '../src/collect'
import { resolveProject } from '../src/project'
import { readCatalog, readSummaries } from '../src/storage'
import { DECOY, assistant, jsonl, tempHome, toolUse, user } from './fixtures'

const DAY = '2026-03-10'
const NOW = new Date(`${DAY}T18:00:00`)
const ALL: Filters = { period: 'all', project: null, includeTests: false }

let env: Awaited<ReturnType<typeof tempHome>>
beforeEach(async () => {
  env = await tempHome()
})
afterEach(() => env.cleanup())

const data = () => env.config().dataDir
const main = (id: string, ...lines: unknown[]) => env.put(`.claude/projects/demo/${id}.jsonl`, jsonl(...lines))
const skill = (name: string) => env.put(`.claude/skills/${name}/SKILL.md`, 'x')

async function richSession(id = 's1') {
  await skill('pm')
  await skill('git')
  await skill('unused')
  await main(
    id,
    user(DAY, `${DECOY} prompt`),
    assistant(DAY, 'm1', { content: [{ type: 'text', text: DECOY }] }),
    assistant(DAY, 'm1', { content: [toolUse('Bash', { command: DECOY })] }),
    user(DAY, [{ type: 'tool_result', content: DECOY }], { toolUseResult: DECOY }),
    user(DAY, `<command-name>/pm</command-name> ${DECOY}`),
    assistant(DAY, 'm2', { content: [toolUse('Skill', { skill: 'pm' })] }),
    user(DAY, '<command-name>/model</command-name>'),
    { type: 'ai-title', aiTitle: 'Invented title' },
    { type: 'pr-link', prNumber: 7, prUrl: 'https://example.invalid/pr/7', prRepository: 'demo/demo' },
    '{broken',
    assistant(DAY, 'm3', { model: 'claude-future-9', content: [{ type: 'text', text: DECOY }] }),
  )
  await env.put(
    `.claude/projects/demo/${id}/subagents/agent-a.jsonl`,
    jsonl(
      user(DAY, `<command-name>git</command-name> ${DECOY}`, { isMeta: true }),
      assistant(DAY, 'a1', {
        model: 'claude-haiku-5-5',
        content: [toolUse('Read', { file_path: '/x/.claude/skills/git/SKILL.md' })],
      }),
    ),
  )
  await env.put(
    `.claude/projects/demo/${id}/subagents/agent-a.meta.json`,
    JSON.stringify({ agentType: 'git', description: DECOY }),
  )
}

describe('collect', () => {
  it('counts messages once, splits agents and skips damaged lines', async () => {
    await richSession()
    const result = await collect(env.config())
    expect(result).toMatchObject({ sessions: 1, written: 1, skippedLines: 1 })
    expect(result.badLines[0]).toMatch(/s1\.jsonl:10$/)

    const [summary] = await readSummaries(data())
    const detail = buildSessionDetail(summary!, [])
    expect(detail.title).toBe('Invented title')
    expect(detail.prs).toHaveLength(1)
    expect(detail.tokens).toMatchObject({ input: 4000, output: 400 })
    expect(detail.unpricedModels).toEqual([{ model: 'claude-future-9', tokens: 1100 }])
    const agents = buildAgents([summary!], ALL, NOW).agents
    expect(agents.find((a) => a.agent === 'git')).toMatchObject({ launches: 1, models: ['claude-haiku-5-5'] })
    expect(agents.find((a) => a.agent === 'main')).toMatchObject({ launches: null })
  })

  it('counts each skill invocation once and lists unused ones with zero uses', async () => {
    await richSession()
    await collect(env.config())
    const skills = buildSkills(await readSummaries(data()), await readCatalog(data()), ['caveman'], ALL, NOW)
    const uses = Object.fromEntries(skills.chosen.map((s) => [s.name, s.uses]))
    expect(uses).toEqual({ pm: 1, git: 1, unused: 0 })
    expect(skills.mandatory.map((s) => s.name)).toEqual(['caveman'])
  })

  it('never stores message text, code, tool results or agent descriptions', async () => {
    await richSession()
    await collect(env.config())
    for (const file of await readdir(data(), { recursive: true })) {
      const path = join(data(), file)
      if ((await stat(path)).isFile()) expect(await readFile(path, 'utf8')).not.toContain(DECOY)
    }
  })

  it('keeps data private to the user', async () => {
    await richSession()
    await collect(env.config())
    expect((await stat(data())).mode & 0o777).toBe(0o700)
    expect((await stat(join(data(), 'sessions/s1.json'))).mode & 0o777).toBe(0o600)
  })

  it('does not rewrite anything on a second run', async () => {
    await richSession()
    await collect(env.config())
    const before = (await stat(join(data(), 'sessions/s1.json'))).mtimeMs
    expect((await collect(env.config())).written).toBe(0)
    expect((await stat(join(data(), 'sessions/s1.json'))).mtimeMs).toBe(before)
  })

  it('keeps sessions and subagents whose logs were deleted', async () => {
    await richSession()
    await collect(env.config())
    await rm(join(env.home, '.claude/projects/demo/s1'), { recursive: true })
    await main('s1', user(DAY, 'x'), assistant(DAY, 'm9'))
    await collect(env.config())
    let [summary] = await readSummaries(data())
    expect(summary!.parts['subagents/agent-a.jsonl']).toBeDefined()

    await rm(join(env.home, '.claude/projects'), { recursive: true })
    await collect(env.config())
    ;[summary] = await readSummaries(data())
    expect(summary!.id).toBe('s1')
  })

  it('does not count messages copied into a forked session twice', async () => {
    await main('s1', assistant(DAY, 'm1'))
    await collect(env.config())
    await main('s2', assistant(DAY, 'm1'), assistant(DAY, 'm2'))
    await collect(env.config())
    const total = buildAgents(await readSummaries(data()), ALL, NOW).total
    expect(total.tokens.input).toBe(2000)
  })

  it('names plugin skills and records who preloads a skill', async () => {
    const plugin = join(env.home, '.claude/plugins/cache/m/kit/1')
    await env.put('.claude/plugins/cache/m/kit/1/skills/group/tdd/SKILL.md', 'x')
    await env.put('.claude/settings.json', JSON.stringify({ enabledPlugins: { 'kit@m': true } }))
    await env.put(
      '.claude/plugins/installed_plugins.json',
      JSON.stringify({ plugins: { 'kit@m': [{ installPath: plugin }] } }),
    )
    await env.put('.claude/agents/coder.md', '---\nname: coder\nskills:\n  - code\n---\n')
    await collect(env.config())
    expect(await readCatalog(data())).toEqual({ skills: ['kit:tdd'], preloadedBy: { code: ['coder'] } })
  })

  it('starts empty without any Claude folder', async () => {
    await rm(join(env.home, '.claude'), { recursive: true })
    expect(await collect(env.config())).toMatchObject({ sessions: 0, written: 0 })
  })
})

describe('resolveProject', () => {
  const home = () => env.home

  it('groups worktrees with their repository', async () => {
    await mkdir(join(env.home, 'git/demo/.git/worktrees/fix'), { recursive: true })
    await env.put('git/demo-fix/.git', `gitdir: ${env.home}/git/demo/.git/worktrees/fix\n`)
    await mkdir(join(env.home, 'git/demo-fix/tests'), { recursive: true })
    expect(resolveProject(join(env.home, 'git/demo-fix/tests'), home(), 'fix').project).toBe('demo')
    // Removed worktree: recognised by its sibling name.
    expect(resolveProject(join(env.home, 'git/demo-gone'), home(), 'gone').project).toBe('demo')
    expect(resolveProject(join(env.home, 'git/demo-gone'), home(), 'main').project).toBe('demo-gone')
  })

  it('marks temporary and scratch folders as tests', () => {
    for (const cwd of ['/private/tmp/x/scratchpad/app', '/tmp/app', '/var/folders/a/b']) {
      expect(resolveProject(cwd, '/home/nobody', null)).toMatchObject({ project: 'Pruebas', isTest: true })
    }
  })

  it('does not use the home folder name as a project', () => {
    expect(resolveProject('/home/nobody', '/home/nobody', null).project).toBe('Inicio')
  })

  it('follows a symlinked skill folder', async () => {
    await env.put('repo/skills/linked/SKILL.md', 'x')
    await mkdir(join(env.home, '.claude/skills'), { recursive: true })
    await symlink(join(env.home, 'repo/skills/linked'), join(env.home, '.claude/skills/linked'))
    await writeFile(join(env.home, '.claude/CLAUDE.md'), '')
    await collect(env.config())
    expect((await readCatalog(data())).skills).toEqual(['linked'])
  })
})
