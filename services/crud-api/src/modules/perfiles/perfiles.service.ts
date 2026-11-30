import { Perfil as PerfilModelo } from '../../db/models/index.js';
import { AppError } from '../../middleware/errores.js';
import { esErrorPg, PG_UNICIDAD, traducirValidacionModelo } from '../comunes/erroresPg.js';
import type { FiltroListadoPerfiles, PerfilEntrada, Rol } from './perfiles.schemas.js';

/** Perfil tal como lo expone el API (camelCase, igual que el resto del clúster). */
export interface Perfil {
  id: string;
  nombre: string;
  correo: string;
  rol: Rol;
  activo: boolean;
  creadoEn: Date;
}

export interface ListadoPerfiles {
  datos: Perfil[];
  total: number;
  pagina: number;
  porPagina: number;
}

const RESTRICCION_CORREO = 'perfiles_correo_unico';

function aVista(fila: PerfilModelo): Perfil {
  return {
    id: fila.id,
    nombre: fila.nombre,
    correo: fila.correo,
    rol: fila.rol,
    activo: fila.activo,
    creadoEn: fila.creadoEn,
  };
}

function noEncontrado(id: string): AppError {
  return new AppError(404, 'perfil_no_encontrado', `No existe el perfil ${id}`, { id });
}

/**
 * P-HU1: el índice único sobre lower(correo) resuelve la carrera entre dos
 * peticiones simultáneas: Postgres responde 23505 y lo traducimos a 409.
 */
function traducirErrores(err: unknown, correo: string): never {
  if (esErrorPg(err, PG_UNICIDAD, RESTRICCION_CORREO)) {
    throw new AppError(409, 'correo_ya_registrado', 'Ya existe un perfil con ese correo', {
      correo,
    });
  }
  traducirValidacionModelo(err);
  throw err;
}

/**
 * GET /perfiles — perfiles activos con filtro por rol y paginación.
 * Devuelve `total` para que el cliente calcule las páginas.
 */
export async function listarPerfiles(filtros: FiltroListadoPerfiles): Promise<ListadoPerfiles> {
  const { rows, count } = await PerfilModelo.findAndCountAll({
    where: { activo: true, ...(filtros.rol !== undefined && { rol: filtros.rol }) },
    order: [['id', 'ASC']],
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

/** POST /perfiles — crea un perfil con id generado (`usr-13`, `usr-14`, …). */
export async function crearPerfil(entrada: PerfilEntrada): Promise<Perfil> {
  try {
    const perfil = await PerfilModelo.create(entrada);
    return aVista(perfil);
  } catch (err) {
    return traducirErrores(err, entrada.correo);
  }
}

/**
 * Un perfil desactivado se trata como si no existiera en GET, PUT y DELETE
 * por id (acuerdo del grupo): responde 404 y así el MID no calcula puntajes
 * ni acepta calificaciones de perfiles dados de baja. El registro sigue en la
 * base porque sus calificaciones son históricas.
 */
const SOLO_ACTIVOS = { activo: true } as const;

/** GET /perfiles/{id} — detalle; inexistente o desactivado → 404 `perfil_no_encontrado`. */
export async function obtenerPerfil(id: string): Promise<Perfil> {
  const perfil = await PerfilModelo.findOne({ where: { id, ...SOLO_ACTIVOS } });
  if (!perfil) throw noEncontrado(id);
  return aVista(perfil);
}

/** PUT /perfiles/{id} — actualiza nombre, correo y rol → 200 / 404 / 409. */
export async function actualizarPerfil(id: string, entrada: PerfilEntrada): Promise<Perfil> {
  try {
    const [, filas] = await PerfilModelo.update(entrada, {
      where: { id, ...SOLO_ACTIVOS },
      returning: true,
    });
    const perfil = filas[0];
    if (!perfil) throw noEncontrado(id);
    return aVista(perfil);
  } catch (err) {
    if (err instanceof AppError) throw err;
    return traducirErrores(err, entrada.correo);
  }
}

/**
 * DELETE /perfiles/{id} — desactivación lógica (`activo = false`). No borra
 * el registro porque sus calificaciones siguen siendo históricas → 204 / 404
 * (también 404 si ya estaba desactivado).
 */
export async function desactivarPerfil(id: string): Promise<void> {
  const [afectadas] = await PerfilModelo.update(
    { activo: false },
    { where: { id, ...SOLO_ACTIVOS } },
  );
  if (afectadas === 0) throw noEncontrado(id);
}
