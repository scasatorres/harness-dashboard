import { loadConfig } from './config'
import { LockedError } from './lock'
import { collectAndDigest } from './run'

const result = await collectAndDigest(loadConfig()).catch((error) => {
  if (!(error instanceof LockedError)) throw error
  console.error('Hay otra recogida en marcha: vuelve a intentarlo cuando termine.')
  process.exit(1)
})
console.log(`Sesiones: ${result.sessions}. Resúmenes actualizados: ${result.written}.`)
if (result.skippedLines) console.log(`Líneas ilegibles omitidas: ${result.skippedLines}.`)
if (result.failedFiles) console.log(`Archivos que no se han podido leer: ${result.failedFiles}.`)
if (process.argv.includes('--verbose')) for (const line of result.badLines) console.log(line)
