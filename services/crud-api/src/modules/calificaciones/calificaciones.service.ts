import { Transaction } from 'sequelize';
import {
  Calificacion as CalificacionModelo,
  Perfil as PerfilModelo,
  sequelize,
} from '../../db/models/index.js';
import { AppError } from '../../middleware/errores.js';
import {
  esErrorPg,
  PG_CHECK,
  PG_LLAVE_FORANEA,
  PG_UNICIDAD,
  restriccionPg,
  traducirValidacionModelo,
} from '../comunes/erroresPg.js';
import type { CalificacionEntrada, FiltroListadoCalificaciones } from './calificaciones.schemas.js';

/** Calificación tal como la expone el API (camelCase). */
export interface Calificacion {
  id: string;
  reservaId: string;
  dePerfilId: string;
  paraPerfilId: string;
  estrellas: number;
  comentario: string | null;
  creadoEn: Date;
}

export interface ListadoCalificaciones {
  datos: Calificacion[];
  total: number;
  pagina: number;
  porPagina: number;
}

function aVista(fila: CalificacionModelo): Calificacion {
  return {
    id: fila.id,
    reservaId: fila.reservaId,
    dePerfilId: fila.dePerfilId,
    paraPerfilId: fila.paraPerfilId,
    estrellas: fila.estrellas,
    comentario: fila.comentario,
    creadoEn: fila.creadoEn,
  };
}

/**
 * GET /calificaciones — filtros `paraPerfilId` y `dePerfilId` + paginación.
 * Orden: las más recientes primero.
 */
export async function listarCalificaciones(
  filtros: FiltroListadoCalificaciones,
): Promise<ListadoCalificaciones> {
  const { rows, count } = await CalificacionModelo.findAndCountAll({
    where: {
      ...(filtros.paraPerfilId !== undefined && { paraPerfilId: filtros.paraPerfilId }),
      ...(filtros.dePerfilId !== undefined && { dePerfilId: filtros.dePerfilId }),
    },
    order: [
      ['creadoEn', 'DESC'],
      ['id', 'ASC'],
    ],
    limit: filtros.porPagina,
    offset: (filtros.pagina - 1) * filtros.porPagina,
  });

  return {
    datos: rows.map(aVista),
    total: count,
    pagina: filtros.pagina,
    porPagina: filtros.porPagina,
  };
}

/**
 * P-HU2: POST /calificaciones.
 *   - perfil inexistente o desactivado → 400 `perfil_inexistente`
 *     (un perfil dado de baja se trata como inexistente, igual que en
 *     GET/PUT/DELETE /perfiles/{id})
 *   - misma reserva y mismo autor → 409 `calificacion_duplicada` (UNIQUE)
 *   - auto-calificación → 400 `auto_calificacion` (CHECK; el schema ya lo filtra)
 *
 * La verificación de los perfiles y el INSERT van en la misma transacción,
 * con los perfiles bloqueados (FOR SHARE): nadie puede desactivarlos entre
 * la verificación y el guardado.
 */
export async function crearCalificacion(entrada: CalificacionEntrada): Promise<Calificacion> {
  try {
    const calificacion = await sequelize.transaction(async (transaction) => {
      const activos = await PerfilModelo.findAll({
        attributes: ['id'],
        where: { id: [entrada.dePerfilId, entrada.paraPerfilId], activo: true },
        lock: Transaction.LOCK.SHARE,
        transaction,
      });
      const idsActivos = new Set(activos.map((p) => p.id));
      for (const campo of ['dePerfilId', 'paraPerfilId'] as const) {
        if (!idsActivos.has(entrada[campo])) {
          throw new AppError(400, 'perfil_inexistente', 'Uno de los perfiles no existe o está desactivado', {
            campo,
            id: entrada[campo],
          });
        }
      }

      return CalificacionModelo.create(
        {
          reservaId: entrada.reservaId,
          dePerfilId: entrada.dePerfilId,
          paraPerfilId: entrada.paraPerfilId,
          estrellas: entrada.estrellas,
          comentario: entrada.comentario ?? null,
        },
        { transaction },
      );
    });
    return aVista(calificacion);
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (esErrorPg(err, PG_UNICIDAD, 'calificaciones_reserva_autor_unica')) {
      throw new AppError(409, 'calificacion_duplicada', 'Ese perfil ya calificó esta reserva', {
        reservaId: entrada.reservaId,
        dePerfilId: entrada.dePerfilId,
      });
    }
    if (esErrorPg(err, PG_LLAVE_FORANEA)) {
      const campo = restriccionPg(err)?.includes('para_perfil') ? 'paraPerfilId' : 'dePerfilId';
      throw new AppError(400, 'perfil_inexistente', 'Uno de los perfiles no existe', {
        campo,
        id: campo === 'paraPerfilId' ? entrada.paraPerfilId : entrada.dePerfilId,
      });
    }
    if (esErrorPg(err, PG_CHECK, 'calificaciones_no_auto')) {
      throw new AppError(400, 'auto_calificacion', 'Nadie puede calificarse a sí mismo', {
        perfilId: entrada.dePerfilId,
      });
    }
    traducirValidacionModelo(err);
    throw err;
  }
}
