import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { Catalog } from '@harness-dashboard/shared'

async function list(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

async function text(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

async function json(path: string): Promise<any> {
  try {
    return JSON.parse((await text(path)) ?? 'null')
  } catch {
    return null
  }
}

const isSkill = (dir: string) =>
  stat(join(dir, 'SKILL.md')).then(
    () => true,
    () => false,
  )

async function skillDirs(dir: string, depth: number): Promise<string[]> {
  const found: string[] = []
  for (const name of await list(dir)) {
    const child = join(dir, name)
    if (await isSkill(child)) found.push(child)
    else if (depth > 1) found.push(...(await skillDirs(child, depth - 1)))
  }
  return found
}

/** Skills listed in an agent's frontmatter, inline or as a YAML list. */
export function preloadedSkills(markdown: string): string[] {
  const front = /^---\n([\s\S]*?)\n---/.exec(markdown)?.[1]
  if (!front) return []
  const match = /^skills:[ \t]*(.*)((?:\n[ \t]*-[ \t]*.+)*)/m.exec(front)
  if (!match) return []
  const inline = match[1]!.replace(/[[\]]/g, '').split(',')
  const items = match[2]!.split('\n').map((l) => l.replace(/^[ \t]*-/, ''))
  return [...inline, ...items].map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
}

/**
 * Catalog names meant by a skill in an agent's frontmatter: the agent's own
 * plugin first, then the exact name, then any plugin that has it (if several do,
 * which one is preloaded cannot be known).
 */
function installedNames(name: string, prefix: string, skills: Set<string>): string[] {
  if (prefix && skills.has(prefix + name)) return [prefix + name]
  if (skills.has(name)) return [name]
  const matches = [...skills].filter((s) => s.endsWith(`:${name}`))
  return matches.length > 0 ? matches : [name]
}

export async function readInstalledCatalog(claudeDir: string): Promise<Catalog> {
  const skills = new Set((await skillDirs(join(claudeDir, 'skills'), 1)).map((d) => basename(d)))
  const agentDirs: { dir: string; prefix: string }[] = [{ dir: join(claudeDir, 'agents'), prefix: '' }]

  const enabled = (await json(join(claudeDir, 'settings.json')))?.enabledPlugins ?? {}
  const installed = (await json(join(claudeDir, 'plugins/installed_plugins.json')))?.plugins ?? {}
  for (const [id, installs] of Object.entries<any>(installed)) {
    const root: unknown = installs?.[0]?.installPath
    if (!enabled[id] || typeof root !== 'string') continue
    const plugin = id.split('@')[0]!
    const declared = (await json(join(root, '.claude-plugin/plugin.json')))?.skills
    const dirs: string[] = Array.isArray(declared)
      ? declared.map((d: string) => resolve(root, d))
      : await skillDirs(join(root, 'skills'), 2)
    for (const dir of dirs) if (await isSkill(dir)) skills.add(`${plugin}:${basename(dir)}`)
    agentDirs.push({ dir: join(root, 'agents'), prefix: `${plugin}:` })
  }

  // A map: a skill may be called like a property of every object, such as `constructor`.
  const preloadedBy = new Map<string, string[]>()
  for (const { dir, prefix } of agentDirs) {
    for (const file of (await list(dir)).filter((f) => f.endsWith('.md')).sort()) {
      for (const name of preloadedSkills((await text(join(dir, file))) ?? '')) {
        for (const skill of installedNames(name, prefix, skills)) {
          preloadedBy.set(skill, [...(preloadedBy.get(skill) ?? []), prefix + file.slice(0, -3)])
        }
      }
    }
  }
  return { skills: [...skills].sort(), preloadedBy: Object.fromEntries(preloadedBy) }
}
