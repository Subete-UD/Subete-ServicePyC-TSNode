import { Sequelize } from 'sequelize';
import { config } from '../config/env.js';

/**
 * Conexión de Sequelize al PostgreSQL propio del grupo (nadie más lo lee).
 * La conexión es perezosa: el pool se abre con la primera consulta, así las
 * pruebas que no tocan la base pueden importar los modelos sin tener BD.
 */
export const sequelize = new Sequelize(config.baseDatos, {
  dialect: 'postgres',
  logging: false,
  pool: { max: 10, idle: 30_000, acquire: 5_000 },
  define: {
    // Columnas en snake_case (creado_en, reserva_id…) y sin updatedAt.
    underscored: true,
    freezeTableName: true,
  },
});

/** Verifica que la base de datos responda (se usa al arrancar). */
export async function probarConexion(): Promise<void> {
  await sequelize.authenticate();
}

/** Cierra el pool (apagado ordenado). */
export async function cerrarConexion(): Promise<void> {
  await sequelize.close();
}
