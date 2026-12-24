import { execFile } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { EMAIL, SECRET, TOKEN } from '../support/app'
import { root } from '../support/process'

// Everything here is invented.

describe('server start', () => {
  const good: Record<string, string> = {
    // Nothing listens there: a bad setup must stop before or instead of serving.
    HARNESS_DASHBOARD_DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
    HARNESS_DASHBOARD_INGEST_TOKEN: TOKEN,
    HARNESS_DASHBOARD_SESSION_SECRET: SECRET,
    GOOGLE_CLIENT_ID: 'invented',
    ALLOWED_EMAIL: EMAIL,
  }
  const start = (env: Record<string, string>) =>
    new Promise<{ code: unknown; out: string }>((done) =>
      execFile(
        process.execPath,
        ['--import', 'tsx', 'apps/api/src/start.ts'],
        { cwd: root, env: { PATH: process.env.PATH, PORT: '0', ...env }, timeout: 15_000 },
        (error, stdout, stderr) => done({ code: error?.code ?? 0, out: stdout + stderr }),
      ),
    )
  it.each([
    ['HARNESS_DASHBOARD_INGEST_TOKEN', ''],
    ['HARNESS_DASHBOARD_INGEST_TOKEN', 'a'.repeat(31)],
  ])('stops with %s = "%s"', async (name, value) => {
    const { code, out } = await start({ ...good, [name]: value })
    expect(code).toBe(1)
    expect(out).toContain(name)
  }, 20_000)
})
