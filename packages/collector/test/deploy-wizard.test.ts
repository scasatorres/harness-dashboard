import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installService } from '../src/service'

const script = resolve(import.meta.dirname, '../../../scripts/deploy-wizard.sh')
const hasJq = spawnSync('jq', ['--version']).status === 0

let root: string
let bin: string
let state: string
let log: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'deploy-wizard-'))
  bin = join(root, 'bin')
  state = join(root, 'home/.config/harness-dashboard/terraform/terraform.tfstate')
  log = join(root, 'calls.log')
  mkdirSync(bin)
  mkdirSync(resolve(state, '..'), { recursive: true })
  writeFileSync(log, '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function fake(name: string, body = '') {
  writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`)
  chmodSync(join(bin, name), 0o755)
}

const calls = () => readFileSync(log, 'utf8').split('\n').filter(Boolean)
const env = (extra: Record<string, string> = {}) =>
  ({ HOME: join(root, 'home'), PATH: `${bin}:/usr/bin:/bin`, ...extra })

const project = (teamId: string | null) => ({
  type: 'vercel_project',
  instances: [{ attributes: { id: 'prj_1', team_id: 'team_1' }, identity: { project_id: 'prj_1', team_id: teamId } }],
})
const variable = { type: 'vercel_project_environment_variable', instances: [] }
const database = { type: 'neon_project', instances: [{ attributes: { id: 'neon-project-1' } }] }
// Invented.
const OWNER_URL = 'postgresql://harness:npg_invented@ep-invented-pooler.example.com/harness?sslmode=require'
const writeState = (...resources: object[]) => writeFileSync(state, JSON.stringify({ resources }))

// Each test starts bash and fake programs: slow while the whole suite runs.
describe.skipIf(!hasJq)('repair_project_state', { timeout: 30_000 }, () => {
  const marker = () => `${state}.reimport-pending`
  const repair = () =>
    spawnSync('bash', ['-c', 'source "$1"; STATE="$2"; PROJECT_NAME=mi-panel; repair_project_state', 'test', script, state], {
      env: env(), encoding: 'utf8',
    })
  const imported = (id: string) => `terraform -chdir=infra import -input=false module.app.vercel_project.this ${id}`
  const removed = () => `terraform -chdir=infra state rm -backup=${state}.before-reimport module.app.vercel_project.this`

  beforeEach(() => fake('terraform'))

  it('imports again a project stored without its team', () => {
    writeState(project(null))
    expect(repair().status).toBe(0)
    expect(calls()).toEqual([removed(), imported('prj_1')])
    expect(existsSync(marker())).toBe(false)
  })

  it('leaves a project with its team alone and drops an old marker', () => {
    writeState(project('team_1'))
    writeFileSync(marker(), 'prj_1\n')
    expect(repair().status).toBe(0)
    expect(calls()).toEqual([])
    expect(existsSync(marker())).toBe(false)
  })

  it('finishes on the next run a repair whose import failed, when the state only had the project', () => {
    fake('terraform', '[[ "$2" != import ]]')
    writeState(project(null))
    expect(repair().status).not.toBe(0)
    expect(readFileSync(marker(), 'utf8')).toBe('prj_1\n')

    fake('terraform')
    writeState()
    writeFileSync(log, '')
    expect(repair().status).toBe(0)
    expect(calls()).toEqual([imported('prj_1')])
    expect(existsSync(marker())).toBe(false)
  })

  it('imports by name when only the variables are left and there is no marker', () => {
    writeState(variable)
    expect(repair().status).toBe(0)
    expect(calls()).toEqual([imported('mi-panel')])
  })

  it('does nothing without a state or with an empty one', () => {
    expect(repair().status).toBe(0)
    writeState()
    expect(repair().status).toBe(0)
    expect(calls()).toEqual([])
  })
})

// The whole wizard, on a copy of the script so that it writes in the temporary folder.
describe('remember_options', () => {
  it('keeps an optional setting for a later run without it', () => {
    const options = join(root, 'deploy.env')
    const run = (extra: Record<string, string>) =>
      spawnSync(
        'bash',
        ['-c', 'source "$1"; ENV_FILE="$2"; remember_options >/dev/null; bash -c \'printf %s "$TF_VAR_neon_region"\'', 'test', script, options],
        { env: env(extra), encoding: 'utf8' },
      )
    expect(run({ TF_VAR_neon_region: 'aws-us-east-1' }).stdout).toBe('aws-us-east-1')
    expect(run({}).stdout).toBe('aws-us-east-1')
  })
})

// Each test starts bash and fake programs: slow while the whole suite runs.
describe.skipIf(!hasJq)('deploy wizard', { timeout: 30_000 }, () => {
  let answers: Record<string, string>

  beforeEach(() => {
    mkdirSync(join(root, 'repo/scripts'), { recursive: true })
    copyFileSync(script, join(root, 'repo/scripts/deploy-wizard.sh'))
    symlinkSync(process.execPath, join(bin, 'node'))
    for (const name of ['open', 'xdg-open']) fake(name)
    // Never the real keychain: an empty one that records what it is given.
    fake('security', `case "$1" in find-*) exit 44;; -i) cat >> "${log}";; esac`)
    const keys = 'echo "keys:${NEON_API_KEY-}:${VERCEL_API_TOKEN-}" >> "' + log + '"'
    fake('npm', `${keys}
