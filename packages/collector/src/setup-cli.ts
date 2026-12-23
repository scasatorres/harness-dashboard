import { execFileSync } from 'node:child_process'
import { loadConfig } from './config'
import { setup } from './setup'

try {
  execFileSync('jq', ['--version'], { stdio: 'ignore' })
} catch {
  console.error('Falta jq, necesario para capturar la cuota. Instálalo y vuelve a ejecutar npm run setup.')
  process.exit(1)
}

try {
  const result = await setup(loadConfig())
  if (result.status === 'already-installed') console.log('La captura de cuota ya estaba instalada.')
  else {
    console.log(
      result.status === 'upgraded'
        ? 'Captura de cuota actualizada; tu línea de estado se conserva.'
        : result.hadStatusLine
        ? 'Captura de cuota añadida; tu línea de estado se conserva.'
        : 'Instalada una línea de estado mínima con captura de cuota.',
    )
    console.log(`Configuración: ${result.settingsFile}`)
    if (result.backup) console.log(`Copia de seguridad: ${result.backup}`)
  }
} catch (error) {
  console.error(`No se ha instalado nada en la línea de estado: ${(error as Error).message}`)
  process.exit(1)
}
