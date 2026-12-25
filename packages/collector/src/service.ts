import { execFile } from 'node:child_process'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { loadConfig } from './config'
import { copyPath, isCopy } from './self-update'
import { ensurePrivateDir, writeAtomic } from './storage'
import { SyncError, loadSyncTarget } from './sync'

export const SERVICE_LABEL = 'com.harness-dashboard.sync'
// Longer than the 5 minutes the free database stays awake after each delivery.
const INTERVAL_SECONDS = 15 * 60
const REPOSITORY = fileURLToPath(new URL('../../../', import.meta.url))

/** Settings of this copy that the service needs too. Never the token itself. */
const PASSED = [
  'HARNESS_DASHBOARD_INGEST_TOKEN_FILE',
  'HARNESS_DASHBOARD_DATA_DIR',
  'HARNESS_DASHBOARD_CLAUDE_DIR',
  'CLAUDE_CONFIG_DIR',
  'HARNESS_DASHBOARD_VAULT_DIR',
  'HARNESS_DASHBOARD_DIGEST',
]

export interface ServiceOptions {
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  uid?: number
  /** The folder of the code the agent runs. */
  repository?: string
  /** Runs `launchctl`; rejects when it fails. */
  launchctl?: (args: string[]) => Promise<unknown>
  /** Pause between attempts to load the service, in milliseconds. */
  retryMs?: number
}

const run = promisify(execFile)

function settings({ env = process.env, platform = process.platform, uid = process.getuid?.(), ...rest }: ServiceOptions) {
  if (platform !== 'darwin') throw new SyncError('El servicio automático solo existe en macOS (usa launchd).')
  const home = env.HOME || homedir()
  return {
    env,
    domain: `gui/${uid}`,
    plist: join(home, 'Library/LaunchAgents', `${SERVICE_LABEL}.plist`),
    launchctl: rest.launchctl ?? ((args: string[]) => run('launchctl', args)),
    retryMs: rest.retryMs ?? 500,
  }
}

const xml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const string = (s: string) => `<string>${xml(s)}</string>`

/**
 * The dedicated copy replaces its own folder when it updates. A run cut short
 * half way leaves only the previous one, so the agent puts it back before
 * entering it, and cannot have it as its working directory.
 */
const RECOVER = '[ -d "$0" ] || mv "$0.old" "$0"; cd "$0" && exec "$@"'

function plistOf(env: Record<string, string>, logFile: string, repository: string, dataDir?: string): string {
  const script = join(repository, 'packages/collector/src/service-run.ts')
  const command = [process.execPath, '--import', 'tsx', script]
  // `dataDir` is given only for the dedicated copy.
  const args = dataDir ? ['/bin/sh', '-c', RECOVER, repository, ...command] : command
  // launchd's own PATH has neither node nor npm; git is in the rest of it.
  env = { ...env, PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin` }
  const variables = Object.entries(env).map(([key, value]) => `    <key>${key}</key>${string(value)}`)
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(SERVICE_LABEL)}
  <key>ProgramArguments</key>
  <array>
    ${args.map(string).join('\n    ')}
  </array>
  <key>WorkingDirectory</key>${string(dataDir ?? repository)}
  <key>EnvironmentVariables</key>
  <dict>
${variables.join('\n')}
  </dict>
  <key>StartInterval</key><integer>${INTERVAL_SECONDS}</integer>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>Umask</key><integer>${0o077}</integer>
  <key>StandardOutPath</key>${string(logFile)}
  <key>StandardErrorPath</key>${string(logFile)}
</dict>
</plist>
`
}

export interface Installed {
  plist: string
  logFile: string
}

/**
 * Writes the launchd agent that collects and sends every 15 minutes, and loads it.
 * Running it again replaces the previous one.
 */
export async function installService(options: ServiceOptions = {}): Promise<Installed> {
  const { env, domain, plist, launchctl, retryMs } = settings(options)
  // The service has no terminal to inherit a token from: it must be in the file.
  const { HARNESS_DASHBOARD_INGEST_TOKEN: _, ...fileOnly } = env
  await loadSyncTarget(fileOnly)

  const config = loadConfig(env)
  const home = config.home
  const absolute = (value: string) => resolve(value.replace(/^~(?=\/|$)/, home))
  const variables: Record<string, string> = { HOME: home, HARNESS_DASHBOARD_SYNC_URL: env.HARNESS_DASHBOARD_SYNC_URL! }
  for (const key of PASSED) {
    const value = env[key]
    if (value) variables[key] = key === 'HARNESS_DASHBOARD_DIGEST' && value === 'off' ? value : absolute(value)
  }

  await ensurePrivateDir(config.dataDir)
  const logFile = join(config.dataDir, 'service.log')
  await mkdir(dirname(plist), { recursive: true })
  const repository = options.repository ?? REPOSITORY
  const content = (await isCopy(repository, config.dataDir))
    ? plistOf(variables, logFile, copyPath(config.dataDir), config.dataDir)
    : plistOf(variables, logFile, repository)
  if ((await readFile(plist, 'utf8').catch(() => null)) !== content) await writeAtomic(plist, content, 0o600)

  // Loaded or not before, it ends loaded with what the file says now.
  await launchctl(['bootout', `${domain}/${SERVICE_LABEL}`]).catch(() => {})
  for (let attempt = 1; ; attempt++) {
    try {
      await launchctl(['bootstrap', domain, plist])
      return { plist, logFile }
    } catch (error) {
      // Unloading takes a moment, and loading fails meanwhile.
      if (attempt === 5) {
        throw new SyncError(`launchctl no ha podido cargar ${plist}: ${(error as Error).message.trim()}`)
      }
      await new Promise((done) => setTimeout(done, retryMs))
    }
  }
}

/** Unloads the agent and removes its file; fine if there is none. */
export async function uninstallService(options: ServiceOptions = {}): Promise<boolean> {
  const { domain, plist, launchctl } = settings(options)
  const service = `${domain}/${SERVICE_LABEL}`
  const failure = await launchctl(['bootout', service]).then(
    () => null,
    (error: Error) => error,
  )
  // A failure only matters if it is still loaded.
  if (failure && (await launchctl(['print', service]).then(() => true, () => false))) {
    throw new SyncError(`launchctl no ha podido parar el servicio: ${failure.message.trim()}`)
  }
  const existed = (await readFile(plist, 'utf8').catch(() => null)) !== null
  await rm(plist, { force: true })
  return existed
}
