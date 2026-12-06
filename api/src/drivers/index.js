import { config } from '../config.js'
import { createMockDriver } from './mock.js'
import { createOracleDriver } from './oracle.js'
import { createPostgresDriver } from './postgres.js'

/**
 * Elige el driver según el esquema de `DATABASE_URL`; sin ella, datos
 * simulados. Los tres cumplen el mismo contrato, así que el resto del
 * backend no sabe cuál está usando — y por eso añadir Oracle no obligó a
 * tocar ni los agentes ni las rutas.
 */
export function createDriver() {
  switch (config.driver) {
    case 'oracle':
      return createOracleDriver(config.databaseUrl)
    case 'postgres':
      return createPostgresDriver(config.databaseUrl)
    default:
      return createMockDriver()
  }
}
