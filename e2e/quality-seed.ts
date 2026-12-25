import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Everything here is invented.
export const LONG = 'plataforma-de-reservas-para-talleres-de-ceramica-y-grabado-beta'
export const HEAD = '| Fecha | Proyecto | PR | coder | qa | Origen |\n|---|---|---|---|---|---|'
const at = (ago: number) => new Date(Date.now() - ago * 86_400_000 - 3_600_000)
const url = (project: string, n: number) => `https://github.com/ejemplo/${project}/pull/${n}`

/** [days ago, project, number, coder, qa] */
export const ROWS: [number, string, number, string, string][] = [
  [1, 'taller', 1, '0/0/2', '—'],
  [1, 'taller', 2, '1/0/0', '0/0/0'],
  [2, 'taller', 3, '—', '0/1/0'],
  [2, 'taller', 4, '—', '—'],
  [3, 'taller', 5, '0/0/0', '0/0/0'],
  [1, 'reservas', 1, '2/1/0', '—'],
  [2, 'reservas', 2, '0/0/1', '—'],
  [3, 'reservas', 3, '0/0/0', '—'],
  [20, LONG, 1, '0/0/0', '0/0/0'],
  [20, LONG, 2, '0/0/0', '—'],
  [60, 'taller', 6, '3/2/0', '—'],
  [1, 'sin-agentes', 1, '—', '—'],
]

export interface Work {
  id: string
  project: string
  /** Days ago. */
  days: number
  /** Replies of each subagent; every reply costs the same with the same model. */
  agents: Record<string, number>
  model?: Record<string, string>
  cwd?: string
  junk?: boolean
}

export function put(home: string, path: string, content: string) {
  mkdirSync(dirname(join(home, path)), { recursive: true })
  writeFileSync(join(home, path), content)
}

/** 1M input and 50k output tokens of Opus 4.8 per reply: 6,25 US$ at list price. */
export function session(home: string, w: Work) {
  const base = { timestamp: at(w.days).toISOString(), cwd: w.cwd ?? `/home/nobody/${w.project}`, sessionId: w.id }
  const reply = (id: string, model = 'claude-opus-4-8') =>
    JSON.stringify({ ...base, type: 'assistant', message: { id, model, role: 'assistant', content: [], usage: { input_tokens: 1_000_000, output_tokens: 50_000 } } })
  const dir = `.claude/projects/${w.project}/${w.id}`
  put(home, `${dir}.jsonl`, reply(w.id) + '\n' + (w.junk ? 'esto no es json {\n' : ''))
  Object.entries(w.agents).forEach(([agent, replies], i) => {
    put(home, `${dir}/subagents/agent-${i}.jsonl`, Array.from({ length: replies }, (_, n) => reply(`${w.id}-${agent}-${n}`, w.model?.[agent])).join('\n') + '\n')
    put(home, `${dir}/subagents/agent-${i}.meta.json`, JSON.stringify({ agentType: agent }))
  })
}

export function seedLog(home: string, rows = ROWS) {
  const lines = rows.map(([ago, p, n, coder, qa]) =>
    `| ${at(ago).toLocaleDateString('sv')} | ${p} | ${url(p, n)} | ${coder} | ${qa} | anotada |`)
  put(home, 'vault/Aprendizajes/Agentes/Defectos.md', [HEAD, ...lines, ''].join('\n'))
}
