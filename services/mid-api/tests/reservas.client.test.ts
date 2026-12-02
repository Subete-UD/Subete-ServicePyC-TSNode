import './entorno.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/middleware/errores.js';
import { crearClienteReservas, type OpcionesClienteReservas } from '../src/clients/reservas.client.js';

function opts(fetchFn: typeof fetch, gestor?: any): OpcionesClienteReservas {
  const g =
    gestor ??
    {
      obtener: async () => 'tok',
    };
  return {
    base: 'http://vecino-prueba',
    gestor: g as never,
    timeoutMs: 100,
    reintentos: 1,
    esperaBaseMs: 1,
    fetchFn,
  };
}

test('listarPorUsuario filtra por usuario, pagina y normaliza reservas', async () => {
  const paginasSolicitadas: number[] = [];
  const fetchFn: typeof fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get('usuarioId'), 'usr-05');
    assert.equal(url.searchParams.get('limit'), '100');
    const page = Number(url.searchParams.get('page'));
    paginasSolicitadas.push(page);
    const data =
      page === 1
        ? Array.from({ length: 100 }, (_, indice) => ({
            id: `res-${indice + 1}`,
            estado: 'completada',
            pasajero_id: 'usr-05',
            conductor_id: 'usr-12',
            ruta_id: 'ruta-1',
          }))
        : [{
            id: 'res-101',
            estado: 'cancelada',
            pasajeroId: 'usr-05',
          }];
    return new Response(
      JSON.stringify({ data, pagination: { page, limit: 100, total: 101, totalPages: 2 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const cliente = crearClienteReservas(opts(fetchFn));

  const reservas = await cliente.listarPorUsuario('usr-05');

  assert.deepEqual(paginasSolicitadas, [1, 2]);
  assert.equal(reservas.length, 101);
  assert.deepEqual(reservas[0], {
    id: 'res-1',
    estado: 'completada',
    pasajeroId: 'usr-05',
    conductorId: 'usr-12',
    rutaId: 'ruta-1',
  });
  assert.deepEqual(reservas[100], {
    id: 'res-101',
    estado: 'cancelada',
    pasajeroId: 'usr-05',
  });
});

test('listarPorUsuario devuelve una lista vacía cuando no hay reservas', async () => {
  let llamadas = 0;
  const fetchFn: typeof fetch = async () => {
    llamadas += 1;
    return new Response(
      JSON.stringify({ data: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const cliente = crearClienteReservas(opts(fetchFn));

  const reservas = await cliente.listarPorUsuario('usr-05');

  assert.deepEqual(reservas, []);
  assert.equal(llamadas, 1);
});

test('listarPorUsuario: cuerpo fuera de contrato → 503 reservas_no_disponible', async () => {
  const fetchFn: typeof fetch = async () =>
    new Response(
      // Forma que NO es la del contrato: debe rechazarse, no leerse a ciegas.
      JSON.stringify({ datos: [], total: 0, pagina: 1, porPagina: 100 }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  const cliente = crearClienteReservas(opts(fetchFn));
  try {
    await cliente.listarPorUsuario('usr-05');
    assert.fail('debía lanzar');
  } catch (err) {
    assert.ok(err instanceof AppError);
    assert.equal(err.status, 503);
    assert.equal(err.codigo, 'reservas_no_disponible');
  }
});

test('listarPorUsuario: 400 del validador (parámetros desconocidos) → se propaga como negocio', async () => {
  const fetchFn: typeof fetch = async () =>
    new Response(JSON.stringify({ codigo: 'parametros_desconocidos', mensaje: 'x', detalle: {} }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
  const cliente = crearClienteReservas(opts(fetchFn));
  try {
    await cliente.listarPorUsuario('usr-05');
    assert.fail('debía lanzar');
  } catch (err) {
    assert.ok(err instanceof AppError);
    assert.equal(err.status, 400);
    assert.equal(err.codigo, 'parametros_desconocidos');
    assert.equal(err.detalle.contexto, 'reservas');
  }
});

test('obtener normaliza snake_case incluyendo conductor_id', async () => {
  const fetchFn: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        id: 'res-1',
        estado: 'completada',
        pasajero_id: 'usr-12',
        conductor_id: 'usr-05',
        ruta_id: 'ruta-1',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  const cliente = crearClienteReservas(opts(fetchFn));
  const r = await cliente.obtener('res-1');
  assert.equal(r.id, 'res-1');
  assert.equal(r.pasajeroId, 'usr-12');
  assert.equal(r.conductorId, 'usr-05');
  assert.equal(r.rutaId, 'ruta-1');
});

test('obtener 404 → reserva_no_encontrada con detalle.reservaId', async () => {
  const fetchFn: typeof fetch = async () =>
    new Response(JSON.stringify({ codigo: 'ruta_no_encontrada', mensaje: 'x', detalle: {} }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  const cliente = crearClienteReservas(opts(fetchFn));
  try {
    await cliente.obtener('res-404');
    assert.fail('debía lanzar');
  } catch (err) {
    assert.ok(err instanceof AppError);
    assert.equal(err.status, 404);
    assert.equal(err.codigo, 'reserva_no_encontrada');
    assert.equal(err.detalle.reservaId, 'res-404');
  }
});

test('obtener red caída → 503 reservas_no_disponible tras reintentos', async () => {
  const fetchFn: typeof fetch = async () => {
    throw new TypeError('fetch failed');
  };
  const cliente = crearClienteReservas(opts(fetchFn));
  try {
    await cliente.obtener('res-1');
    assert.fail('debía lanzar');
  } catch (err) {
    assert.ok(err instanceof AppError);
    assert.equal(err.status, 503);
    assert.equal(err.codigo, 'reservas_no_disponible');
  }
});

test('obtener: 401 renueva token y reintenta una sola vez (éxito)', async () => {
  let tokenCalls = 0;
  const gestor = {
    obtener: async (forzar = false) => {
      tokenCalls += 1;
      return forzar ? 'tok-2' : 'tok-1';
    },
  };
  let reservasCalls = 0;
  const fetchFn: typeof fetch = async (_url, init) => {
    const url = String(_url);
    if (url.endsWith('/reservas/res-1')) {
      reservasCalls += 1;
      const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (auth === 'Bearer tok-1') {
        return new Response('unauth', { status: 401 });
      }
      return new Response(
        JSON.stringify({ id: 'res-1', estado: 'completada', pasajero_id: 'usr-12', conductor_id: 'usr-05' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response('nf', { status: 404 });
  };
  const cliente = crearClienteReservas({
    base: 'http://vecino-prueba',
    gestor: gestor as never,
    timeoutMs: 100,
    reintentos: 0,
    esperaBaseMs: 1,
    fetchFn,
  });
  const r = await cliente.obtener('res-1');
  assert.equal(r.id, 'res-1');
  assert.equal(tokenCalls, 2);
  assert.equal(reservasCalls, 2);
});
