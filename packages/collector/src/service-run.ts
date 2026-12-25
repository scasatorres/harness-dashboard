// What the service runs: update the dedicated copy, if this is it, and send.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config'
import { ownRepositoryEnv, reasonOf, updateCopy } from './self-update'

const folder = fileURLToPath(new URL('../../../', import.meta.url))
// The data folder may be set here.
const envFile = join(folder, '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

try {
  const sha = await updateCopy({ dataDir: loadConfig().dataDir, folder })
  if (sha) console.log(`Actualizado a ${sha.slice(0, 7)}.`)
} catch (error) {
  console.error(`No se ha podido actualizar; se envía con la versión anterior: ${reasonOf(error)}`)
}

// A new process, to run the code there is now. The folder may have been swapped:
// naming it again, by path, reaches the new one.
const child = spawn(process.execPath, ['--import', 'tsx', join(folder, 'packages/collector/src/sync-cli.ts'), '--quiet'], {
  cwd: folder,
  env: ownRepositoryEnv(),
  stdio: 'inherit',
})
child.on('exit', (code) => (process.exitCode = code ?? 1))
