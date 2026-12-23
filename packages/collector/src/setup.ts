import { chmod, copyFile, mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Config } from './config'
import { ensurePrivateDir, writeAtomic } from './storage'

const CAPTURE_NAME = 'harness-dashboard-quota-capture.sh'
const CAPTURE_SOURCE = fileURLToPath(new URL(`../scripts/${CAPTURE_NAME}`, import.meta.url))

const MINIMAL_STATUS_LINE =
  `jq -r '[.model.display_name // "", ` +
  `(.rate_limits.five_hour.used_percentage | if . then "5h \\(round)%" else empty end), ` +
  `(.rate_limits.seven_day.used_percentage | if . then "semana \\(round)%" else empty end)] | join(" | ")' 2>/dev/null`

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`

/** Feeds the same input to the capture and then to the untouched original command. */
export function wrapCommand(original: string, capture: string, dataDir: string): string {
  return (
    // The trailing "x" keeps the final newlines that $(...) would strip.
    `__hd=$(cat; printf x); __hd=\${__hd%x}; printf '%s' "$__hd" | sh ${quote(capture)} ${quote(dataDir)} >/dev/null 2>&1; ` +
    `printf '%s' "$__hd" | { ${original}\n}`
  )
}

// First form of the wrapper, which dropped the final newlines of the input.
const QUOTED = `'(?:[^']|'\\\\'')*'`
const OLD_WRAPPER = new RegExp(
  `^__hd=\\$\\(cat\\); printf '%s' "\\$__hd" \\| sh ${QUOTED} ${QUOTED} >/dev/null 2>&1; ` +
    `printf '%s' "\\$__hd" \\| \\{ ([\\s\\S]*)\\n\\}$`,
)

export interface SetupResult {
  status: 'installed' | 'upgraded' | 'already-installed'
  settingsFile: string
  backup: string | null
  hadStatusLine: boolean
}

export async function setup(config: Config): Promise<SetupResult> {
  const settingsFile = join(config.claudeDir, 'settings.json')
  let text: string | null = null
  try {
    text = await readFile(settingsFile, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  // Damaged settings throw here, before anything is changed.
  const settings = text?.trim() ? JSON.parse(text) : {}
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error(`${settingsFile} no contiene un objeto JSON: no se modifica.`)
  }
  const statusLine = settings.statusLine
  if (statusLine && (statusLine.type !== 'command' || typeof statusLine.command !== 'string')) {
    throw new Error('La línea de estado configurada no es un comando: no se modifica.')
  }

  await ensurePrivateDir(config.dataDir)
  const capture = join(config.dataDir, CAPTURE_NAME)
  await copyFile(CAPTURE_SOURCE, capture)
  await chmod(capture, 0o700)

  const hadStatusLine = !!statusLine
  const installed: boolean = !!statusLine?.command.includes(CAPTURE_NAME)
  const oldOriginal = installed ? OLD_WRAPPER.exec(statusLine.command)?.[1] : undefined
  if (installed && oldOriginal === undefined) {
    return { status: 'already-installed', settingsFile, backup: null, hadStatusLine }
  }

  await mkdir(config.claudeDir, { recursive: true, mode: 0o700 })
  let backup: string | null = null
  let mode = 0o600
  if (text !== null) {
    mode = (await stat(settingsFile)).mode & 0o777
    backup = `${settingsFile}.harness-dashboard-${Date.now()}.bak`
    await writeAtomic(backup, text, mode)
  }
  settings.statusLine = {
    ...statusLine,
    type: 'command',
    command: wrapCommand(oldOriginal ?? statusLine?.command ?? MINIMAL_STATUS_LINE, capture, config.dataDir),
  }
  // Follow a symlinked settings file instead of replacing the link.
  const target = text === null ? settingsFile : await realpath(settingsFile)
  await writeAtomic(target, `${JSON.stringify(settings, null, 2)}\n`, mode)
  return { status: installed ? 'upgraded' : 'installed', settingsFile, backup, hadStatusLine }
}
