import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  GENERIC_AGENT,
  MAIN_AGENT,
  buildOverview,
  buildSessions,
  buildSkills,
  firstDay,
  hasActivity,
  localDay,
  realSessions,
  type Amount,
  type Catalog,
  type Filters,
  type SessionSummary,
} from '@harness-dashboard/shared'
import type { Config } from './config'
import { readCatalog, readSummaries, writeAtomic } from './storage'

const number = (n: number, digits = 0) =>
  new Intl.NumberFormat('es-ES', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n)
const tokens = (n: number) => (n >= 1e6 ? `${number(n / 1e6, 1)} M` : n >= 1e3 ? `${number(n / 1e3)} k` : number(n))
const usd = (n: number | null) => (n === null ? 'sin precio' : `${number(n, 2)} US$`)
const cell = (s: string) => s.replace(/[|\n\r[\]<>]/g, ' ')

function table(head: string[], rows: string[][]): string {
  if (rows.length === 0) return 'Sin datos.'
  return [head, head.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n')
}

const agentName = (agent: string) =>
  agent === MAIN_AGENT ? 'Sesión principal' : agent === GENERIC_AGENT ? 'Agente genérico' : agent

const spend = (name: string, row: Amount & { sharePercentage: number | null }) => [
  name,
  usd(row.costUsd),
  tokens(row.totalTokens),
  row.sharePercentage === null ? 'sin precio' : `${number(row.sharePercentage, 1)} %`,
]

/**
 * One page for Claude to read. Built only from names, dates and figures: never
 * titles, report text, messages, paths or PR links.
 */
export function renderDigest(
  all: SessionSummary[],
  catalog: Catalog,
  mandatory: string[],
  now = new Date(),
): string {
  const sessions = all.filter(hasActivity)
  const filters = (period: Filters['period']): Filters => ({ period, project: null, includeTests: false })
  const out = [
    '---',
    'tipo: resumen',
    `generado: ${localDay(now)}`,
    '---',
    '',
    '# Resumen de uso',
    '',
    'Coste equivalente: precio de lista de la API, no lo pagado ni el % de cuota. Las sesiones de prueba quedan fuera.',
  ]

  for (const [period, label] of [
    ['7d', 'Últimos 7 días'],
    ['30d', 'Últimos 30 días'],
  ] as const) {
    const o = buildOverview(sessions, filters(period), now)
    const unpriced = o.total.unpricedTokens ? `, más ${tokens(o.total.unpricedTokens)} tokens sin precio` : ''
    out.push(
      '',
      `## ${label}`,
      '',
      `Total: ${usd(o.total.costUsd)}, ${tokens(o.total.totalTokens)} tokens${unpriced}. ` +
        `Pruebas ocultas: ${o.tests.sessions} sesiones, ${usd(o.tests.costUsd)} (${number(o.tests.sharePercentage, 1)} % del total con ellas).`,
      '',
      table(
        ['Agente', 'Coste', 'Tokens', 'Parte'],
        o.agents.map((a) => spend(agentName(a.agent), a)),
      ),
    )
    const generic = o.agents.find((a) => a.agent === GENERIC_AGENT)?.bySkill
    if (generic) {
      out.push(
        '',
        `${agentName(GENERIC_AGENT)} por skill:`,
        '',
        table(
          ['Skill', 'Coste', 'Tokens', 'Parte'],
          generic.map((s) => spend(s.label, s)),
        ),
      )
    }
    out.push(
      '',
      table(
        ['Modelo', 'Coste', 'Tokens', 'Parte'],
        o.models.map((m) => spend(m.model, m)),
      ),
    )
    if (o.unattributedUsd > 0) {
      out.push('', `De ese total, ${usd(o.unattributedUsd)} no los asigna Claude Code a ningún agente.`)
    }
  }

  const skills = buildSkills(sessions, catalog, mandatory, filters('30d'), now)
  const names = (list: { name: string }[]) => list.map((s) => cell(s.name)).join(', ') || 'ninguna'
  const installed = skills.chosen.filter((s) => s.installed)
  out.push(
    '',
    '## Skills (30 días)',
    '',
    table(
      ['Skill', 'Usos', 'Sesiones'],
      skills.chosen.filter((s) => s.uses > 0).map((s) => [s.name, number(s.uses), number(s.sessions)]),
    ),
    '',
    `Obligatorias (usos / sesiones): ${skills.mandatory.map((s) => `${s.name} ${s.uses} / ${s.sessions}`).join(', ') || 'ninguna'}.`,
    `Instaladas sin uso: ${names(installed.filter((s) => s.uses === 0))}.`,
    `Candidatas a revisar: ${names(installed.filter((s) => s.status === 'candidate'))}.`,
  )
  const unknown = installed.filter((s) => s.status === 'unknown')
  if (unknown.length) out.push(`No se puede saber (las precarga un agente): ${names(unknown)}.`)
  if (skills.daysOfData < skills.reviewWindowDays) {
    // A day counter would change the note every day without any new data.
    out.push(
      `Datos insuficientes para proponer retiradas: hacen falta ${skills.reviewWindowDays} días y hay datos desde ${firstDay(realSessions(sessions)) ?? 'hoy'}.`,
    )
  }

  const top = buildSessions(sessions, filters('30d'), now)
    // Only what was spent inside the period, not the whole life of the session.
    .sessions.filter((s) => (s.periodCostUsd ?? 0) > 0)
    .sort((a, b) => b.periodCostUsd! - a.periodCostUsd!)
    .slice(0, 5)
  out.push(
    '',
    '## Sesiones más caras (30 días)',
    '',
    table(
      ['Fecha', 'Proyecto', 'Coste'],
      top.map((s) => [s.periodFirstDay, s.project, usd(s.periodCostUsd)]),
    ),
    '',
  )
  return out.join('\n')
}

const withoutDate = (note: string) => note.replace(/^generado: .*$/m, '')

/**
 * Writes the digest when its data changed. The periodic run also waits for a new
 * day. Returns true if the file was written.
 */
export async function writeDigest(config: Config, periodic = false, now = new Date()): Promise<boolean> {
  const target = config.digestFile
  if (!target || !config.vaultDir) return false
  const vault = await stat(config.vaultDir).catch(() => null)
  if (!vault?.isDirectory()) return false

  const current = await readFile(target, 'utf8').catch(() => null)
  if (periodic && current?.includes(`\ngenerado: ${localDay(now)}\n`)) return false
  const note = renderDigest(
    await readSummaries(config.dataDir),
    await readCatalog(config.dataDir),
    config.mandatorySkills,
    now,
  )
  if (current !== null && withoutDate(current) === withoutDate(note)) return false
  await mkdir(dirname(target), { recursive: true })
  await writeAtomic(target, note, 0o644)
  return true
}
