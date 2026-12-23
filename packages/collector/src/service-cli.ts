import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { installService, uninstallService } from './service'
import { SyncError } from './sync'

// Optional settings of this copy; the variables already set win.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)

try {
  if (process.argv[2] === 'install') {
    const { plist, logFile } = await installService()
    console.log(`Servicio instalado: recoge y envía cada 15 minutos.\nArchivo: ${plist}\nRegistro: ${logFile}`)
  } else if (process.argv[2] === 'uninstall') {
    console.log((await uninstallService()) ? 'Servicio desinstalado.' : 'No había ningún servicio instalado.')
  } else {
    throw new SyncError('Uso: service-cli.ts install | uninstall')
  }
} catch (error) {
  if (!(error instanceof SyncError)) throw error
  console.error(error.message)
  process.exitCode = 1
}
