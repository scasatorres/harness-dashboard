import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../../', import.meta.url))
// What git would publish: tracked plus untracked and not ignored.
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root })
  .toString()
  .split('\0')
  .filter((f) => f && existsSync(join(root, f)))

const offenders = (pattern: RegExp) =>
  files.flatMap((f) =>
    readFileSync(join(root, f), 'utf8')
      .split('\n')
      .flatMap((line, i) => (pattern.test(line) ? [`${f}:${i + 1}`] : [])),
  )

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

describe('repository content', () => {
  it('has no path or name of the current user', () => {
    // Skipped names that would match ordinary words, such as the CI account.
    const names = [homedir(), ...(userInfo().username.length > 6 ? [userInfo().username] : [])]
    expect(offenders(new RegExp(names.map(escape).join('|')))).toEqual([])
  })

  it('has no personal home or vault path', () => {
    expect(offenders(/\/Users\/[a-z]|~\/Obsidian|Obsidian Vault\//)).toEqual([])
  })

  it('ships no collected data', () => {
    expect(files.filter((f) => /(^|\/)(sessions\/.*\.json|quota\.jsonl|catalog\.json|Resumen de uso\.md)$|\.jsonl$/.test(f))).toEqual([])
  })
})
