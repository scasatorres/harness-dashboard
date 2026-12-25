// The deploy job of CI: nothing is published unless the database is released first.
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { root } from '../support/process'

const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
const job = workflow.slice(workflow.indexOf('\n  deploy:\n'))
const steps = job.split(/\n {6}(?=- )/).slice(1)
const position = (text: string) => steps.findIndex((step) => step.includes(text))
const releaseStep = steps[position('npm run db:release')]!

/** Runs the script of the release step as Actions does, with an `npm` that exits with `status`. */
function runRelease(secret: string, status: number) {
  const script = releaseStep
    .slice(releaseStep.indexOf('run: |\n') + 'run: |\n'.length)
    .split('\n')
    .map((line) => line.slice(10))
    .join('\n')
  const dir = mkdtempSync(join(tmpdir(), 'hd-ci-'))
  try {
    writeFileSync(join(dir, 'npm'), `#!/bin/sh\necho "npm $*"\nexit ${status}\n`)
    chmodSync(join(dir, 'npm'), 0o755)
    return spawnSync('bash', ['-e', '-c', script], {
      env: { PATH: `${dir}:/usr/bin:/bin`, MIGRATION_DATABASE_URL: secret },
      encoding: 'utf8',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const SECRET_URL = 'postgres://harness:invented_secret@example.com/harness'

describe('deploy job', () => {
  it('waits for the other jobs', () => {
    expect(job).toContain('needs: [test, terraform, image]')
  })

  it('releases the database once, after installing and before publishing', () => {
    expect(steps.filter((step) => step.includes('db:release'))).toHaveLength(1)
    expect(position('run: npm ci')).toBeGreaterThan(-1)
    expect(position('run: npm ci')).toBeLessThan(position('npm run db:release'))
    expect(position('npm run db:release')).toBeLessThan(position('vercel deploy'))
  })

  it('lets no step run or be ignored after a failure', () => {
    expect(job).not.toContain('continue-on-error')
    expect(job).not.toMatch(/(always|failure|cancelled)\(\)/)
  })

  it('gives the owner connection to the release step only, never as an argument', () => {
    expect(steps.filter((step) => step.includes('MIGRATION_DATABASE_URL:'))).toEqual([releaseStep])
    expect(releaseStep).toContain('MIGRATION_DATABASE_URL: ${{ secrets.MIGRATION_DATABASE_URL }}')
    expect(releaseStep).not.toMatch(/npm run db:release.*\$/)
  })

  it('fails without the secret, before running anything', () => {
    const result = runRelease('', 0)
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('MIGRATION_DATABASE_URL')
    expect(result.stdout).not.toContain('npm run db:release')
  })

  it('fails when the release fails, without printing the connection', () => {
    const result = runRelease(SECRET_URL, 1)
    expect(result.status).toBe(1)
    expect(result.stdout + result.stderr).not.toContain('invented_secret')
  })

  it('runs the release with the secret', () => {
    const result = runRelease(SECRET_URL, 0)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('npm run db:release')
  })

  it('is the only way a merge is published', () => {
    // A Git connection of Vercel would publish on its own, without this job.
    const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'))
    const infra = readFileSync(join(root, 'infra/modules/app/main.tf'), 'utf8')
    expect(vercel.git?.deploymentEnabled === false || !/git_repository\s*=?\s*\{/.test(infra)).toBe(true)
  })
})
