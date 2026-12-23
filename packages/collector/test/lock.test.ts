import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LockedError, withLock } from '../src/lock'

let dir: string
beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), 'hd-lock-'))))
afterEach(() => rm(dir, { recursive: true, force: true }))

const lock = () => join(dir, 'collect.lock')

describe('lock', () => {
  it('lets one holder in at a time and always releases', async () => {
    let running = 0
    let most = 0
    const work = async () => {
      most = Math.max(most, ++running)
      await new Promise((done) => setTimeout(done, 30))
      running--
    }
    await Promise.all([1, 2, 3].map(() => withLock(dir, 'collect', work, 5000)))
    expect(most).toBe(1)
    await expect(withLock(dir, 'collect', () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    expect(await readdir(dir)).toEqual([])
  })

  it('refuses while a live process holds it', async () => {
    await writeFile(lock(), String(process.pid))
    await expect(withLock(dir, 'collect', async () => 1)).rejects.toThrow(LockedError)
  })

  it('takes over the lock of a dead process or an old one', async () => {
    const { pid } = spawnSync(process.execPath, ['-e', ''])
    await writeFile(lock(), String(pid))
    expect(await withLock(dir, 'collect', async () => 1)).toBe(1)
    await writeFile(lock(), String(process.pid))
    await utimes(lock(), new Date(0), new Date(0))
    expect(await withLock(dir, 'collect', async () => 2, 0, 100)).toBe(2)
    expect(await readdir(dir)).toEqual([])
  })

  it('leaves an old lock to a live owner that beats again, as after a sleep', async () => {
    await writeFile(lock(), String(process.pid))
    await utimes(lock(), new Date(0), new Date(0))
    const wake = setTimeout(() => void utimes(lock(), new Date(), new Date()), 50)
    await expect(withLock(dir, 'collect', async () => 1, 0, 200)).rejects.toThrow(LockedError)
    clearTimeout(wake)
  })

  it('does not delete a lock that is no longer its own', async () => {
    await withLock(dir, 'collect', () => writeFile(lock(), 'another holder'))
    expect(await readFile(lock(), 'utf8')).toBe('another holder')
  })
})
