import { pathToFileURL } from 'node:url';
import { SequelizeStorage, Umzug } from 'umzug';
import { sequelize } from './sequelize.js';
import * as m0001 from './migraciones/0001-crear-perfiles.js';
import * as m0002 from './migraciones/0002-crear-calificaciones.js';
import * as m0003 from './migraciones/0003-datos-semilla.js';

/**
 * Migraciones con Sequelize (QueryInterface) ejecutadas por Umzug:
 *   - cada migración corre una sola vez, en orden;
 *   - las ya aplicadas quedan registradas en la tabla `schema_migraciones`;
 *   - cada una tiene `up` (aplicar) y `down` (revertir).
 *
 * Se listan a mano (no con un glob) para que funcionen igual con tsx en
 * desarrollo y con el código compilado en dist/ dentro del contenedor.
 *
 * Uso:
 *   npm run db:migrar           aplica las pendientes (desarrollo)
 *   npm run db:revertir         revierte la última
 *   npm run db:migrar:prod      aplica las pendientes desde dist/ (contenedor)
 */
function crearMigrador(log: (mensaje: string) => void) {
  return new Umzug({
    migrations: [
      { name: '0001-crear-perfiles', ...m0001 },
      { name: '0002-crear-calificaciones', ...m0002 },
      { name: '0003-datos-semilla', ...m0003 },
    ],
    context: sequelize.getQueryInterface(),
    storage: new SequelizeStorage({ sequelize, tableName: 'schema_migraciones' }),
    logger: {
      info: (evento) => {
        const e = evento as { event?: string; name?: string };
        if (e.event === 'migrated') log(`[migraciones] aplicada: ${e.name}`);
        if (e.event === 'reverted') log(`[migraciones] revertida: ${e.name}`);
      },
      warn: (m) => log(`[migraciones] ${JSON.stringify(m)}`),
      error: (m) => log(`[migraciones] ${JSON.stringify(m)}`),
      debug: () => {},
    },
  });
}

/** Aplica las migraciones pendientes (las pruebas de integración la usan). */
export async function aplicarMigraciones(
  log: (mensaje: string) => void = console.log,
): Promise<void> {
  const aplicadas = await crearMigrador(log).up();
  if (aplicadas.length === 0) log('[migraciones] no hay migraciones pendientes');
}

/** Revierte la última migración aplicada. */
export async function revertirUltima(log: (mensaje: string) => void = console.log): Promise<void> {
  await crearMigrador(log).down();
}

// Solo corre como script cuando se ejecuta directamente.
const esScript =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (esScript) {
  const accion = process.argv[2] === 'revertir' ? revertirUltima : aplicarMigraciones;
  accion()
    .then(async () => {
      await sequelize.close();
      console.log('[migraciones] listo.');
    })
    .catch(async (err) => {
      console.error('[migraciones] falló:', err instanceof Error ? err.message : err);
      await sequelize.close();
      process.exit(1);
    });
}
