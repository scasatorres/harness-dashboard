import { fileURLToPath } from 'node:url'
import { createCloudApp } from './cloud'

const webDir = fileURLToPath(new URL('../../web/dist', import.meta.url))
const port = Number(process.env.PORT || process.env.HARNESS_DASHBOARD_PORT) || 4319

try {
  const { app, db } = await createCloudApp(process.env, webDir)
  const server = app.listen(port, '0.0.0.0', (error?: Error) => {
    if (error) {
      console.error(`No se puede usar el puerto ${port}: ${error.message}`)
      process.exit(1)
    }
    console.log(`harness-dashboard (nube) en el puerto ${port}`)
  })
  // As the first process of a container, signals are not handled by default.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      server.close(() => void db.end().finally(() => process.exit(0)))
      server.closeIdleConnections()
      setTimeout(() => process.exit(0), 5000).unref()
    })
  }
} catch (error) {
  console.error('No se puede arrancar:', (error as Error).message)
  process.exit(1)
}
