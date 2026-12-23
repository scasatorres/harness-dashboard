import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { test as base, expect } from '@playwright/test'

export { expect }

// Everything here is invented.
const ago = (days: number, hour = 10) => {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hour, 0, 0, 0)
  // "Today" must never be in the future.
  return new Date(Math.min(d.getTime(), Date.now() - 60_000)).toISOString()
}

export const HOSTILE = [
  '# Informe inventado',
  '',
  'Texto **normal** del informe.',
  '',
  '<script>window.__pwned = 1</script>',
  '<img src="x" onerror="window.__pwned = 2">',
  '<iframe src="https://example.com"></iframe>',
  '![pixel](https://example.com/pixel.png)',
  '[malo](javascript:window.__pwned=3)',
  '[dato](data:text/html,<script>alert(1)</script>)',
  '[archivo](file:///etc/hosts)',
  '[relativo](/api/meta)',
  '[bueno](https://example.com/ok)',
].join('\n')

interface Spec {
  id: string
  days: number
  title: string
  cwd: string
  model: string
  extra?: object[]
  content?: object[]
  raw?: string[]
}

const SESSIONS: Spec[] = [
  {
    id: 'alfa', days: 1, title: 'Sesión alfa inventada', cwd: '/home/nobody/demo', model: 'claude-opus-4-8',
    content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'alpha-skill' } }],
    extra: [
      {
        type: 'cost-state', totalCostUSD: 50,
        modelUsage: { 'claude-opus-4-8': { inputTokens: 2_000_000, outputTokens: 100_000, cacheReadInputTokens: 0, costUSD: 50 } },
      },
      { type: 'pr-link', prNumber: 7, prUrl: 'javascript:alert(1)', prRepository: 'demo/demo' },
    ],
    raw: ['esto no es json {'],
  },
  { id: 'sinprecio', days: 2, title: 'Sesión modelo raro', cwd: '/home/nobody/demo', model: 'claude-inventado-9' },
  { id: 'veinte', days: 20, title: 'Sesión de hace veinte días', cwd: '/home/nobody/otro', model: 'claude-sonnet-5-6' },
  { id: 'vieja', days: 60, title: 'Sesión antigua', cwd: '/home/nobody/otro', model: 'claude-haiku-4-5' },
  { id: 'prueba', days: 1, title: 'Sesión de prueba', cwd: '/private/tmp/scratch', model: 'claude-sonnet-5-6' },
]

export function seedHome(home: string, { empty = false, days = 60 } = {}) {
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), text)
  }
  mkdirSync(join(home, 'data'), { recursive: true })
  if (empty) return
  for (const s of SESSIONS.filter((x) => x.days <= days)) {
    const base = { timestamp: ago(s.days), cwd: s.cwd, gitBranch: 'main', sessionId: s.id }
    const reply = (id: string, model: string, content: object[] = []) => ({
      ...base, type: 'assistant',
      message: { id, model, content, usage: { input_tokens: 1_000_000, output_tokens: 50_000 } },
    })
    const lines = [
      { ...base, type: 'user', message: { role: 'user', content: 'hola' } },
      reply(`${s.id}-1`, s.model, s.content),
      { type: 'ai-title', aiTitle: s.title },
      ...(s.extra ?? []),
    ].map((l) => JSON.stringify(l))
    const dir = `.claude/projects/${s.cwd.split('/').pop()}`
    put(`${dir}/${s.id}.jsonl`, [...lines, ...(s.raw ?? [])].join('\n') + '\n')
    if (s.id === 'alfa') {
      put(`${dir}/${s.id}/subagents/agent-1.jsonl`, JSON.stringify(reply('alfa-sub', 'claude-sonnet-5-6')) + '\n')
      put(`${dir}/${s.id}/subagents/agent-1.meta.json`, JSON.stringify({ agentType: 'coder' }))
    }
  }
  for (const name of ['alpha-skill', 'idle-skill', 'pre-skill', 'caveman', 'router'])
    put(`.claude/skills/${name}/SKILL.md`, `---\nname: ${name}\n---\n`)
  put('.claude/agents/coder.md', '---\nname: coder\nskills:\n  - pre-skill\n---\n')
  put('vault/Proyectos/claude-harness/Informes/alfa.md', `---\ntipo: informe\n---\nsesion: alfa\n\n${HOSTILE}\n`)
}

/** Rewrites the quota readings: used % and seconds left, for each window. */
export function setQuota(home: string, five?: [number, number], seven?: [number, number]) {
  const now = Math.floor(Date.now() / 1000)
  const win = (w?: [number, number]) => w && { usedPercentage: w[0], resetsAt: now + w[1] }
  const file = join(home, 'data/quota.jsonl')
  writeFileSync(file, '')
  if (five || seven)
    appendFileSync(file, JSON.stringify({ at: now - 7200, fiveHour: win(five), sevenDay: win(seven) }) + '\n')
}

export async function startServer(port: number, options: { empty?: boolean; vault?: boolean; days?: number; seed?: (home: string) => void; env?: Record<string, string> } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'hd-e2e-seed-'))
  seedHome(home, { ...options, empty: options.empty || !!options.seed })
  options.seed?.(home)
  const url = `http://127.0.0.1:${port}`
  const up = () => fetch(`${url}/api/meta`).then(() => true, () => false)
  if (await up()) throw new Error(`port ${port} is in use`)
  const root = fileURLToPath(new URL('..', import.meta.url))
  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/start.ts'], {
    cwd: root,
    stdio: 'ignore',
    env: {
      ...process.env,
      HOME: home,
      HARNESS_DASHBOARD_CLAUDE_DIR: join(home, '.claude'),
      HARNESS_DASHBOARD_DATA_DIR: join(home, 'data'),
      HARNESS_DASHBOARD_VAULT_DIR: options.vault === false ? '' : join(home, 'vault'),
      HARNESS_DASHBOARD_DIGEST: 'off',
      HARNESS_DASHBOARD_PORT: String(port),
      HARNESS_DASHBOARD_NO_OPEN: '1',
      ...options.env,
    },
  })
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((done) => child.once('exit', done))
      child.kill()
      await exited
    }
    rmSync(home, { recursive: true, force: true })
  }
  try {
    await expect.poll(up, { timeout: 15_000 }).toBe(true)
  } catch (error) {
    await stop()
    throw error
  }
  return { url, home, stop }
}

type Server = Awaited<ReturnType<typeof startServer>>

export const test = base.extend<{ quota: void }, { server: Server }>({
  server: [
    async ({}, use, info) => {
      const server = await startServer(4400 + info.parallelIndex)
      await use(server)
      await server.stop()
    },
    { scope: 'worker' },
  ],
  // 5 h: 80 % used, 4 h left (above pace). Week: already reset.
  quota: [async ({ server }, use) => { setQuota(server.home, [80, 4 * 3600], [40, -3600]); await use() }, { auto: true }],
  baseURL: async ({ server }, use) => use(server.url),
})
