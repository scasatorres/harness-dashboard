import { loadConfig } from './config'
import { collectAndDigest } from './run'

const result = await collectAndDigest(loadConfig())
console.log(`Sesiones: ${result.sessions}. Resúmenes actualizados: ${result.written}.`)
if (result.skippedLines) console.log(`Líneas ilegibles omitidas: ${result.skippedLines}.`)
if (result.failedFiles) console.log(`Archivos que no se han podido leer: ${result.failedFiles}.`)
if (process.argv.includes('--verbose')) for (const line of result.badLines) console.log(line)
