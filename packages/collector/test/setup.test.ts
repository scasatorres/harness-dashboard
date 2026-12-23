import { execFileSync } from 'node:child_process'
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setup } from '../src/setup'
import { readQuota } from '../src/storage'
import { tempHome } from './fixtures'

let env: Awaited<ReturnType<typeof tempHome>>
beforeEach(async () => {
  env = await tempHome()
})
afterEach(() => env.cleanup())

const settings = async () => JSON.parse(await readFile(join(env.home, '.claude/settings.json'), 'utf8'))
const render = (command: string, input: object) =>
  execFileSync('sh', ['-c', command], { input: JSON.stringify(input), env: { ...process.env, HOME: env.home } }).toString()
const quota = (used: number) => ({
  model: { display_name: 'Model' },
  rate_limits: { five_hour: { used_percentage: used, resets_at: 2000000000 } },
})

describe('setup', () => {
  it('keeps the existing status line and its output, once', async () => {
    const original = `jq -r '.model.display_name' # mine`
    await env.put('.claude/settings.json', JSON.stringify({ theme: 'x', statusLine: { type: 'command', command: original } }))
    const first = await setup(env.config())
    expect(await readFile(first.backup!, 'utf8')).toContain('"theme":"x"')
    const installed = await settings()
    expect(installed.theme).toBe('x')
    expect((await setup(env.config())).status).toBe('already-installed')
    expect(await settings()).toEqual(installed)
    expect(render(installed.statusLine.command, quota(10))).toBe('Model\n')
  })

  it('stores a reading only when it changes', async () => {
    await setup(env.config())
    const { command } = (await settings()).statusLine
    expect(render(command, quota(10))).toBe('Model | 5h 10%\n')
    render(command, quota(10))
    render(command, quota(11))
    render(command, quota(10))
    render(command, { model: {} })
    const readings = await readQuota(env.config().dataDir)
    expect(readings.map((r) => r.fiveHour?.usedPercentage)).toEqual([10, 11])
    expect(readings[0]!.sevenDay).toBeUndefined()
  })

  it('does not affect the output when the capture fails or is gone', async () => {
    await setup(env.config())
    const { command } = (await settings()).statusLine
    await rm(env.config().dataDir, { recursive: true })
    expect(render(command, quota(10))).toBe('Model | 5h 10%\n')
  })

  it('upgrades the first wrapper form without wrapping twice', async () => {
    await env.put('.claude/settings.json', JSON.stringify({ statusLine: { type: 'command', command: 'cat # mine' } }))
    await setup(env.config())
    const { command } = (await settings()).statusLine
    const old = command.replace('__hd=$(cat; printf x); __hd=${__hd%x}; ', '__hd=$(cat); ')
    expect(old).not.toBe(command)
    await env.put('.claude/settings.json', JSON.stringify({ statusLine: { type: 'command', command: old } }))
    expect((await setup(env.config())).status).toBe('upgraded')
    expect((await settings()).statusLine.command).toBe(command)
    expect((await setup(env.config())).status).toBe('already-installed')
  })

  it('leaves damaged settings untouched', async () => {
    await env.put('.claude/settings.json', '{nope')
    await expect(setup(env.config())).rejects.toThrow()
    expect(await readdir(join(env.home, '.claude'))).not.toContain(expect.stringContaining('.bak'))
    expect(await readFile(join(env.home, '.claude/settings.json'), 'utf8')).toBe('{nope')
  })
})
