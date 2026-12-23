import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('../../../', import.meta.url))
let temp: string
const run = promisify(execFile)

beforeAll(async () => {
  temp = await mkdtemp(join(tmpdir(), 'hd-vercel-paths-'))
  await mkdir(join(temp, 'web'))
  await writeFile(join(temp, 'web/index.html'), '<!doctype html><title>x</title>')
  await run(process.execPath, ['--import', 'tsx', 'scripts/vercel-build.mjs', join(temp, 'web'), join(temp, 'out')], { cwd: root })
}, 60_000)
afterAll(async () => rm(temp, { recursive: true, force: true }))

describe('files the bundled function reads', () => {
  it('finds the migrations: it gets as far as the database', async () => {
    const bundle = join(temp, 'out/functions/server.func/apps/api/src/index.mjs')
    const script = `
      import { createServer } from 'node:http'
      const { default: handler } = await import(${JSON.stringify(bundle)})
      const server = createServer(handler).listen(0, '127.0.0.1', async () => {
        await (await fetch('http://127.0.0.1:' + server.address().port + '/api/overview')).text()
        server.close()
      })`
    // Nothing listens on port 1: invented settings, and no database is ever reached.
    const env = {
      HARNESS_DASHBOARD_INGEST_TOKEN: 'x'.repeat(40),
      HARNESS_DASHBOARD_DATABASE_URL: 'postgres://invented:invented@127.0.0.1:1/none',
    }
    const { stderr } = await run(process.execPath, ['--input-type=module', '-e', script], { cwd: temp, env })
    expect(stderr).toContain('No se puede arrancar:')
    expect(stderr).toContain('ECONNREFUSED')
    expect(stderr).not.toContain('ENOENT')
  })

  it('puts the project config where the collector looks for it', async () => {
    await stat(join(temp, 'out/functions/server.func/config.json'))
  })
})
