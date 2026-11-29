import { literal, type QueryInterface } from 'sequelize';

/**
 * 0003 — Datos de semilla (PROVISIONALES).
 *
 * ⚠ Pendiente de acordar con el clúster antes de la demo:
 *   - Rutas: confirmar que los 12 perfiles son conductores (así está su semilla).
 *   - Reservas: los reserva_id reales (aquí res-0001…res-0014) y que sean
 *     reservas `completadas` donde participaron ambos perfiles.
 *   - Con menos de 5 viajes completados el MID asigna `nuevo` sin importar
 *     las estrellas: confiable / regular / en_observacion necesitan al menos
 *     5 reservas completadas cada uno en la semilla de Reservas.
 *
 * Perfiles objetivo (si Reservas acompaña con sus datos):
 *   usr-01 conductor → confiable        usr-05 ambos → confiable
 *   usr-02 ambos     → regular          usr-06 ambos → en_observacion (403 en Reservas)
 *   usr-03 conductor → en_observacion   usr-07 ambos → nuevo
 *   usr-04 conductor → nuevo
 *
 * Las fechas son relativas al momento de sembrar (now() - N días) para que la
 * regla "últimos 30 días pesan el doble" sea cierta en la demo: siembren de
 * nuevo unos días antes de presentarla.
 */

// Roles alineados con la semilla de Rutas (Subete-UD/trip-forge): los 12
// perfiles conducen una ruta (ruta-0001…ruta-0012 → usr-01…usr-12). Quien
// además viaja como pasajero en estas calificaciones queda como `ambos`;
// usr-01, usr-03 y usr-04 solo conducen.
const PERFILES = [
  ['usr-01', 'Laura Gómez', 'laura.gomez@ejemplo.edu.co', 'conductor'],
  ['usr-02', 'Andrés Rojas', 'andres.rojas@ejemplo.edu.co', 'ambos'],
  ['usr-03', 'Camilo Pardo', 'camilo.pardo@ejemplo.edu.co', 'conductor'],
  ['usr-04', 'Valentina Ruiz', 'valentina.ruiz@ejemplo.edu.co', 'conductor'],
  ['usr-05', 'Sofía Martínez', 'sofia.martinez@ejemplo.edu.co', 'ambos'],
  ['usr-06', 'Julián Herrera', 'julian.herrera@ejemplo.edu.co', 'ambos'],
  ['usr-07', 'Mariana López', 'mariana.lopez@ejemplo.edu.co', 'ambos'],
  ['usr-08', 'Daniel Castro', 'daniel.castro@ejemplo.edu.co', 'ambos'],
  ['usr-09', 'Paula Torres', 'paula.torres@ejemplo.edu.co', 'ambos'],
  ['usr-10', 'Santiago Díaz', 'santiago.diaz@ejemplo.edu.co', 'ambos'],
  ['usr-11', 'Natalia Moreno', 'natalia.moreno@ejemplo.edu.co', 'ambos'],
  ['usr-12', 'Felipe Vargas', 'felipe.vargas@ejemplo.edu.co', 'ambos'],
] as const;

// [reserva, de, para, estrellas, comentario, hace cuántos días]
const CALIFICACIONES: [string, string, string, number, string | null, number][] = [
  // usr-01: conductora confiable
  ['res-0001', 'usr-05', 'usr-01', 5, 'Puntual y muy amable.', 3],
  ['res-0001', 'usr-01', 'usr-05', 5, 'Excelente pasajera.', 3],
  ['res-0002', 'usr-08', 'usr-01', 5, null, 10],
  ['res-0002', 'usr-01', 'usr-08', 4, 'Llegó un par de minutos tarde.', 10],
  ['res-0003', 'usr-09', 'usr-01', 4, null, 20],
  [
    'res-0004',
    'usr-10',
    'usr-01',
    5,
    'Viaje muy cómodo: salió a la hora acordada, respetó la ruta publicada, manejó con prudencia y nos dejó justo en la entrada de la universidad.',
    45,
  ],
  ['res-0005', 'usr-11', 'usr-01', 5, null, 60],
  ['res-0005', 'usr-01', 'usr-11', 5, null, 60],
  // usr-03: conductor en observación
  ['res-0006', 'usr-06', 'usr-03', 2, 'Cambió el punto de encuentro sin avisar.', 5],
  ['res-0006', 'usr-03', 'usr-06', 2, 'No llegó al punto acordado.', 5],
  ['res-0007', 'usr-08', 'usr-03', 3, null, 15],
  ['res-0008', 'usr-09', 'usr-03', 2, 'Manejo brusco.', 40],
  ['res-0009', 'usr-12', 'usr-03', 1, 'Salió 30 minutos tarde.', 70],
  // usr-02: regular
  ['res-0010', 'usr-05', 'usr-02', 4, null, 8],
  ['res-0010', 'usr-02', 'usr-05', 5, null, 8],
  ['res-0011', 'usr-10', 'usr-02', 4, null, 25],
  ['res-0012', 'usr-11', 'usr-02', 3, 'Bien, aunque el carro iba muy lleno.', 50],
  ['res-0013', 'usr-06', 'usr-02', 3, null, 12],
  ['res-0013', 'usr-02', 'usr-06', 2, 'Canceló dos veces antes de este viaje.', 12],
  // usr-04: conductora nueva
  ['res-0014', 'usr-07', 'usr-04', 5, 'Primer viaje, todo muy bien.', 2],
];

export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.bulkInsert(
    'perfiles',
    PERFILES.map(([id, nombre, correo, rol]) => ({
      id,
      nombre,
      correo,
      rol,
      activo: true,
      creado_en: literal('now()'),
    })),
  );

  await qi.bulkInsert(
    'calificaciones',
    CALIFICACIONES.map(([reserva, de, para, estrellas, comentario, dias], i) => ({
      id: `cal-${String(i + 1).padStart(4, '0')}`,
      reserva_id: reserva,
      de_perfil_id: de,
      para_perfil_id: para,
      estrellas,
      comentario,
      creado_en: literal(`now() - interval '${dias} days'`),
    })),
  );

  // Los ids nuevos continúan después de la semilla (usr-13, cal-0021, …).
  await qi.sequelize.query(`
    SELECT setval('perfiles_seq', GREATEST(${PERFILES.length}, (SELECT count(*) FROM perfiles)));
    SELECT setval('calificaciones_seq', GREATEST(${CALIFICACIONES.length}, (SELECT count(*) FROM calificaciones)));
  `);
}

export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.bulkDelete('calificaciones', {});
  await qi.bulkDelete('perfiles', {});
  await qi.sequelize.query(`
    SELECT setval('perfiles_seq', 1, false);
    SELECT setval('calificaciones_seq', 1, false);
  `);
}
