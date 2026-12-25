import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { root } from '../support/process'

let temp: string
const run = promisify(execFile)

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'hd-vercel-'))
  await mkdir(join(temp, 'web'))
  await writeFile(join(temp, 'web/index.html'), '<!doctype html><title>x</title>')
  await run(process.execPath, ['--import', 'tsx', 'scripts/vercel-build.mjs', join(temp, 'web'), join(temp, 'out')], { cwd: root })
}, 60_000)
afterAll(async () => rm(temp, { recursive: true, force: true }))

describe('vercel build', () => {
  it('serves the web as static files and sends /api to the function', async () => {
    const config = JSON.parse(await readFile(join(temp, 'out/config.json'), 'utf8'))
    expect(config.version).toBe(3)
    expect(config.routes[0].headers['Content-Security-Policy']).toContain("default-src 'self'")
    expect(config.routes.slice(1)).toEqual([
      { src: '^/server/?$', dest: '/index.html', status: 404 },
      { src: '^/api(/.*)?$', dest: '/server' },
      { src: '^/$', dest: '/index.html' },
      { handle: 'filesystem' },
      { src: '/(.*)', dest: '/index.html' },
    ])
    await stat(join(temp, 'out/static/index.html'))
    expect(await readdir(join(temp, 'out/functions'))).toEqual(['server.func'])
    const migrations = await readdir(join(temp, 'out/functions/server.func/apps/migrations'))
    expect(migrations.sort()).toEqual((await readdir(join(root, 'apps/api/migrations'))).sort())
  })

  it('bundles a function that loads on its own and stays closed without settings', async () => {
    const bundle = join(temp, 'out/functions/server.func/apps/api/src/index.mjs')
    const script = `
      import { createServer } from 'node:http'
      const { default: handler } = await import(${JSON.stringify(bundle)})
      const server = createServer(handler).listen(0, '127.0.0.1', async () => {
        const answer = await fetch('http://127.0.0.1:' + server.address().port + '/api/overview')
        console.log(answer.status, await answer.text())
        server.close()
      })`
    // From the temporary folder, so nothing of the repository can be found by name.
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], { cwd: temp, env: {} })
    expect(stdout.trim()).toBe('500 {"error":"internal"}')
  })
})
