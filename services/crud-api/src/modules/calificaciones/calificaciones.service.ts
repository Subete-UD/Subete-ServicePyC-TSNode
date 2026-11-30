import { Calificacion as CalificacionModelo } from '../../db/models/index.js';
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
 * P-HU2: POST /calificaciones. Las reglas las garantiza la base:
 *   - perfiles inexistentes → 400 `perfil_inexistente` (llave foránea)
 *   - misma reserva y mismo autor → 409 `calificacion_duplicada` (UNIQUE)
 *   - auto-calificación → 400 `auto_calificacion` (CHECK; el schema ya lo filtra)
 */
export async function crearCalificacion(entrada: CalificacionEntrada): Promise<Calificacion> {
  try {
    const calificacion = await CalificacionModelo.create({
      reservaId: entrada.reservaId,
      dePerfilId: entrada.dePerfilId,
      paraPerfilId: entrada.paraPerfilId,
      estrellas: entrada.estrellas,
      comentario: entrada.comentario ?? null,
    });
    return aVista(calificacion);
  } catch (err) {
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
