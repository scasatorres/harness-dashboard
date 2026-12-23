import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { safeUrl } from '../src/lib/markdown'
import { paceOf } from '../src/lib/quota'

const root = fileURLToPath(new URL('../../..', import.meta.url))

describe('repository', () => {
  it('holds no real user paths, tracked or new', () => {
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' })
      .split('\0')
      .filter((f) => f && f !== 'package-lock.json')
    const user = userInfo().username
    // CI users are generic names that appear in ordinary text.
    const needles = process.env.CI ? [homedir() + '/'] : [homedir(), '/Users/' + user, '/home/' + user]
    const found = files.filter((f) => {
      let text = ''
      try {
        text = readFileSync(join(root, f), 'utf8')
      } catch {
        return false
      }
      return needles.some((n) => text.includes(n))
    })
    expect(found).toEqual([])
  })
})

describe('limits', () => {
  it('pace changes only beyond 5 points', () => {
    expect([paceOf(55, 50), paceOf(55.1, 50), paceOf(45, 50), paceOf(44.9, 50)]).toEqual(['on', 'above', 'on', 'under'])
  })
  it('links only to the web', () => {
    for (const url of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,x', 'file:///x', '//example.com'])
      expect(safeUrl(url), url).toBeUndefined()
  })
})
