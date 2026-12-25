import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { loadConfig } from './config'
import { LockedError } from './lock'
import { collectAndDigest } from './run'
import { SyncError, loadSyncTarget, sync } from './sync'

// Optional settings of this copy; the variables already set win.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)

try {
  const config = loadConfig()
  // Fails on a bad setup before collecting.
  const target = await loadSyncTarget()
  await collectAndDigest(config, true).catch((error) => {
    // Whoever holds the lock is collecting: send what there is.
    if (!(error instanceof LockedError)) throw error
  })
  const result = await sync(config, target, { all: process.argv.includes('--all') })
  const sent = result.sessions + result.quota + Number(result.catalog) + Number(result.defects) + Number(result.learnings)
  // The service runs on its own: silence keeps its log short.
  if (!(process.argv.includes('--quiet') && sent === 0)) {
    console.log(
      sent === 0 && result.rejected === 0
        ? 'Nada nuevo que enviar.'
        : `Enviado: ${result.sessions} sesiones, ${result.quota} lecturas de cuota${result.catalog ? ', el catálogo' : ''}${result.defects ? ', el registro de defectos' : ''}${result.learnings ? ', las lecciones y rutas' : ''}.`,
    )
  }
  if (result.rejected) {
    console.error(`El servidor no ha aceptado ${result.rejected} elementos: comprueba que está en la misma versión.`)
    process.exitCode = 1
  }
} catch (error) {
  if (!(error instanceof SyncError) && !(error instanceof LockedError)) throw error
  console.error(error.message)
  process.exitCode = 1
}
