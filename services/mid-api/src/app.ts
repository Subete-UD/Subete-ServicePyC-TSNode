import express from 'express';
import type { Application, NextFunction, Request, Response } from 'express';
import { readFileSync } from 'node:fs';
import { config } from './config/env.js';
import { exigirCabeceraGateway } from './middleware/gatewayHeader.js';
import { AppError, manejadorErrores, rutaNoEncontrada } from './middleware/errores.js';
import { puntajeRouter } from './modules/puntaje/puntaje.routes.js';
import { validadasRouter } from './modules/calificaciones-validadas/calificacionesValidadas.routes.js';

interface RutaConMetodos {
  patron: RegExp;
  metodos: readonly string[];
}

function rechazarMetodoNoPermitido(rutas: readonly RutaConMetodos[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ruta = rutas.find(({ patron }) => patron.test(req.path));
    if (!ruta || ruta.metodos.includes(req.method)) {
      next();
      return;
    }

    res.setHeader('Allow', ruta.metodos.join(', '));
    next(
      new AppError(405, 'metodo_no_permitido', `El método ${req.method} no está permitido para esta ruta`, {
        metodo: req.method,
        ruta: req.path,
        metodosPermitidos: ruta.metodos,
      }),
    );
  };
}

const metodosHealth = [{ patron: /^\/health\/?$/i, metodos: ['GET'] }];
const metodosNegocio: RutaConMetodos[] = [
  { patron: /^\/perfiles\/[^/]+\/puntaje\/?$/i, metodos: ['GET'] },
  { patron: /^\/calificaciones\/validadas\/?$/i, metodos: ['POST'] },
];

const rutasDocumentadas = ['/perfiles/{id}/puntaje', '/calificaciones/validadas'] as const;
const documentacionLocal =
  config.entorno === 'development' || config.entorno === 'test'
    ? await cargarDocumentacion()
    : undefined;

async function cargarDocumentacion() {
  const [swaggerUi, YAML] = await Promise.all([
    import('swagger-ui-express'),
    import('yaml'),
  ]);
  const contrato = YAML.parse(
    readFileSync(new URL('../docs/openapi/puntaje-y-calificaciones.yaml', import.meta.url), 'utf8'),
  );
  const rutasPermitidas = new Set<string>(rutasDocumentadas);
  const paths = Object.fromEntries(
    Object.entries(contrato.paths).filter(([ruta]) => rutasPermitidas.has(ruta)),
  );

  if (Object.keys(paths).length !== rutasDocumentadas.length) {
    throw new Error('El contrato OpenAPI no define las dos rutas de negocio de mid-api.');
  }

  return {
    swaggerUi,
    contrato: { ...contrato, paths },
  };
}

/**
 * Construye la aplicación Express del mid-api.
 *
 * Nota de integración con el gateway (acordar con el líder): el gateway
 * enruta por prefijo, pero estos dos endpoints comparten prefijo con el
 * crud-api del mismo grupo, así que deben tener ruta específica prioritaria:
 *   · GET  /perfiles/{id}/puntaje          → mid-api
 *   · POST /calificaciones/validadas       → mid-api
 *   · /perfiles/* y /calificaciones/*      → crud-api
 */
export function crearApp(): Application {
  const app = express();
  //no incluir x-powered-by: Express en la cabecera de las respuestas
  app.disable('x-powered-by');
  //añadir middleware donde acepta cualquier petición <100kb
  app.use(express.json({ limit: '100kb' }));

  app.use(rechazarMetodoNoPermitido(metodosHealth));
  // Salud: 200 siempre, exenta de la cabecera del gateway (prueba de humo).
  app.get('/health', (_req, res) => {
    res.status(200).json({ estado: 'ok', servicio: 'mid-api' });
  });
 //
  if (documentacionLocal) {
    app.use('/docs', documentacionLocal.swaggerUi.serve);
    app.use('/docs', documentacionLocal.swaggerUi.setup(documentacionLocal.contrato));
  }

  // Todas las rutas de negocio pasan por la validación de la cabecera.
  app.use(exigirCabeceraGateway(config.cabeceraGateway));
  app.use(rechazarMetodoNoPermitido(metodosNegocio));
  //rutas iniciales definidas en api-mid
  app.use('/perfiles', puntajeRouter);
  app.use('/calificaciones', validadasRouter);
  //definición ante rutas diferentes y plantillas de errores
  app.use(rutaNoEncontrada);
  app.use(manejadorErrores);

  return app;
}
