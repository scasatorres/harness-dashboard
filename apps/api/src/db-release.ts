// `npm run db:release`: prepares the database before publishing.
import { release } from './data/app-role'

try {
  await release(process.env.MIGRATION_DATABASE_URL ?? '')
  console.log('Base de datos lista: migraciones aplicadas y acceso de harness_app comprobado.')
} catch (error) {
  console.error('No se ha podido preparar la base de datos:', (error as Error).message)
  process.exit(1)
}
