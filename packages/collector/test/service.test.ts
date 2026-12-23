import { chmod, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installService, uninstallService } from '../src/service'
import { tempHome } from './fixtures'

// A temporary HOME and a fake launchctl: nothing is ever loaded.
const TOKEN = 'invented-token-'.repeat(4)
let home: Awaited<ReturnType<typeof tempHome>>
let calls: string[][]
let loaded: boolean
let failures: number

const launchctl = async (args: string[]) => {
  calls.push(args)
  const [verb] = args
  if (verb === 'bootstrap') {
    if (failures-- > 0) throw new Error('Input/output error')
    loaded = true
  } else if (verb === 'bootout') {
    if (!loaded) throw new Error('No such process')
    loaded = false
  } else if (!loaded) throw new Error('not found')
}

const options = (env: NodeJS.ProcessEnv = {}) => ({
  env: { HOME: home.home, HARNESS_DASHBOARD_SYNC_URL: 'https://panel.example.com/?a=1&b=2', ...env },
  platform: 'darwin' as const,
  uid: 501,
  launchctl,
  retryMs: 1,
})
const plistPath = () => join(home.home, 'Library/LaunchAgents/com.harness-dashboard.sync.plist')

beforeEach(async () => {
  home = await tempHome()
  calls = []
  loaded = false
  failures = 0
  const file = await home.put('.config/harness-dashboard/ingest-token', TOKEN)
  await chmod(file, 0o600)
})
afterEach(() => home.cleanup())

describe('service', () => {
  it('writes an agent that sends every 15 minutes, without the token', async () => {
    await installService(options({ HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN }))
    const plist = await readFile(plistPath(), 'utf8')
    expect(plist).toContain('<key>StartInterval</key><integer>900</integer>')
    expect(plist).toContain('<string>https://panel.example.com/?a=1&amp;b=2</string>')
    expect(plist).toContain('sync-cli.ts</string>')
    expect(plist).not.toContain(TOKEN)
    expect((await stat(plistPath())).mode & 0o077).toBe(0)
    expect(calls).toEqual([
      ['bootout', 'gui/501/com.harness-dashboard.sync'],
      ['bootstrap', 'gui/501', plistPath()],
    ])
  })

  it('can be repeated, and retries while the previous one is unloading', async () => {
    await installService(options())
    const first = await readFile(plistPath(), 'utf8')
    failures = 2
    await installService(options())
    expect(await readFile(plistPath(), 'utf8')).toBe(first)
    expect(loaded).toBe(true)
  })

  it('reports a service that cannot be loaded', async () => {
    failures = 99
    await expect(installService(options())).rejects.toThrow('Input/output error')
  })

  it('writes and loads nothing with a bad setup', async () => {
    await expect(installService(options({ HARNESS_DASHBOARD_SYNC_URL: '' }))).rejects.toThrow('HARNESS_DASHBOARD_SYNC_URL')
    await chmod(join(home.home, '.config/harness-dashboard/ingest-token'), 0o644)
    await expect(installService(options())).rejects.toThrow('600')
    await expect(installService(options({ HARNESS_DASHBOARD_INGEST_TOKEN_FILE: '~/none' }))).rejects.toThrow('Falta el token')
    await expect(installService({ ...options(), platform: 'linux' })).rejects.toThrow('macOS')
    await expect(stat(plistPath())).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('uninstalls, also when there is nothing', async () => {
    await installService(options())
    expect(await uninstallService(options())).toBe(true)
    expect(loaded).toBe(false)
    await expect(stat(plistPath())).rejects.toThrow()
    expect(await uninstallService(options())).toBe(false)
  })

  it('keeps the file if the service cannot be stopped', async () => {
    await installService(options())
    const stuck = async (args: string[]) => {
      if (args[0] === 'bootout') throw new Error('Operation not permitted')
    }
    await expect(uninstallService({ ...options(), launchctl: stuck })).rejects.toThrow('Operation not permitted')
    await stat(plistPath())
  })
})
