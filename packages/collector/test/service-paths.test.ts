import { execFile } from 'node:child_process'
import { chmod, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { installService, uninstallService } from '../src/service'

// A temporary HOME with spaces and a fake launchctl: nothing is ever loaded.
const run = promisify(execFile)
const root = await mkdtemp(join(tmpdir(), 'hd service '))
afterAll(() => rm(root, { recursive: true, force: true }))

describe('service with paths that have spaces', () => {
  it('writes a valid plist without the token and removes it', async () => {
    const home = join(root, 'Ana & Pruebas')
    const tokenFile = join(home, 'my secrets/ingest token')
    const token = 'invented-token-'.repeat(4)
    await mkdir(join(home, 'my secrets'), { recursive: true })
    await writeFile(tokenFile, token)
    await chmod(tokenFile, 0o600)
    const calls: string[][] = []
    const options = {
      env: {
        HOME: home,
        HARNESS_DASHBOARD_SYNC_URL: 'https://panel.example.com',
        HARNESS_DASHBOARD_INGEST_TOKEN: token,
        HARNESS_DASHBOARD_INGEST_TOKEN_FILE: '~/my secrets/ingest token',
        HARNESS_DASHBOARD_DATA_DIR: join(home, 'data <dir>'),
      },
      platform: 'darwin' as const,
      uid: 501,
      launchctl: async (args: string[]) => void calls.push(args),
    }
    const { plist } = await installService(options)
    await installService(options)
    const text = await readFile(plist, 'utf8')
    expect(text).not.toContain(token)
    if (process.platform === 'darwin') {
      await run('plutil', ['-lint', plist])
      const { stdout } = await run('plutil', ['-convert', 'json', '-o', '-', plist])
      const parsed = JSON.parse(stdout)
      expect(parsed.EnvironmentVariables.HARNESS_DASHBOARD_INGEST_TOKEN_FILE).toBe(tokenFile)
      expect(parsed.EnvironmentVariables.HARNESS_DASHBOARD_DATA_DIR).toBe(join(home, 'data <dir>'))
      expect(parsed.StandardOutPath).toBe(join(home, 'data <dir>/service.log'))
    }
    expect(calls.filter((c) => c[0] === 'bootstrap')).toEqual([
      ['bootstrap', 'gui/501', plist],
      ['bootstrap', 'gui/501', plist],
    ])
    expect(await uninstallService(options)).toBe(true)
    await expect(stat(plist)).rejects.toThrow()
  })
})
