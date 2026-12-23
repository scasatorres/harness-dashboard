import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { TEST_PROJECT } from '@harness-dashboard/shared'

export interface Project {
  project: string
  isTest: boolean
  projectFromGit: boolean
}

const within = (path: string, root: string) => path === root || path.startsWith(root + sep)

export function isTestPath(cwd: string, home: string): boolean {
  if (/\/scratch(pad|-workspaces)(\/|$)/.test(cwd)) return true
  // A temporary HOME (tests of the dashboard itself) does not turn its projects into tests.
  if (within(cwd, home)) return false
  return ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders', tmpdir()].some((root) => within(cwd, root))
}

/** Main repository of a folder inside a Git repository or worktree. */
function gitRoot(cwd: string, home: string): string | null {
  for (let dir = cwd; dir !== dirname(dir) && dir !== home; dir = dirname(dir)) {
    const dotGit = join(dir, '.git')
    if (!existsSync(dotGit)) continue
    if (statSync(dotGit).isDirectory()) return dir
    const gitDir = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf8'))?.[1]
    const main = gitDir ? /^(.*)\/\.git\/worktrees\/[^/]+$/.exec(resolve(dir, gitDir.trim()))?.[1] : undefined
    return main ?? dir
  }
  return null
}

/** A deleted folder named "<repo>-<suffix>" next to <repo> is taken as its removed worktree. */
function removedWorktreeOf(cwd: string, home: string, gitBranch: string | null): string | null {
  if (!gitBranch || gitBranch === 'main' || gitBranch === 'master') return null
  for (let dir = cwd; dir !== dirname(dir) && dir !== home; dir = dirname(dir)) {
    if (existsSync(dir)) continue
    let siblings: string[]
    try {
      siblings = readdirSync(dirname(dir))
    } catch {
      continue
    }
    const name = basename(dir)
    const repo = siblings
      .filter((s) => name.startsWith(`${s}-`) && existsSync(join(dirname(dir), s, '.git')))
      .sort((a, b) => b.length - a.length)[0]
    if (repo) return join(dirname(dir), repo)
  }
  return null
}

export function resolveProject(cwd: string | null, home: string, gitBranch: string | null): Project {
  if (!cwd) return { project: 'Sin proyecto', isTest: false, projectFromGit: false }
  if (isTestPath(cwd, home)) return { project: TEST_PROJECT, isTest: true, projectFromGit: false }
  const root = gitRoot(cwd, home)
  if (root) return { project: basename(root), isTest: false, projectFromGit: true }
  // The home folder is named after the user: give it a neutral name.
  const folder = removedWorktreeOf(cwd, home, gitBranch) ?? cwd
  return { project: folder === home ? 'Inicio' : basename(folder), isTest: false, projectFromGit: false }
}