[[ "$*" != "run db:release" ]] || echo "release:\${MIGRATION_DATABASE_URL-}" >> "${log}"`)
    fake('gh', `[[ "$1" != secret ]] || echo "gh-stdin:$(cat)" >> "${log}"`)
    fake('npx', `${keys}\necho "scope:\${VERCEL_ORG_ID-}:\${VERCEL_PROJECT_ID-}" >> "${log}"`)
    fake('terraform', 'case "$*" in *public_url) printf "https://${TF_VAR_domain:-mi-panel.vercel.app}";; *ingest_token) printf secreto;; esac')
    writeState(project('team_1'), database)
    answers = {
      domain: '{"projectId":"prj_1","verified":true,"redirect":null}',
      config: '{"misconfigured":false}',
      connection: JSON.stringify({ uri: OWNER_URL }),
    }
  })

  function run(sync: string, extra: Record<string, string> = {}, savedKeys = false, saveSecret = 's') {
    fake('curl', `stdin=$(cat)
case "$*" in
  *console.neon.tech*) echo "neon-auth:$stdin" >> "${log}"; echo '${answers.connection}';;
  */config*) echo '${answers.config}';;
  */domains/*) echo '${answers.domain}';;
  *) echo '{"accountId":"team_1"}';;
esac`)
    const input = [
      '', 'mi-panel', 'id.apps.googleusercontent.com', 'yo@example.com',
      ...(savedKeys ? ['org-1'] : ['clave-neon', 'org-1', 'token-vercel']),
      '', // after Terraform
      saveSecret, // store the GitHub secret
      '', // after the database
      's', // publish
      '', // signed in
      'n', // quota capture
      sync,
      '', 's', '',
    ].join('\n')
    return spawnSync('bash', [join(root, 'repo/scripts/deploy-wizard.sh')], {
      env: env({ NEON_API_KEY: 'heredada', VERCEL_API_TOKEN: 'heredada', ...extra }), input, encoding: 'utf8',
    })
  }
  const repoEnv = () => join(root, 'repo/.env')

  it('deploys to the Terraform project, without the keys, then sends and installs the service', () => {
    const result = run('s')
    expect(result.status).toBe(0)
    expect(calls()).toContain('npx --yes vercel@69.8.0 deploy --prod')
    expect(calls()).toContain('scope:team_1:prj_1')
    expect(JSON.parse(readFileSync(join(root, 'repo/.vercel/project.json'), 'utf8'))).toEqual({ projectId: 'prj_1', orgId: 'team_1' })
    expect(calls().filter((line) => line.startsWith('keys:') && line !== 'keys::')).toEqual([])
    expect(calls()).toContain('npm run sync')
    expect(calls()).toContain('npm run service:install')
    expect(readFileSync(repoEnv(), 'utf8')).toBe("HARNESS_DASHBOARD_SYNC_URL='https://mi-panel.vercel.app'\n")
  })

  /** The service as `service:install` writes it, run from `folder`. */
  async function installed(folder: string, url: string, extra: Record<string, string> = {}) {
    // Invented: installing asks for a token.
    const token = join(root, 'ingest-token')
    writeFileSync(token, 'invented-'.repeat(5), { mode: 0o600 })
    await installService({
      env: { HOME: join(root, 'home'), HARNESS_DASHBOARD_SYNC_URL: url, HARNESS_DASHBOARD_INGEST_TOKEN_FILE: token, ...extra },
      platform: 'darwin', uid: 501, repository: folder, launchctl: async () => {},
    })
  }
  /** The dedicated copy, in the default data folder. */
  function ownCopy() {
    const app = join(root, 'home/.local/share/harness-dashboard/app')
    mkdirSync(app, { recursive: true })
    return app
  }

  it('leaves alone a service that runs from its own copy', async () => {
    await installed(ownCopy(), 'https://mi-panel.vercel.app')
    const result = run('s')
    expect(result.status).toBe(0)
    expect(calls()).not.toContain('npm run service:install')
    expect(result.stdout).toContain('copia propia')
    expect(result.stdout).not.toContain('Falta por hacer a mano')
  })

  it.each(['s', 'n'])('says how to reinstall it from the copy when the address has changed (send: %s)', async (sync) => {
    await installed(ownCopy(), 'https://otro-panel.vercel.app', {
      HARNESS_DASHBOARD_DIGEST: 'off', HARNESS_DASHBOARD_VAULT_DIR: '/invented/R&D $notes',
    })
    const result = run(sync)
    expect(result.status).toBe(0)
    expect(calls()).not.toContain('npm run service:install')
    expect(result.stdout).toContain(
      `cd '${ownCopy()}' && HARNESS_DASHBOARD_INGEST_TOKEN_FILE='${join(root, 'ingest-token')}' HARNESS_DASHBOARD_VAULT_DIR='/invented/R&D $notes' HARNESS_DASHBOARD_DIGEST='off' HARNESS_DASHBOARD_SYNC_URL=https://mi-panel.vercel.app npm run service:install`,
    )
    expect(result.stdout).not.toContain('Envío automático: npm run service:install')
  })

  it('installs again a service of a clone that is not a dedicated copy, whatever its name', async () => {
    mkdirSync(join(root, 'app'))
    await installed(join(root, 'app'), 'https://mi-panel.vercel.app')
    expect(run('s').status).toBe(0)
    expect(calls()).toContain('npm run service:install')
  })

  const published = () => calls().includes('npx --yes vercel@69.8.0 deploy --prod')
  const position = (line: string) => calls().findIndex((call) => call.startsWith(line))

  it('prepares the database and stores the secret before publishing, with nothing secret in arguments', () => {
    const result = run('n')
    expect(result.status).toBe(0)
    const order = [
      'terraform -chdir=infra apply',
      'curl -K - -fsS --max-time 30 https://console.neon.tech/api/v2/projects/neon-project-1/connection_uri?database_name=harness&role_name=harness&pooled=true',
      'npm run db:release',
      'gh secret set MIGRATION_DATABASE_URL',
      'npx --yes vercel@69.8.0 deploy --prod',
    ].map(position)
    expect(order).not.toContain(-1)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // Through stdin and the environment of that command only.
    expect(calls()).toContain('neon-auth:header = "Authorization: Bearer clave-neon"')
    expect(calls()).toContain(`release:${OWNER_URL}`)
    expect(calls()).toContain(`gh-stdin:${OWNER_URL}`)
    const rest = calls().filter((line) => !/^(release|gh-stdin|neon-auth|add-generic-password)/.test(line))
    expect(rest.filter((line) => /npg_invented|clave-neon|token-vercel/.test(line))).toEqual([])
    expect(result.stdout + result.stderr).not.toContain('npg_invented')
  })

  it('does not give the owner connection to other programs, even if the shell has one', () => {
    expect(run('n', { MIGRATION_DATABASE_URL: 'heredada' }).status).toBe(0)
    expect(calls()).toContain(`release:${OWNER_URL}`)
  })

  it('publishes without the secret when it is declined, and says what is left', () => {
    const result = run('n', {}, false, 'n')
    expect(result.status).toBe(0)
    expect(position('gh secret')).toBe(-1)
    expect(published()).toBe(true)
    expect(result.stdout).toContain('el secreto MIGRATION_DATABASE_URL')
  })

  it('stops before Terraform when gh has no session and the user does not go on', () => {
    fake('gh', 'exit 1')
    const result = run('n')
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('gh auth login')
    expect(calls().filter((line) => line.startsWith('terraform '))).toEqual([])
  })

  it.each([
    ['Neon gives no connection', () => (answers.connection = '{}')],
    ['the state has no database', () => writeState(project('team_1'))],
    ['the release fails', () => fake('npm', '[[ "$*" != "run db:release" ]]')],
    ['the secret cannot be stored', () => fake('gh', '[[ "$1" != secret ]]')],
  ])('publishes nothing when %s', (_, breakIt) => {
    breakIt()
    // `run` writes its own fake programs: keep the ones broken here.
    const result = run('n', {}, false, 's')
    expect(result.status).toBe(1)
    expect(published()).toBe(false)
    expect(result.stdout).toContain('No he publicado nada')
  })

  it('saves the keys in the keychain, out of the arguments, once Terraform has used them', () => {
    expect(run('s').status).toBe(0)
    expect(calls()).toContain('add-generic-password -s harness-dashboard -a neon-api-key -T "" -w "clave-neon"')
    expect(calls()).toContain('add-generic-password -s harness-dashboard -a vercel-token -T "" -w "token-vercel"')
    expect(calls().filter((line) => line.startsWith('security ') && /clave-neon|token-vercel/.test(line))).toEqual([])
  })

  it('uses a saved key without asking for it', () => {
    fake('security', `case "$1" in find-*) echo guardada;; -i) cat >> "${log}";; esac`)
    const result = run('s', {}, true)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Uso la clave guardada en el llavero.')
    expect(result.stdout).not.toContain('Pega la clave')
  })

  it('saves no key when Terraform fails', () => {
    fake('terraform', '[[ "$2" != apply ]]')
    expect(run('s').status).toBe(1)
    expect(calls().filter((line) => line.startsWith('add-generic-password'))).toEqual([])
  })

  it('says so when a saved key cannot be deleted', () => {
    fake('security', 'exit 51')
    const result = spawnSync('bash', [join(root, 'repo/scripts/deploy-wizard.sh'), '--olvidar-claves'], {
      env: env(), encoding: 'utf8',
    })
    expect(result.status).toBe(1)
    expect(result.stdout).not.toContain('Claves borradas')
  })

  it('deletes the saved keys on request', () => {
    const result = spawnSync('bash', [join(root, 'repo/scripts/deploy-wizard.sh'), '--olvidar-claves'], {
      env: env(), encoding: 'utf8',
    })
    expect(result.status).toBe(0)
    expect(calls()).toEqual([
      'security delete-generic-password -s harness-dashboard -a neon-api-key',
      'security delete-generic-password -s harness-dashboard -a vercel-token',
    ])
  })

  it('finishes without sending or installing when the first sync is declined', () => {
    const result = run('n')
    expect(result.status).toBe(0)
    expect(calls()).not.toContain('npm run sync')
    expect(calls()).not.toContain('npm run service:install')
    expect(result.stdout).toContain('Puesta en marcha terminada')
    expect(result.stdout).toContain('npm run service:install')
  })

  it.each([
    ['belongs to another project', '{"projectId":"prj_2","verified":true}'],
    ['is not verified', '{"projectId":"prj_1","verified":false}'],
    ['is unknown to Vercel', ''],
  ])('stops before writing the address or the token when the domain %s', (_, domain) => {
    answers.domain = domain
    expect(run('s').status).toBe(1)
    expect(existsSync(repoEnv())).toBe(false)
    expect(existsSync(join(root, 'home/.config/harness-dashboard/ingest-token'))).toBe(false)
    expect(calls()).not.toContain('npm run sync')
  })

  it('uses a domain of your own, and stops while its DNS is not set', () => {
    const own = { TF_VAR_domain: 'panel.example.com' }
    const result = run('n', own)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('añade, sin barra final: https://panel.example.com')
    expect(readFileSync(repoEnv(), 'utf8')).toContain('https://panel.example.com')

    rmSync(repoEnv())
    answers.config = '{"misconfigured":true}'
    expect(run('n', own).status).toBe(1)
    expect(existsSync(repoEnv())).toBe(false)
  })
})
