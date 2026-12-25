import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_STABLE_DEFECTS_PER_PR } from '@harness-dashboard/shared'
import type { LearningsFiles } from './learnings'

export interface Config {
  home: string
  claudeDir: string
  dataDir: string
  vaultDir: string | null
  /** Target of the usage digest, or null when disabled or without a vault. */
  digestFile: string | null
  mandatorySkills: string[]
  /** The table of defects per pull request that the harness writes. */
  defectsFile: string
  stableDefectsPerPr: number
  /** The lessons of coder and qa and the routes of the router, which the harness writes too. */
  learningsFiles: LearningsFiles
}

const PROJECT_CONFIG = fileURLToPath(new URL('../../../config.json', import.meta.url))

function readText(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const home = env.HOME || homedir()
  const expand = (p: string) => resolve(p.replace(/^~(?=\/|$)/, home))
  const claudeDir = expand(env.HARNESS_DASHBOARD_CLAUDE_DIR || env.CLAUDE_CONFIG_DIR || join(home, '.claude'))
  const dataDir = expand(env.HARNESS_DASHBOARD_DATA_DIR || join(home, '.local/share/harness-dashboard'))

  const block = /claude-harness:start([\s\S]*?)claude-harness:end/.exec(readText(join(claudeDir, 'CLAUDE.md')))
  const fromBlock = block ? /^- Vault: `([^`]+)`/m.exec(block[1]!)?.[1] : undefined
  const vaultPath = env.HARNESS_DASHBOARD_VAULT_DIR || fromBlock
  const vaultDir = vaultPath ? expand(vaultPath) : null

  const digest = env.HARNESS_DASHBOARD_DIGEST
  const digestFile =
    digest === 'off' || !vaultDir
      ? null
      : digest
        ? expand(digest)
        : join(vaultDir, 'Proyectos/harness-dashboard/Resumen de uso.md')

  let mandatorySkills = ['caveman', 'router']
  let stableDefectsPerPr = DEFAULT_STABLE_DEFECTS_PER_PR
  try {
    const project = JSON.parse(readText(PROJECT_CONFIG))
    mandatorySkills = project.mandatorySkills ?? mandatorySkills
    if (typeof project.stableDefectsPerPr === 'number' && project.stableDefectsPerPr >= 0) {
      stableDefectsPerPr = project.stableDefectsPerPr
    }
  } catch {
    // Missing or damaged project config: keep the defaults.
  }
  const defectsFile = vaultDir
    ? join(vaultDir, 'Aprendizajes/Agentes/Defectos.md')
    : join(home, '.config/claude-harness/agentes/Defectos.md')
  const learnings = vaultDir ? join(vaultDir, 'Aprendizajes') : join(home, '.config/claude-harness')
  const agents = join(learnings, vaultDir ? 'Agentes' : 'agentes')
  const learningsFiles = {
    coder: join(agents, 'coder.md'),
    qa: join(agents, 'qa.md'),
    routes: join(learnings, 'Enrutado.md'),
  }
  return { home, claudeDir, dataDir, vaultDir, digestFile, mandatorySkills, defectsFile, stableDefectsPerPr, learningsFiles }
}
