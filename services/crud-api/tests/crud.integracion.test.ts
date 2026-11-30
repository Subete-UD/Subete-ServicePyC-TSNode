// Pruebas de integración contra un PostgreSQL REAL.
//
// Corren si hay DATABASE_URL_PRUEBAS (en el .env local) o PRUEBAS_BD=1 (CI).
// ⚠ BORRAN las tablas del esquema en esa base: usen una base SOLO de
// pruebas, nunca la de desarrollo ni la del despliegue.
import './entorno.js';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const activas = process.env.PRUEBAS_BD === '1';
const SECRETO = process.env.GATEWAY_SECRET ?? 'secreto-de-prueba';

let servidor: Server;
let base = '';
let cerrar: () => Promise<void> = async () => {};

interface Respuesta<T = Record<string, unknown>> {
  status: number;
  cuerpo: T;
}

async function llamar<T = Record<string, unknown>>(
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
): Promise<Respuesta<T>> {
  const respuesta = await fetch(`${base}${ruta}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', 'x-gateway-secret': SECRETO },
    ...(cuerpo !== undefined && { body: JSON.stringify(cuerpo) }),
  });
  const texto = await respuesta.text();
  return { status: respuesta.status, cuerpo: (texto ? JSON.parse(texto) : {}) as T };
}

describe('CRUD contra PostgreSQL', { skip: !activas && 'define PRUEBAS_BD=1 para correrlas' }, () => {
  before(async () => {
    // Importes dinámicos: sin PRUEBAS_BD ni siquiera se carga la conexión.
    const { sequelize, cerrarConexion } = await import('../src/db/sequelize.js');
    const { aplicarMigraciones, revertirUltima } = await import('../src/db/migrate.js');
    const { crearApp } = await import('../src/app.js');

    // Base limpia: borra lo que haya quedado de corridas anteriores.
    await sequelize.query(`
      DROP TABLE IF EXISTS calificaciones, perfiles, schema_migraciones CASCADE;
      DROP FUNCTION IF EXISTS siguiente_id_perfil(), siguiente_id_calificacion();
      DROP SEQUENCE IF EXISTS perfiles_seq, calificaciones_seq;
    `);
    await aplicarMigraciones(() => {});
    // Correrlas otra vez no debe fallar ni duplicar nada (idempotencia).
    await aplicarMigraciones(() => {});
    // El down de la semilla funciona y se puede volver a aplicar.
    await revertirUltima(() => {});
    await aplicarMigraciones(() => {});

    const app = crearApp();
    await new Promise<void>((resolver) => {
      servidor = app.listen(0, () => resolver());
    });
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    cerrar = cerrarConexion;
  });

  after(async () => {
    if (servidor) await new Promise<void>((resolver) => servidor.close(() => resolver()));
    await cerrar();
  });

  describe('semilla', () => {
    test('trae 12 perfiles activos', async () => {
      const { status, cuerpo } = await llamar<{ total: number }>('GET', '/perfiles');
      assert.equal(status, 200);
      assert.equal(cuerpo.total, 12);
    });

    /**
     * Promedio ponderado con la regla del MID (P-HU3): las calificaciones de
     * los últimos 30 días pesan el doble. La insignia final también depende
     * de los viajes completados y cancelaciones que reporte Reservas; aquí se
     * comprueba que la parte de las calificaciones deja cada perfil objetivo
     * en su rango.
     */
    async function promedioPonderado(perfilId: string): Promise<{ promedio: number; total: number }> {
      const { cuerpo } = await llamar<{ datos: { estrellas: number; creadoEn: string }[] }>(
        'GET',
        `/calificaciones?paraPerfilId=${perfilId}&porPagina=100`,
      );
      const hace30Dias = Date.now() - 30 * 24 * 60 * 60 * 1000;
      let suma = 0;
      let pesos = 0;
      for (const c of cuerpo.datos) {
        const peso = Date.parse(c.creadoEn) >= hace30Dias ? 2 : 1;
        suma += c.estrellas * peso;
        pesos += peso;
      }
      return { promedio: pesos === 0 ? 0 : suma / pesos, total: cuerpo.datos.length };
    }

    test('deja un perfil confiable: usr-01 con promedio ponderado >= 4.5', async () => {
      const { promedio } = await promedioPonderado('usr-01');
      assert.ok(promedio >= 4.5, `usr-01 tiene ${promedio}`);
    });

    test('deja un perfil en observación: usr-03 con promedio ponderado < 3.5', async () => {
      const { promedio } = await promedioPonderado('usr-03');
      assert.ok(promedio < 3.5, `usr-03 tiene ${promedio}`);
    });

    test('deja un perfil regular: usr-02 entre 3.5 y 4.5', async () => {
      const { promedio } = await promedioPonderado('usr-02');
      assert.ok(promedio >= 3.5 && promedio < 4.5, `usr-02 tiene ${promedio}`);
    });

    test('deja un perfil nuevo: usr-04 con una sola calificación', async () => {
      const { total } = await promedioPonderado('usr-04');
      assert.equal(total, 1);
    });
  });

  describe('perfiles (P-HU1)', () => {
    let creadoId = '';

    test('POST crea un perfil con id usr-13 y responde camelCase', async () => {
      const { status, cuerpo } = await llamar<Record<string, unknown>>('POST', '/perfiles', {
        nombre: 'Prueba Integración',
        correo: 'prueba.integracion@ejemplo.edu.co',
        rol: 'pasajero',
      });
      assert.equal(status, 201);
      assert.equal(cuerpo.id, 'usr-13');
      assert.equal(cuerpo.activo, true);
      assert.ok(typeof cuerpo.creadoEn === 'string');
      creadoId = cuerpo.id as string;
    });

    test('correo repetido (aunque cambien mayúsculas) → 409 correo_ya_registrado', async () => {
      const { status, cuerpo } = await llamar<{ codigo: string }>('POST', '/perfiles', {
        nombre: 'Otra Persona',
        correo: 'PRUEBA.Integracion@ejemplo.edu.co',
        rol: 'conductor',
      });
      assert.equal(status, 409);
      assert.equal(cuerpo.codigo, 'correo_ya_registrado');
    });

    test('GET /perfiles/{id} → 200; inexistente → 404 perfil_no_encontrado', async () => {
      assert.equal((await llamar('GET', `/perfiles/${creadoId}`)).status, 200);
      const { status, cuerpo } = await llamar<{ codigo: string }>('GET', '/perfiles/usr-999');
      assert.equal(status, 404);
      assert.equal(cuerpo.codigo, 'perfil_no_encontrado');
    });

    test('PUT actualiza; con el correo de otro perfil → 409; inexistente → 404', async () => {
      const ok = await llamar<{ rol: string }>('PUT', `/perfiles/${creadoId}`, {
        nombre: 'Prueba Editada',
        correo: 'prueba.integracion@ejemplo.edu.co',
        rol: 'ambos',
      });
      assert.equal(ok.status, 200);
      assert.equal(ok.cuerpo.rol, 'ambos');

      const choque = await llamar('PUT', `/perfiles/${creadoId}`, {
        nombre: 'Prueba Editada',
        correo: 'laura.gomez@ejemplo.edu.co',
        rol: 'ambos',
      });
      assert.equal(choque.status, 409);

      const noExiste = await llamar('PUT', '/perfiles/usr-999', {
        nombre: 'Nadie',
        correo: 'nadie@ejemplo.edu.co',
        rol: 'pasajero',
      });
      assert.equal(noExiste.status, 404);
    });

    test('filtro por rol y paginación', async () => {
      const { cuerpo } = await llamar<{
        datos: { rol: string }[];
        total: number;
        porPagina: number;
      }>('GET', '/perfiles?rol=conductor&pagina=1&porPagina=2');
      assert.equal(cuerpo.porPagina, 2);
      assert.equal(cuerpo.datos.length, 2);
      assert.equal(cuerpo.total, 3); // usr-01, usr-03, usr-04 en la semilla
      assert.ok(cuerpo.datos.every((p) => p.rol === 'conductor'));

      const pagina2 = await llamar<{ datos: unknown[] }>(
        'GET',
        '/perfiles?rol=conductor&pagina=2&porPagina=2',
      );
      assert.equal(pagina2.cuerpo.datos.length, 1);
    });

    test('DELETE desactiva (204): sale del listado y GET/PUT/DELETE por id dan 404', async () => {
      assert.equal((await llamar('DELETE', `/perfiles/${creadoId}`)).status, 204);

      const listado = await llamar<{ datos: { id: string }[]; total: number }>(
        'GET',
        '/perfiles?porPagina=100',
      );
      assert.ok(!listado.cuerpo.datos.some((p) => p.id === creadoId));
      assert.equal(listado.cuerpo.total, 12);

      const detalle = await llamar<{ codigo: string }>('GET', `/perfiles/${creadoId}`);
      assert.equal(detalle.status, 404);
      assert.equal(detalle.cuerpo.codigo, 'perfil_no_encontrado');

      const editar = await llamar('PUT', `/perfiles/${creadoId}`, {
        nombre: 'Ya No Existe',
        correo: 'prueba.integracion@ejemplo.edu.co',
        rol: 'pasajero',
      });
      assert.equal(editar.status, 404);

      // Desactivar dos veces: la segunda ya no lo encuentra.
      assert.equal((await llamar('DELETE', `/perfiles/${creadoId}`)).status, 404);
      assert.equal((await llamar('DELETE', '/perfiles/usr-999')).status, 404);
    });

    test('el registro desactivado sigue en la base (sus calificaciones son históricas)', async () => {
      const { Perfil } = await import('../src/db/models/index.js');
      const fila = await Perfil.findByPk(creadoId);
      assert.ok(fila);
      assert.equal(fila.activo, false);
    });
  });

  describe('calificaciones (P-HU2)', () => {
    const nueva = {
      reservaId: 'res-9001',
      dePerfilId: 'usr-07',
      paraPerfilId: 'usr-01',
      estrellas: 4,
      comentario: 'Buen viaje',
    };

    test('POST crea la calificación → 201', async () => {
      const { status, cuerpo } = await llamar<Record<string, unknown>>(
        'POST',
        '/calificaciones',
        nueva,
      );
      assert.equal(status, 201);
      assert.equal(cuerpo.id, 'cal-0021');
      assert.equal(cuerpo.reservaId, 'res-9001');
      assert.equal(cuerpo.estrellas, 4);
    });

    test('calificar dos veces la misma reserva → 409 calificacion_duplicada', async () => {
      const { status, cuerpo } = await llamar<{ codigo: string }>('POST', '/calificaciones', {
        ...nueva,
        estrellas: 1,
      });
      assert.equal(status, 409);
      assert.equal(cuerpo.codigo, 'calificacion_duplicada');
    });

    test('la otra persona del viaje sí puede calificar la misma reserva', async () => {
      const { status } = await llamar('POST', '/calificaciones', {
        ...nueva,
        dePerfilId: 'usr-01',
        paraPerfilId: 'usr-07',
      });
      assert.equal(status, 201);
    });

    test('perfil inexistente → 400 perfil_inexistente', async () => {
      const { status, cuerpo } = await llamar<{ codigo: string; detalle: { campo: string } }>(
        'POST',
        '/calificaciones',
        { ...nueva, reservaId: 'res-9002', paraPerfilId: 'usr-999' },
      );
      assert.equal(status, 400);
      assert.equal(cuerpo.codigo, 'perfil_inexistente');
      assert.equal(cuerpo.detalle.campo, 'paraPerfilId');
    });

    test('dos POST simultáneos de la misma calificación: uno 201 y otro 409', async () => {
      const cuerpo = { ...nueva, reservaId: 'res-9003' };
      const estados = (
        await Promise.all([
          llamar('POST', '/calificaciones', cuerpo),
          llamar('POST', '/calificaciones', cuerpo),
        ])
      )
        .map((r) => r.status)
        .sort();
      assert.deepEqual(estados, [201, 409]);
    });

    test('filtros paraPerfilId / dePerfilId, más recientes primero', async () => {
      const { cuerpo } = await llamar<{
        datos: { paraPerfilId: string; creadoEn: string }[];
        total: number;
      }>('GET', '/calificaciones?paraPerfilId=usr-01&porPagina=100');
      assert.ok(cuerpo.total >= 6);
      assert.ok(cuerpo.datos.every((c) => c.paraPerfilId === 'usr-01'));
      const fechas = cuerpo.datos.map((c) => Date.parse(c.creadoEn));
      assert.deepEqual(fechas, [...fechas].sort((a, b) => b - a));

      const de = await llamar<{ datos: { dePerfilId: string }[] }>(
        'GET',
        '/calificaciones?dePerfilId=usr-01',
      );
      assert.ok(de.cuerpo.datos.length > 0);
      assert.ok(de.cuerpo.datos.every((c) => c.dePerfilId === 'usr-01'));
    });

    test('estrellas fuera de 1 a 5 → 400 y no se guarda nada', async () => {
      const antes = await llamar<{ total: number }>('GET', '/calificaciones?dePerfilId=usr-12');
      for (const estrellas of [0, 6]) {
        const { status } = await llamar('POST', '/calificaciones', {
          ...nueva,
          reservaId: 'res-9004',
          dePerfilId: 'usr-12',
          estrellas,
        });
        assert.equal(status, 400);
      }
      const despues = await llamar<{ total: number }>('GET', '/calificaciones?dePerfilId=usr-12');
      assert.equal(despues.cuerpo.total, antes.cuerpo.total);
    });

    test('perfil desactivado (emisor o destinatario) → 400 perfil_inexistente', async () => {
      const creado = await llamar<{ id: string }>('POST', '/perfiles', {
        nombre: 'Perfil De Baja',
        correo: 'perfil.de.baja@ejemplo.edu.co',
        rol: 'ambos',
      });
      assert.equal(creado.status, 201);
      assert.equal((await llamar('DELETE', `/perfiles/${creado.cuerpo.id}`)).status, 204);

      const comoDestinatario = await llamar<{ codigo: string; detalle: { campo: string } }>(
        'POST',
        '/calificaciones',
        { ...nueva, reservaId: 'res-9008', dePerfilId: 'usr-12', paraPerfilId: creado.cuerpo.id },
      );
      assert.equal(comoDestinatario.status, 400);
      assert.equal(comoDestinatario.cuerpo.codigo, 'perfil_inexistente');
      assert.equal(comoDestinatario.cuerpo.detalle.campo, 'paraPerfilId');

      const comoEmisor = await llamar<{ codigo: string; detalle: { campo: string } }>(
        'POST',
        '/calificaciones',
        { ...nueva, reservaId: 'res-9008', dePerfilId: creado.cuerpo.id, paraPerfilId: 'usr-12' },
      );
      assert.equal(comoEmisor.status, 400);
      assert.equal(comoEmisor.cuerpo.detalle.campo, 'dePerfilId');
    });

    test('auto-calificación → 400 auto_calificacion', async () => {
      const { status, cuerpo } = await llamar<{ codigo: string }>('POST', '/calificaciones', {
        ...nueva,
        reservaId: 'res-9005',
        paraPerfilId: nueva.dePerfilId,
      });
      assert.equal(status, 400);
      assert.equal(cuerpo.codigo, 'auto_calificacion');
    });
  });

  describe('la base también protege las reglas (si alguien se salta la validación)', () => {
    test('el service traduce los errores de la base a 400', async () => {
      const { crearCalificacion } = await import(
        '../src/modules/calificaciones/calificaciones.service.js'
      );
      const { AppError } = await import('../src/middleware/errores.js');
      const base = { reservaId: 'res-9006', dePerfilId: 'usr-08', paraPerfilId: 'usr-09' };

      await assert.rejects(crearCalificacion({ ...base, estrellas: 6 }), (err: unknown) => {
        return err instanceof AppError && err.status === 400 && err.codigo === 'datos_invalidos';
      });
      await assert.rejects(
        crearCalificacion({ ...base, paraPerfilId: 'usr-08', estrellas: 5 }),
        (err: unknown) => {
          return err instanceof AppError && err.status === 400 && err.codigo === 'auto_calificacion';
        },
      );
    });

    test('un INSERT directo con estrellas 9 o auto-calificación lo rechaza Postgres', async () => {
      const { sequelize } = await import('../src/db/sequelize.js');
      await assert.rejects(
        sequelize.query(
          `INSERT INTO calificaciones (reserva_id, de_perfil_id, para_perfil_id, estrellas)
           VALUES ('res-9007', 'usr-08', 'usr-09', 9)`,
        ),
        /calificaciones_estrellas_rango/,
      );
      await assert.rejects(
        sequelize.query(
          `INSERT INTO calificaciones (reserva_id, de_perfil_id, para_perfil_id, estrellas)
           VALUES ('res-9007', 'usr-08', 'usr-08', 5)`,
        ),
        /calificaciones_no_auto/,
      );
    });
  });
});
