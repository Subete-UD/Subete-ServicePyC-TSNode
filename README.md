# Subete-ServicePyC-TSNode — Grupo B: Pasajeros y reputación

Repositorio del **Grupo B — Pasajeros y reputación** del clúster **Súbete** (viajes compartidos en carro entre estudiantes), para el proyecto final de la Electiva de Desarrollo Web Backend.

Este repositorio contiene **dos servicios independientes**:

| Servicio | Tipo | Responsabilidad |
| --- | --- | --- |
| `services/crud-api` | API CRUD | Perfiles y calificaciones, con su PostgreSQL propio |
| `services/mid-api` | API MID | Puntaje de confianza e insignias; calificaciones validadas contra Reservas |

---

## Índice

1. [Arquitectura utilizada y por qué](#1-arquitectura-utilizada-y-por-qué)
2. [Qué va en cada parte](#2-qué-va-en-cada-parte)
3. [Descripción de las APIs](#3-descripción-de-las-apis)
4. [Lenguaje y framework](#4-lenguaje-y-framework)
5. [Metodología de Trabajo](#5-metodología-de-trabajo)
6. [Dependencias](#6-dependencias)
7. [Variables de entorno](#7-variables-de-entorno)
8. [Cómo ejecutar localmente](#8-cómo-ejecutar-localmente)
9. [Cómo correr las pruebas](#9-cómo-correr-las-pruebas)
10. [Flujo del pipeline (GitHub Actions)](#10-flujo-del-pipeline-github-actions)
11. [Despliegue en Azure: ACR y Container Apps](#11-despliegue-en-azure-acr-y-container-apps)
12. [Integración con el clúster Súbete](#12-integración-con-el-clúster-súbete)
13. [Ficha del API de tercero](#13-ficha-del-api-de-tercero)
14. [Integrantes](#14-integrantes)

---

## 1. Arquitectura utilizada y por qué

Construimos **dos microservicios separados** (`crud-api` y `mid-api`) en lugar de un monolito o un solo despliegue acoplado, porque:

- **Aíslan responsabilidades:** el CRUD es dueño de los datos (perfiles y calificaciones en PostgreSQL); el MID no es dueño de datos básicos: aplica reglas de negocio combinando llamadas a otros servicios.
- **Aíslan dependencias:** el CRUD solo necesita `express` y `sequelize` (con el driver `pg`); el MID necesita clientes HTTP resilientes, tokens y el cliente de OpenAI Moderation. Una vulnerabilidad o actualización en uno no afecta al otro.
- **Aíslan ciclos de despliegue y escalado:** cada servicio tiene su propia imagen Docker, su propia URL estable y su propio ciclo de publicación. Si solo cambian las reglas de reputación, se redespliega únicamente el MID.
- **Permite fallos controlados:** si el MID se cae, el CRUD sigue sirviendo perfiles (y viceversa); el MID degrada según su plan de degradación.

Nos integramos con el resto del clúster Súbete mediante **contratos OpenAPI** y un **API Gateway** que:

1. emite y valida **tokens JWT** con flujo **Client Credentials** y **alcances** (`perfiles:leer`, `reservas:leer`, …);
2. enruta según los contratos;
3. agrega una **cabecera secreta** (`X-Gateway-Secret`) a cada petición reenviada — **nuestros servicios la exigen y rechazan con 401 cualquier llamada directa**, para que nadie use el servicio saltándose el gateway.

<img width="1601" height="961" alt="DiagramaGrupoB" src="https://github.com/user-attachments/assets/362b07ec-4845-4801-8774-4a103a5700c7" />




Reglas transversales que cumplen ambos servicios:

- **Formato de error común** del clúster en todas las respuestas de error: `{ "codigo": "...", "mensaje": "...", "detalle": {} }`.
- **`GET /health` responde `200`** en ambos servicios (exento de la cabecera del gateway para la prueba de humo).
- **Ningún servicio lee la base de datos de otro**: el MID consume al CRUD por API, nunca por SQL.
- **Nada hardcodeado**: URLs, credenciales y parámetros viven en variables de entorno (ver [`.env.example`](.env.example), sin secretos reales).

---

## 2. Qué va en cada parte

```text
Subete-ServicePyC-TSNode/
├── .github/
│   └── workflows/
│       ├── ci.yml                  # PR abierto/actualizado: typecheck, pruebas, linter OpenAPI, build Docker
│       └── deploy.yml              # PR fusionado a main: publica imagen, despliega y prueba /health
├── services/
│   ├── crud-api/                   # Servicio CRUD: perfiles y calificaciones + PostgreSQL
│   │   ├── docs/openapi/           # Contrato OpenAPI de la API CRUD (lo revisa el clúster por PR)
│   │   ├── src/
│   │   │   ├── config/             # env.ts: carga y valida variables de entorno (falla al arrancar si faltan)
│   │   │   ├── middleware/         # Cabecera del gateway (401) y manejador del error común
│   │   │   ├── modules/
│   │   │   │   ├── perfiles/       # schemas (validación) → service (modelo Sequelize) → controller → routes
│   │   │   │   └── calificaciones/ # ídem, con reglas 400/409 de calificación
│   │   │   ├── db/                 # conexión Sequelize, modelos (Perfil, Calificacion), migraciones y semilla (Umzug)
│   │   │   ├── app.ts              # arma Express: /health → cabecera → rutas → 404 → errores
│   │   │   └── server.ts           # arranca, verifica la BD y apaga ordenadamente
│   │   ├── tests/                  # pruebas unitarias y de API (sin necesidad de base de datos)
│   │   ├── Dockerfile              # imagen multi-stage (builder + runner sin devDependencies)
│   │   ├── package.json            # scripts: dev, build, typecheck, test, db:migrar, lint:openapi
│   │   ├── tsconfig.json           # typecheck de src + tests
│   │   └── tsconfig.build.json     # compilación de producción (solo src → dist)
│   └── mid-api/                    # Servicio MID: puntaje de confianza y calificaciones validadas
│       ├── docs/openapi/           # Contrato OpenAPI de la API MID (incluye plan de degradación)
│       ├── src/
│       │   ├── config/             # env.ts: gateway, URLs de vecinos, alcances, HTTP y OpenAI Moderation
│       │   ├── middleware/         # Igual que el CRUD (cada servicio es autónomo)
│       │   ├── clients/            # http.ts (timeout/reintentos), tokens.ts (401 → renueva y reintenta),
│       │   │                       # reservas.client.ts, crud.client.ts, openai.moderation.client.ts (caché + degradación)
│       │   ├── modules/
│       │   │   ├── comunes/        # validaciones compartidas de cuerpos y parámetros
│       │   │   ├── puntaje/        # reputacion.ts (reglas puras) + servicio, controller y rutas
│       │   │   └── calificaciones-validadas/  # reglas de P-HU4
│       │   ├── app.ts
│       │   └── server.ts
│       ├── tests/                  # reglas del MID, mocks de Reservas/CRUD/OpenAI Moderation, token 401
│       ├── Dockerfile
│       └── package.json
├── .env.example                    # Plantilla de variables de entorno (sin secretos reales)
├── spectral-ruleset.yaml           # Reglas del linter de OpenAPI usado por el pipeline
└── README.md                       # Este documento
```

**Frontera con el repositorio del clúster:** la configuración del gateway, los contratos oficiales (copia de los de aquí, modificados por PR aprobado por los consumidores) y el `GATEWAY.md` viven en el **repositorio del clúster**, no aquí. Este repositorio solo publica el código de nuestros dos servicios y sus contratos de referencia. El **diagrama de arquitectura** del clúster queda en el repositorio del clúster y debe enlazarse aquí cuando esté publicado _(pendiente: enlace)_.

---

## 3. Descripción de las APIs

### 3.1 `crud-api` — Perfiles y calificaciones (PostgreSQL)

| Método y ruta | Qué hace | Códigos |
| --- | --- | --- |
| `GET /health` | Prueba de humo | 200 |
| `GET /perfiles` | Lista con filtros `rol` y paginación (`pagina`, `porPagina`) | 200, 400, 401 |
| `POST /perfiles` | Crea perfil (id autogenerado `usr-…`) | 201, 400, 401, **409** `correo_ya_registrado` |
| `GET /perfiles/{id}` | Detalle | 200, 401, 404 |
| `PUT /perfiles/{id}` | Actualiza `nombre`, `correo`, `rol` | 200, 400, 401, 404, 409 |
| `DELETE /perfiles/{id}` | **Desactiva** (borrado lógico; conserva el histórico) | 204, 401, 404 |
| `GET /calificaciones` | Lista con filtros `paraPerfilId`, `dePerfilId` y paginación | 200, 400, 401 |
| `POST /calificaciones` | Crea calificación | 201, 400, 401, **409** `calificacion_duplicada` |

Reglas clave (historias P-HU1 y P-HU2):

- Tablas: `perfiles` (`id`, `nombre`, `correo` **único**, `rol` ∈ `pasajero|conductor|ambos`, `activo`, `creado_en`) y `calificaciones` (`id`, `reserva_id`, `de_perfil_id`, `para_perfil_id`, `estrellas` 1–5, `comentario`, `creado_en`; **única por `reserva_id` + `de_perfil_id`**).
- Estrellas fuera de 1–5 → `400`; **auto-calificación → `400 auto_calificacion`**; correo repetido → `409`; dos calificaciones de la misma reserva por el mismo autor → `409`.
- Persistencia con **Sequelize**: modelos `Perfil` y `Calificacion` en `src/db/models/` (un perfil hace y recibe muchas calificaciones). Las restricciones (correo único sin distinguir mayúsculas, CHECK de rol y estrellas, no auto-calificación, unicidad por reserva y autor) viven en la base, así que dos peticiones simultáneas nunca rompen las reglas.
- Migraciones de Sequelize en `src/db/migraciones/` (ejecutadas con Umzug, registradas en `schema_migraciones`, cada una con `up` y `down`): `0001` perfiles, `0002` calificaciones y `0003` semilla **provisional** de **12 perfiles** (`usr-01` … `usr-12`) y 20 calificaciones con fechas relativas a la siembra. Los `reserva_id` y los conductores están pendientes de acordar con Reservas y Rutas.

### 3.2 `mid-api` — Puntaje de confianza y calificaciones validadas

| Método y ruta | Qué hace | Códigos |
| --- | --- | --- |
| `GET /health` | Prueba de humo | 200 |
| `GET /perfiles/{id}/puntaje` | Puntaje 0–5 + insignia de un perfil | 200, 401, 404, **503** |
| `POST /calificaciones/validadas` | Califica un viaje **real y completado** | 201, 400, 401, 403, 404, 409, 503 |

**Reglas de `GET /perfiles/{id}/puntaje` (P-HU3):**

1. Perfil inexistente → `404 perfil_no_encontrado`.
2. **Promedio ponderado** de estrellas: las calificaciones de los últimos **30 días pesan el doble**.
3. Consulta a **Reservas** (`GET /reservas?usuarioId&estado`, alcance `reservas:leer`) la **tasa de cancelación** (`canceladas / total`) y los **viajes completados**.
4. `puntaje = promedioPonderado − tasaCancelacion × 2`, limitado entre **0 y 5**.
5. Insignia: **`nuevo`** (< 5 viajes completados, manda sobre el puntaje) → **`confiable`** (puntaje ≥ 4.5 y tasa < 10%) → **`en_observacion`** (puntaje < 3.5 o tasa > 30%) → **`regular`** (el resto).
6. **Si Reservas no responde → `503`** (no se calcula un puntaje incompleto).

**Reglas de `POST /calificaciones/validadas` (P-HU4):** recibe `{ reservaId, deId, paraId, estrellas, comentario }` y, en orden: reserva inexistente → `404`; estado distinto de `completada` → `409 reserva_no_completada`; perfiles que no participaron → `403 no_participante`; si hay comentario, se modera con OpenAI Moderation API (inapropiado → `400 comentario_no_permitido`; si OpenAI falla, plan de degradación); si todo está bien, crea la calificación en el crud-api → `201`.

**Consumo resiliente:** token Client Credentials cacheado con renovación proactiva; ante **401 renueva y reintenta una sola vez**; **403** no se reintenta (error de permisos); **404/409/400** se propagan como negocio; **503, timeouts y red caída** se reintentan con límite y se traducen al error común.

---

## 4. Lenguaje y framework

- **Lenguaje:** **TypeScript** (tipado estricto, `strict`, `noUncheckedIndexedAccess`).
- **Runtime:** **Node.js** ≥ 22 (probado con Node 24).
- **Framework web:** **Express 5**.

Dentro del clúster Súbete, **al menos un grupo debe usar un lenguaje y un framework distintos** a los demás (por ejemplo, Python + FastAPI o Java + Spring Boot). Nuestro grupo cumple su parte con **TypeScript + Express**; la diversidad total del clúster queda documentada en la tabla del repositorio del clúster. Justamente por eso todo se integra por **contratos OpenAPI**: el lenguaje con el que esté escrito cada servicio no importa.

---

## 5. Metodología de Trabajo

Para organizar y planificar el desarrollo del proyecto, utilizamos Jira bajo la metodología ágil Scrumban, combinando la planificación por sprints con el seguimiento continuo del trabajo. El tablero permitió priorizar tareas, asignar responsabilidades y visualizar el avance del equipo, manteniendo la trazabilidad entre historias de usuario y entregables.

<img width="1600" height="690" alt="image" src="https://github.com/user-attachments/assets/41060cdc-6e27-4241-a238-bd9ea74134c7" />
**Visualización resumen de ambiente de trabajo en Jira**
El trabajo se estructuró a partir de las historias de usuario y sus criterios de aceptación. En Jira se registraron las actividades necesarias para implementar y validar cada funcionalidad, por ejemplo:

- Diseño e implementación del CRUD de perfiles y calificaciones.
- Migraciones, modelos y persistencia de datos con PostgreSQL.
- Desarrollo del puntaje de confianza y la insignia de cada perfil.
- Validación de calificaciones contra Reservas y moderación de comentarios.
- Contratos OpenAPI, pruebas automatizadas, integración continua y despliegue.



Las tareas se asignaron a los integrantes según su responsabilidad. Jira permitió organizar el trabajo y mantener trazabilidad entre los requisitos, las actividades de desarrollo y las entregas realizadas.

El tablero se dividió en las siguientes líneas de trabajo:

- **[PS0TSNODE-10: Gestión de Perfiles](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-10)**. Incluye [P-HU1](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-6), que implementó el modelo de perfiles en PostgreSQL con Sequelize y el CRUD completo de perfiles.
- **[PS0TSNODE-11: Gestión de Reputación](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-11)**. Comprende [P-HU2](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-7), la creación y consulta de calificaciones; [P-HU3](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-8), el puntaje ponderado e insignias; y [P-HU4](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-9), la validación de calificaciones contra Reservas.
- **[PS0TSNODE-12: Documentación Técnica](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-12)**. Incluye los contratos OpenAPI CRUD y MID, sus correcciones derivadas de Schemathesis, el diagrama de arquitectura y el README del proyecto.
- **[PS0TSNODE-32: IaaS](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-32)**. Abarca la base PostgreSQL, la configuración de Azure y los endpoints `/health`.
- **[PS0TSNODE-33: Comunicación entre servicios](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-33)**. Incluye la configuración de las APIs con el API Gateway y la integración con una API de terceros.
- **[PS0TSNODE-34: CI/CD](https://udistrital-team-pqywwkcn.atlassian.net/browse/PS0TSNODE-34)**. Contiene las pruebas unitarias de las APIs y la configuración del pipeline automatizado.

<img width="1470" height="562" alt="image" src="https://github.com/user-attachments/assets/8effbe21-6d9c-436e-951b-15beff7a9dc5" />
**Visualización cronograma**
### Sprints

#### Sprint 1 — Desarrollo principal

**Periodo:** 19 al 26 de noviembre de 2026

Se desarrollaron las funcionalidades principales de las API-CRUD y API-MID, incluyendo creación de perfiles, calificaciones y consulta de puntajes. Se completaron los contratos OpenAPI, las pruebas unitarias, la configuración de PostgreSQL, el endpoint `/health` y la integración con servicios externos. El sprint finalizó con 11 de 16 ítems completados (69%), dejando pendientes tareas de infraestructura, API Gateway, documentación y CI/CD.

- [Resumen del Sprint 1](https://drive.google.com/file/d/1FqwVPa4nVFlpA94ttEdIeWLgA6aHtZt9/view?usp=drive_link)

#### Sprint 2 — Infraestructura e integración

**Periodo:** 26 de noviembre al 1 de diciembre de 2026

Se completaron las tareas pendientes de infraestructura y documentación: configuración de Azure, integración de las APIs con el API Gateway, diagrama de arquitectura, README y pipeline CI/CD. El sprint cerró con 5 de 5 incidencias completadas (100%), dejando preparado el entorno para el despliegue y la integración del sistema.

- [Resumen del Sprint 2]([docs/sprints/resumen-sprint-2.pdf](https://drive.google.com/file/d/1h2IWgKl_9v4p9bY_HeWeNn5djL5kuEy5/view?usp=drive_link))

---

## 6. Dependencias

### `services/crud-api`

| Paquete | Tipo | Qué hace |
| --- | --- | --- |
| `express` | dependencia | Framework web: rutas, middlewares y manejo de errores |
| `sequelize` | dependencia | ORM: modelos `Perfil` y `Calificacion`, consultas parametrizadas y migraciones con `QueryInterface` |
| `umzug` | dependencia | Ejecuta las migraciones de Sequelize en orden y registra cuáles ya se aplicaron |
| `pg` | dependencia | Driver de PostgreSQL que usa Sequelize por debajo |
| `dotenv` | dependencia | Carga las variables de entorno desde `.env` (sin subirlas a git) |
| `typescript` | desarrollo | Compilador/typecheck (`tsc`) |
| `tsx` | desarrollo | Ejecuta y observa TypeScript en desarrollo y en las pruebas |
| `@types/express` | desarrollo | Tipos de Express |
| `@types/pg` | desarrollo | Tipos de `pg` |
| `@types/node` | desarrollo | Tipos de Node (`node:test`, `crypto`, `fetch`, …) |

### `services/mid-api`

| Paquete | Tipo | Qué hace |
| --- | --- | --- |
| `express` | dependencia | Framework web |
| `dotenv` | dependencia | Variables de entorno |
| `typescript` | desarrollo | Compilador/typecheck |
| `tsx` | desarrollo | Ejecución de TS en desarrollo y pruebas |
| `@types/express`, `@types/node` | desarrollo | Tipos |
| `swagger-ui-express`, `yaml`, `@types/swagger-ui-express` | desarrollo | Documentación interactiva del contrato OpenAPI en `mid-api` |

El MID **no necesita un driver de base de datos**: solo consume APIs por HTTP. Las pruebas usan el runner de pruebas nativo de Node (`node:test` + `node:assert`) — sin dependencias extra — con **inyección de dependencias** para mockear Reservas, el CRUD y OpenAI Moderation. El linter de OpenAPI (`@stoplight/spectral-cli`) lo descarga `npx` en el pipeline, sin fijarlo como dependencia.

---

## 7. Variables de entorno

Toda la configuración sale de variables de entorno: **no hay URLs ni secretos hardcodeados**. La plantilla completa —**sin secretos reales**— está en [`.env.example`](.env.example); cópiala a `.env` en la raíz (o dentro de cada servicio, que tiene prioridad) y rellénala.

| Variable | Servicio | Descripción |
| --- | --- | --- |
| `GATEWAY_SECRET` | ambos | Cabecera `X-Gateway-Secret` que exigen los servicios (rechazo de llamadas directas) |
| `CRUD_API_PORT` / `MID_API_PORT` | ambos | Puerto de cada servicio (3001 / 3002 por defecto) |
| `DATABASE_URL` | crud-api | Cadena de conexión a su PostgreSQL propio |
| `GATEWAY_URL` | mid-api | Dirección del API Gateway (única puerta de entrada) |
| `GATEWAY_CLIENT_ID` / `GATEWAY_CLIENT_SECRET` | mid-api | Credenciales Client Credentials (en GitHub Secrets/produción) |
| `RESERVAS_URL` / `CRUD_URL` | mid-api | Base de los consumos (por defecto el gateway; permiten apuntar a un mock) |
| `SCOPE_LEER`, `SCOPE_ESCRIBIR`, `SCOPE_RESERVAS` | mid-api | Alcances que el gateway valida en nuestro token |
| `HTTP_TIMEOUT_MS`, `HTTP_REINTENTOS`, `HTTP_ESPERA_BASE_MS` | mid-api | Tiempo máximo, reintentos limitados y backoff de los consumos |
| `TOKEN_MARGEN_VENCIMIENTO_S` | mid-api | Margen para renovar el token antes de vencer |
| `OPENAI_API_KEY` | mid-api | Credencial (Bearer token) de OpenAI para la Moderation API (en GitHub Secrets/producción) |
| `OPENAI_MODERATION_URL` | mid-api | Endpoint de moderación (ej. `https://api.openai.com/v1/moderations`) |
| `OPENAI_MODERATION_MODEL` | mid-api | Modelo de moderación (ej. `omni-moderation-latest`) |
| `OPENAI_MODERATION_TIMEOUT_MS` | mid-api | Tiempo máximo de espera por petición |
| `OPENAI_MODERATION_MAX_RETRIES` | mid-api | Reintentos limitados ante 5xx/red/timeout |
| `OPENAI_MODERATION_CACHE_TTL_MS` | mid-api | TTL de caché para no reconsultar textos ya evaluados |
| `OPENAI_MODERATION_PLAN_DEGRADACION` | mid-api | `permitir` (continúa marcado como degradado) o `503` |
| `OPENAI_MODERATION_FAIL_THRESHOLD` | mid-api | Umbral opcional de rechazo por puntaje (0 = desactivado) |

En producción los valores se definen como **secretos y variables seguros** de la plataforma (GitHub Secrets y configuración del servicio en Azure), nunca en el repositorio.

---

## 8. Cómo ejecutar localmente

**Requisitos:** Node.js ≥ 22 y npm; PostgreSQL (solo para el `crud-api`); Docker (opcional).

```bash
# 1. Clonar y crear el archivo de entorno
cp .env.example .env          # Windows: copy .env.example .env
#    → rellena GATEWAY_SECRET y DATABASE_URL (nada de secretos reales en git)

# 2. crud-api
cd services/crud-api
npm ci
npm run db:migrar             # aplica las migraciones pendientes (tablas y semilla)
#   npm run db:revertir       # revierte la última migración
npm run dev                   # http://localhost:3001

# 3. mid-api (otra terminal)
cd services/mid-api
npm ci
npm run dev                   # http://localhost:3002
# Swagger UI (solo desarrollo): http://localhost:3002/docs
```

**Verificar sin gateway** (la cabecera secreta la conoce el gateway; en local la repites tú):

```bash
curl http://localhost:3001/health
curl http://localhost:3001/perfiles                      # → 401 cabecera_gateway_invalida
curl -H "x-gateway-secret: <GATEWAY_SECRET>" "http://localhost:3001/perfiles?rol=conductor&pagina=1"
curl -H "x-gateway-secret: <GATEWAY_SECRET>" http://localhost:3002/perfiles/usr-01/puntaje
# Los endpoints de negocio aún no implementados responden 501 no_implementado en el formato común.
```

**Con Docker:**

```bash
docker build services/crud-api -t subete-crud-api
docker build services/mid-api  -t subete-mid-api
docker run --env-file .env -p 3001:3001 subete-crud-api
docker run --env-file .env -p 3002:3002 subete-mid-api
```

**Flujo completo de punta a punta** (puntaje con reservas reales, calificación validada) requiere el gateway del clúster desplegado y las APIs de los grupos A y C; se sigue el guion de la demostración del documento del clúster.

---

## 9. Cómo correr las pruebas

```bash
cd services/crud-api && npm test     # 5 pruebas (esqueleto)
cd services/mid-api  && npm test     # 58 pruebas
```

Ambos pipelines las corren con `npm test` (runner nativo `node:test`, sin salir a internet). El MID usa el runner nativo en lugar de Vitest/Jest para mantener el pipeline homogéneo (`npm test` en CI) y evitar dependencias extra.

**`crud-api`** — pruebas de la infraestructura del esqueleto:

- `api.test.ts`: `/health` sin cabecera, **401 sin cabecera secreta** (con formato común), ruta desconocida → 404 y **501 `no_implementado`** en los endpoints pendientes.

**`mid-api`** — `POST /calificaciones/validadas` implementado + infraestructura:

- `validaciones.test.ts`: validación de entrada (ids, estrellas 1–5, auto-calificación → 400 `auto_calificacion`, comentario ≤ 500).
- `calificacionesValidadas.service.test.ts`: 201 pasajero→conductor y conductor→pasajero, 404, 409 `reserva_no_completada` (pendiente/confirmada/cancelada), 403 `no_participante`, propagación de 409 del CRUD y 503 de Reservas, 400 `comentario_no_permitido` si está marcado, degradación (plan `permitir`) continúa y crea, moderación 503 se propaga, sin comentario no llama a moderación.
- `openai.moderation.client.test.ts`: comentario aprobado, rechazado (`flagged`), acierto de caché (incluyendo texto normalizado), umbral de puntaje, red caída con plan `permitir` (degradado, sin cachear) y plan `503`, sin API key, formato inesperado, reintentos ante 5xx y no filtrado de la API key.
- `tokens.test.ts`: token cacheado, renovación con `forzar`, fallo → 503 `token_no_disponible`, y **401 → renueva y reintenta una sola vez**.
- `http.test.ts`: éxito, reintento ante 503, sin reintento ante 4xx, timeout → `tiempo_excedido`, red caída → `red_no_disponible`.
- `reservas.client.test.ts`: normalización snake/camel incluyendo `conductor_id`, 404 → `reserva_no_encontrada`, red caída → `reservas_no_disponible`, 401 → renueva y reintenta.
- `crud.client.test.ts`: creación 201 mapeada, propagación de 409/400, red caída → `crud_no_disponible`.
- `api.test.ts`: `/health`, 401, 404, 400 sin red, 400 auto-calificación, `comentario_no_permitido` (mock OpenAI flagged) y 503 `reservas_no_disponible` cuando Reservas no responde.

---

## 10. Flujo del pipeline (GitHub Actions)

**Todo el flujo se dispara exclusivamente por `pull_request` — ningún workflow usa el evento `push`.** La rama `main` está protegida: nadie hace push directo, todo entra por PR aprobado.

### Al abrir o actualizar un PR → [`ci.yml`](.github/workflows/ci.yml)

| Job | Qué corre |
| --- | --- |
| `pruebas-y-build` (matriz: cada servicio) | `npm ci` → `npm run typecheck` → `npm test` → `npm run build` |
| `linter-openapi` | Spectral sobre ambos contratos (`--fail-severity=error`) |
| `build-imagen` (matriz) | `docker build` de cada servicio (sin publicar) |

Si algo falla, **el PR no se puede fusionar**.

### Al fusionar el PR en `main` → [`deploy.yml`](.github/workflows/deploy.yml)

Se activa solo con `pull_request.closed` **y** `merged == true` contra `main`:

1. login en Azure y en el registro de imágenes (ACR);
2. **build y publicación** de la imagen etiquetada con el SHA del commit;
3. **despliegue** de la nueva revisión (Azure Container Apps) usando las variables y secretos del environment `produccion`;
4. **prueba de humo**: reintenta hasta 12 veces y exige `GET /health` → **200**; si falla, queda registrado y se corrige con un nuevo PR.

**Secretos y variables requeridos** (en el environment `produccion`, jamás en el repo):

| Nombre | Tipo | Para qué |
| --- | --- | --- |
| `AZURE_CLIENT_ID` | variable | Client ID de la identidad administrada que usa el pipeline (login OIDC) |
| `AZURE_TENANT_ID` | variable | Tenant de Azure AD donde vive esa identidad |
| `AZURE_SUBSCRIPTION_ID` | variable | Suscripción donde están los recursos |
| `ACR_LOGIN_SERVER` | variable | Dirección del registro de imágenes |
| `AZURE_RESOURCE_GROUP` | variable | Grupo de recursos de Azure |
| `ACA_CRUD_API` / `ACA_MID_API` | variable | Nombre de cada servicio desplegado |
| `CRUD_API_URL` / `MID_API_URL` | variable | URL estable de cada servicio para la prueba de humo |

> **No hay secretos de credenciales.** El login usa **OIDC (Workload Identity Federation)**: el workflow pide un token de corta duración a Azure AD con `id-token: write`. No existe ningún `AZURE_CREDENTIALS` ni service principal que rotar.


---

## 11. Despliegue en Azure: ACR y Container Apps

El código corre en **Azure**, en la región **`mexicocentral`**, dentro del grupo de recursos **`rg-pipeline-subete-B`**. Cada pieza tiene un rol claro:

| Recurso de Azure | Qué es | Qué hace aquí |
| --- | --- | --- |
| **ACR** — Azure Container Registry (`acrorduzsubete`) | Almacén **privado** de imágenes Docker | Guarda las imágenes que construye el pipeline. Es el "origen" del que Container Apps baja el código a ejecutar. |
| **Container Apps** — `crud-api`, `mid-api` | Motor que **ejecuta contenedores** en la nube | Cada servicio vive en su propia app: recibe la imagen del ACR, la levanta, la expone por HTTPS y escala. |
| **Container Apps Environment** — `cae-subete-b` | Entorno compartido | Sostiene ambas apps: fija la región, agrupa logs y les da el dominio `*.azurecontainerapps.io`. |
| **Managed Identity** — `id-pipeline-subete-b` | Identidad de Azure con permisos que **tú otorgas** | El "pase" sin contraseñas: el pipeline la usa para **subir** imágenes al ACR (`AcrPush`) y Container Apps las **baja** (`AcrPull`). |
| **PostgreSQL Flexible Server** (`pg-orduz-subete-b`) | Base de datos PostgreSQL gestionada | Base de datos propia del `crud-api`; corre las mismas migraciones Sequelize que en local. |

### 11.1 ACR — Azure Container Registry

El pipeline (`docker build`) produce una imagen por servicio y la **sube al ACR** con la etiqueta del SHA del commit. ACR es el intermediario: nadie despliega "de mi laptop a la nube", sino **de mi laptop → ACR → Container Apps**. Así siempre se ejecuta exactamente la imagen que pasó las pruebas.

Registro en el pipeline: `az acr login --name acrorduzsubete`, autenticado con la identidad administrada (no con usuario/contraseña).

### 11.2 Container Apps — dónde corre el código

Dos aplicaciones, una por servicio:

| App | Servicio | Puerto | URL |
| --- | --- | --- | --- |
| `crud-api` | `services/crud-api` | `3001` | https://crud-api.agreeablegrass-fbaae12e.mexicocentral.azurecontainerapps.io |
| `mid-api` | `services/mid-api` | `3002` | https://mid-api.agreeablegrass-fbaae12e.mexicocentral.azurecontainerapps.io |

Cada app:

- **baja la imagen del ACR** con su identidad administrada (sin `ACR_USERNAME`/`ACR_PASSWORD`);
- **expone el puerto** de su servicio por HTTPS (ingress externo);
- **escala** entre 1 y N réplicas y **crea una nueva revisión** con cada despliegue (así se puede volver atrás);
- tiene un **sondeo de estado** contra `GET /health`, que el pipeline usa como prueba de humo.

**Autenticación del registro:** cada app tiene configurado el registro `acrorduzsubete.azurecr.io` apuntando a la identidad `id-pipeline-subete-b` (Aplicación → Contenedores → Origen: Azure Container Registry → Autenticación: Identidad administrada).

> ⚠️ Este entorno es de tipo **Express**, que **no** admite identidad de *sistema* para el registro (`ExpressRegistrySystemIdentityNotSupported`); sí admite identidad de *usuario*, que es la que usamos.

### 11.3 Identidad administrada — cómo se conectan sin contraseñas

La identidad `id-pipeline-subete-b` se usa en dos sitios:

1. **GitHub Actions → ACR:** el pipeline obtiene un token de corta duración vía **OIDC** (`azure/login@v2`) y con él sube imágenes (`AcrPush`).
2. **Container Apps → ACR:** al desplegar, la app baja su imagen con la misma identidad (`AcrPull`).

Ventaja: **no existe ninguna contraseña de Azure en el repo ni en GitHub.** Los permisos se otorgan por rol y se pueden revocar en un minuto.

### 11.4 Cómo llega una imagen a producción

```mermaid
flowchart LR
    A[PR aprobado y fusionado en main] --> B[deploy.yml]
    B --> C[docker build de cada servicio]
    C --> D[Push al ACR<br/>acrorduzsubete]
    D --> E[Container Apps<br/>crea una nueva revisión]
    E --> F[Prueba de humo<br/>GET /health == 200]
    F --> G[✅ Despliegue listo]
```

Hasta que un PR se fusione en `main`, las apps corren la imagen `placeholder` (por eso `/health` aún no responde 200): sirve para validar que la infraestructura —ACR, identidad y Container Apps— ya funciona.

### 11.5 Variables y secretos en Azure

| App | Secreto (minúsculas) | Variable de entorno asociada |
| --- | --- | --- |
| `crud-api` | `database-url` | `DATABASE_URL` |
| `crud-api` | `gateway-secret` | `GATEWAY_SECRET` |
| `mid-api` | `gateway-secret` | `GATEWAY_SECRET` |
| `mid-api` | `gateway-client-secret` | `GATEWAY_CLIENT_SECRET` |

Los nombres de **secreto** en Container Apps deben ir en **minúsculas** y guiones; las **variables de entorno** sí van en mayúsculas y se enlazan con `NOMBRE_VAR=secretref:nombre-secreto`.

---

## 12. Integración con el clúster Súbete

| Tema | Acuerdo |
| --- | --- |
| Entrada única | Todo pasa por el gateway; nuestros servicios rechazan con `401 cabecera_gateway_invalida` las llamadas sin la cabecera `X-Gateway-Secret` |
| Tokens | Client Credentials → JWT corto con alcances; ante **401** renovamos y reintentamos **una** vez; **403** no se reintenta |
| Alcances que usamos | `perfiles:leer` (perfiles, puntajes y calificaciones), `reservas:leer` (historial) y **`calificaciones:escribir`** para `POST /calificaciones`. Este último es nuevo: los 4 alcances del clúster solo cubren las integraciones entre grupos y ninguno permite crear calificaciones (las crea nuestro propio MID a través del gateway) |
| Errores | Formato común `{ codigo, mensaje, detalle }` en todos los servicios; tabla de traducción en la descripción del OpenAPI del MID |
| Geografía | No manejamos puntos geográficos; si surge, el orden acordado es `[longitud, latitud]` (GeoJSON) |

**Notas para el líder del gateway** (acordar antes de la demostración):

1. Enrutar además el prefijo **`/calificaciones`** hacia el Grupo B.
2. Rutas específicas con prioridad sobre el prefijo: `GET /perfiles/{id}/puntaje` y `POST /calificaciones/validadas` → **mid-api**; el resto de `/perfiles` y `/calificaciones` → **crud-api**.
3. Emitir las credenciales del MID y confirmar el formato exacto de `POST /token`.
4. Registrar el alcance nuevo `calificaciones:escribir` y dárselo a la credencial del MID (junto con `perfiles:leer` y `reservas:leer`).

---

## 13. Ficha del API de tercero

**API elegida: OpenAI Moderation API** — analiza el texto de los comentarios de las calificaciones para detectar contenido ofensivo, sexual, de odio, autolesiones, etc.

| Campo | Contenido |
| --- | --- |
| **Nombre y enlace a la documentación** | OpenAI Moderation API — https://platform.openai.com/docs/guides/moderation |
| **Qué hace y por qué lo elegimos** | Recibe un texto y devuelve `flagged` (boolean) más las categorías y puntajes. Lo elegimos porque es un servicio gestionado, sin infraestructura propia, con un endpoint simple (POST `/v1/moderations`) y un modelo (`omni-moderation-latest`) que cubre las categorías relevantes para comentarios de usuarios. |
| **Límites y condiciones de uso** | Rate limits por cuenta de OpenAI; requiere `OPENAI_API_KEY`. Se respeta con timeout, reintentos limitados y caché por texto (TTL configurable). |
| **Costo** | Gratuito para el endpoint de moderación (según la cuenta de OpenAI). |
| **Autenticación** | Bearer token: `Authorization: Bearer ${OPENAI_API_KEY}`, enviado por el cliente en `src/clients/openai.moderation.client.ts`. |
| **Qué pasa si falla / plan de degradación** | Configurable con `OPENAI_MODERATION_PLAN_DEGRADACION`: `permitir` (por defecto) → la calificación continúa y la moderación queda marcada como `degradado: true`; `503` → responde `503 moderacion_no_disponible`. Declarado en el OpenAPI del MID. Las fallas no se cachean (el siguiente intento reintenta). Probado con mocks en `tests/openai.moderation.client.test.ts`. |
| **Variables de entorno** | `OPENAI_API_KEY`, `OPENAI_MODERATION_URL`, `OPENAI_MODERATION_MODEL`, `OPENAI_MODERATION_TIMEOUT_MS`, `OPENAI_MODERATION_MAX_RETRIES`, `OPENAI_MODERATION_CACHE_TTL_MS`, `OPENAI_MODERATION_PLAN_DEGRADACION`, `OPENAI_MODERATION_FAIL_THRESHOLD`. |

**Implementación en el código:**
- `src/clients/openai.moderation.client.ts`: `crearClienteModeracion` — POST al endpoint, timeout (`AbortController`), reintentos limitados, caché en memoria por hash SHA-256 del texto normalizado (TTL), plan de degradación, rechazo por `flagged: true` o por umbral de puntaje (`OPENAI_MODERATION_FAIL_THRESHOLD`).
- `src/modules/calificaciones-validadas/calificacionesValidadas.service.ts`: si hay `comentario` no vacío, se modera; si `flagged` → `400 comentario_no_permitido`; si OpenAI falla, se aplica el plan de degradación.
- `src/config/env.ts`: bloque `moderacion` centralizado.
- `clients/index.ts`: fábrica perezosa `clienteModeracion()`.

---

## 14. Integrantes

| Integrante | Usuario de GitHub | Responsabilidad |
| --- | --- | --- |
| Esteban Alexander Bautista Solano | [@EstebanBautista24](https://github.com/EstebanBautista24) | **Capa de datos, CRUD base y contrato OpenAPI del CRUD**<br><br>• Diseñar esquema PostgreSQL (perfiles, calificaciones), migraciones y semilla de 12 perfiles + calificaciones coherentes con el clúster.<br>• Implementar CRUD de perfiles (GET, POST, GET /{id}, PUT /{id}, DELETE) con filtros, paginación y códigos 200/201/204/400/404/409.<br>• Implementar CRUD de calificaciones (GET, POST) con validaciones de rango (1–5), no auto-calificación y unicidad por reserva.<br>• Redactar el contrato OpenAPI del CRUD y pruebas unitarias del CRUD + validaciones. |
| Juan David Mayorga Vega | [@JMorvid-05](https://github.com/JMorvid-05) | **MID de puntaje de confianza y cliente/resiliencia hacia Reservas**<br><br>• Implementar GET /perfiles/{id}/puntaje: promedio ponderado (peso doble últimos 30 días), cálculo de tasa de cancelación (canceladas / total), fórmula de puntaje (0–5) y asignación de insignias (nuevo, confiable, en_observacion, regular).<br>• Construir el cliente HTTP hacia Reservas (GET /reservas..., GET /reservas/{id}) con gestión de token (reservas:leer), renovación ante 401 (1 reintento), manejo de 403/404/503, timeouts y reintentos limitados.<br>• Redactar la parte de puntaje/errores en el OpenAPI del MID y pruebas unitarias de ponderación, insignias y fallos de Reservas. |
| Juan David Orduz Sastoque | [@J-Orduz](https://github.com/J-Orduz) | **MID de calificación validada, API de tercero y middleware de seguridad**<br><br>• Implementar POST /calificaciones/validadas: consulta de reserva en Reservas, validación de estado completada (409 reserva_no_completada), validación de participantes (403 no_participante) y creación de calificación.<br>• Integrar el API de tercero elegido: cliente con timeout, reintentos limitados, caché, plan de degradación declarado en OpenAPI, traducción a formato de error común y mocks en pruebas.<br>• Implementar el middleware de validación de cabecera secreta del gateway, /health y estandarización del formato de error { codigo, mensaje, detalle }; completar OpenAPI del MID y pruebas unitarias correspondientes. |


---

## Licencia

ISC — Repositorio académico del Grupo B, clúster Súbete.
