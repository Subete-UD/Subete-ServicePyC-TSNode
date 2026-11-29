import { ValidationError } from 'sequelize';
import { AppError } from '../../middleware/errores.js';

/** Códigos SQLSTATE de PostgreSQL que traducimos a errores de negocio. */
export const PG_UNICIDAD = '23505';
export const PG_LLAVE_FORANEA = '23503';
export const PG_CHECK = '23514';

interface ErrorPg {
  code: string;
  constraint?: string;
}

/**
 * Devuelve el error original de Postgres. Sequelize lo envuelve
 * (UniqueConstraintError, ForeignKeyConstraintError, DatabaseError…) y lo
 * deja en `err.parent`.
 */
function errorOriginal(err: unknown): Partial<ErrorPg> | null {
  if (typeof err !== 'object' || err === null) return null;
  const e = err as { parent?: unknown; code?: unknown };
  if (typeof e.parent === 'object' && e.parent !== null) return e.parent as Partial<ErrorPg>;
  return typeof e.code === 'string' ? (e as Partial<ErrorPg>) : null;
}

/** ¿Es un error de Postgres con ese código (y, opcionalmente, esa restricción)? */
export function esErrorPg(err: unknown, codigo: string, restriccion?: string): boolean {
  const original = errorOriginal(err);
  if (!original || original.code !== codigo) return false;
  return restriccion === undefined || original.constraint === restriccion;
}

/** Nombre de la restricción de Postgres que falló (o undefined). */
export function restriccionPg(err: unknown): string | undefined {
  return errorOriginal(err)?.constraint;
}

/**
 * Las validaciones del modelo Sequelize son una segunda barrera (los schemas
 * ya validan antes): si fallan, también es un 400 y no un 500.
 */
export function traducirValidacionModelo(err: unknown): void {
  if (err instanceof ValidationError && !esErrorPg(err, PG_UNICIDAD)) {
    throw new AppError(400, 'datos_invalidos', 'Los datos enviados no son válidos', {
      errores: err.errors.map((e) => ({ campo: e.path ?? 'desconocido', mensaje: e.message })),
    });
  }
}
